"""Report reads. Writes happen when a sample or a schedule is stored."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timedelta

from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse
from zoneinfo import ZoneInfo

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.calibration import tank_level
from watering_dashboard.domain.codec import parse_sensor_payload
from watering_dashboard.domain.history import SamplePoint
from watering_dashboard.domain.report import DayWater, LevelReading, PumpHistory, build_report
from watering_dashboard.domain.schedule import Schedule, Site
from watering_dashboard.domain.weather import (
    StoredWeather,
    WeatherDayRow,
    WeatherHourRow,
    WeatherReport,
    build_weather_report,
)
from watering_dashboard.domain.yard import SceneObject
from watering_dashboard.history_routes import _instant, _series_key, _yard
from watering_dashboard.persistence.repository import Repository

_RUN_TAIL = timedelta(hours=4)


def install_report_routes(
    app: FastAPI,
    repository: Repository,
    clock_now: Callable[[], datetime],
    forecast_of: Callable[[], StoredWeather | None],
) -> None:
    """Register the report reads.

    Args:
        app: FastAPI application. The yard and the schedules live on ``app.state``.
        repository: Open repository. Used on the event-loop thread.
        clock_now: UTC clock for the weather report.
        forecast_of: The forecast held in memory. None when none is stored.
    """
    if getattr(app.state, "reports_installed", False):
        return
    app.state.reports_installed = True

    @app.get("/api/reports")
    async def get_report(
        range_from: str = Query(default="", alias="from"),
        range_to: str = Query(default="", alias="to"),
    ) -> JSONResponse:
        """Return daily tank change and the runs in a window.

        Args:
            range_from: Inclusive start, timezone-aware ISO.
            range_to: Exclusive end, timezone-aware ISO.

        Returns:
            200 with one row per local day for each tank. 400 when the
            window is not two instants with the end after the start.
        """
        try:
            start = _instant(range_from)
            end = _instant(range_to)
        except ValueError:
            return JSONResponse({"error": "bad_query"}, status_code=400)
        if end <= start:
            return JSONResponse({"error": "bad_query"}, status_code=400)
        layout, bindings = _yard(app)
        zone_name, zone = _site_zone(app)
        tanks = [item for item in layout.objects if item.type == "tank"]
        pumps = [item for item in layout.objects if item.type == "pump"]
        schedules = _schedules(app)
        tail = end + _RUN_TAIL
        tank_rows = [(tank.id, _tank_readings(repository, tank, bindings, start, tail)) for tank in tanks]
        pump_rows = [_pump_history(repository, pump, bindings, start, tail) for pump in pumps]
        days, runs, manual = build_report(tank_rows, pump_rows, schedules, start, end, zone)
        by_id = {tank_id: rows for tank_id, rows in days}
        return JSONResponse(
            {
                "timezone": zone_name,
                "tanks": [_tank_document(tank, by_id.get(tank.id, [])) for tank in tanks],
                "runs": [
                    {
                        "schedule_id": run.schedule_id,
                        "start": run.start.isoformat(),
                        "water_l": _litres(run.water_l),
                        "cycles": run.cycles,
                        "on_seconds": run.on_seconds,
                    }
                    for run in runs
                ],
                "manual": {
                    "runs": manual.runs,
                    "water_l": _litres(manual.water_l),
                    "cycles": manual.cycles,
                    "on_seconds": manual.on_seconds,
                },
            }
        )

    @app.get("/api/weather")
    async def get_weather() -> JSONResponse:
        """Return the stored forecast for the reports page.

        Returns:
            200 with today's hours and the later days. A missing place or
            a forecast that does not match the site is an empty report.
        """
        plan = getattr(app.state, "plan", None)
        site = plan.get("site") if isinstance(plan, dict) else None
        site_row = site if isinstance(site, Site) else Site()
        report = build_weather_report(site_row, forecast_of(), clock_now())
        return JSONResponse(_weather_document(report))


def _site_zone(app: FastAPI) -> tuple[str, ZoneInfo]:
    """Read the stored site timezone.

    Args:
        app: Application whose plan was filled at startup.

    Returns:
        The IANA name and the zone. A missing site is UTC.
    """
    plan = getattr(app.state, "plan", None)
    site = plan.get("site") if isinstance(plan, dict) else None
    name = site.timezone if isinstance(site, Site) else "UTC"
    return name, ZoneInfo(name)


def _schedules(app: FastAPI) -> list[Schedule]:
    """Read the schedules loaded for the process.

    Args:
        app: Application whose plan holds the schedule list.

    Returns:
        The stored schedules. Anything else is an empty list.
    """
    plan = getattr(app.state, "plan", None)
    rows = plan.get("schedules") if isinstance(plan, dict) else None
    if not isinstance(rows, list):
        return []
    return [row for row in rows if isinstance(row, Schedule)]


def _tank_readings(
    repository: Repository,
    tank: SceneObject,
    bindings: list[Binding],
    start: datetime,
    tail: datetime,
) -> list[LevelReading]:
    """Convert stored sensor text into litres for one tank.

    Args:
        repository: Open repository.
        tank: Yard tank. Calibration is the current one.
        bindings: Binding rows.
        start: Inclusive start of the report.
        tail: Exclusive end, including the run that can pass the report end.

    Returns:
        The sample before ``start``, then samples in ``[start, tail)``.
        An unbound tank is empty.
    """
    binding = next((item for item in bindings if item.object_id == tank.id), None)
    key = None if binding is None else _series_key(tank, binding)
    if key is None:
        return []
    earlier = repository.sample_before(*key, start)
    points = repository.samples_between(*key, start, tail)
    readings: list[LevelReading] = []
    if earlier is not None:
        readings.append(_reading(earlier, tank))
    readings.extend(_reading(point, tank) for point in points)
    return readings


def _pump_history(
    repository: Repository,
    pump: SceneObject,
    bindings: list[Binding],
    start: datetime,
    tail: datetime,
) -> PumpHistory:
    """Load one pump series.

    Args:
        repository: Open repository.
        pump: Yard pump.
        bindings: Binding rows.
        start: Inclusive start of the report.
        tail: Exclusive end of the sample read.

    Returns:
        Payloads and the pump's source tanks. An unbound pump has no points.
    """
    binding = next((item for item in bindings if item.object_id == pump.id), None)
    key = None if binding is None else _series_key(pump, binding)
    earlier = None
    points: tuple[SamplePoint, ...] = ()
    if key is not None:
        earlier = repository.sample_before(*key, start)
        points = tuple(repository.samples_between(*key, start, tail))
    return PumpHistory(pump.id, points, earlier, pump.source_tank_ids)


def _reading(point: SamplePoint, tank: SceneObject) -> LevelReading:
    """Map one stored sensor payload to litres.

    Args:
        point: Stored sample.
        tank: Tank whose current calibration interprets the raw value.

    Returns:
        The instant and the litres. Disconnected, unavailable, off, fault,
        and uncalibrated samples have no litres. A zero offset is subtracted
        before the clamp.
    """
    sample = parse_sensor_payload(point.payload)
    litres = None
    if sample is not None:
        litres = tank_level(
            sample.value,
            sample.status,
            tank.capacity_litres,
            tank.raw_empty,
            tank.raw_full,
            tank.zero_litres,
        ).litres
    return LevelReading(point.received_at, litres)


def _tank_document(tank: SceneObject, rows: list[DayWater]) -> dict:
    """Shape one tank and its days.

    Args:
        tank: Yard tank.
        rows: Local days from the report.

    Returns:
        The wire object. Litres are rounded to one decimal. An unknown
        level stays null.
    """
    return {
        "id": tank.id,
        "name": tank.name,
        "colour": tank.colour,
        "days": [
            {
                "date": row.day.isoformat(),
                "gained_l": _litres(row.gained_l),
                "used_l": _litres(row.used_l),
                "end_l": None if row.end_l is None else _litres(row.end_l),
            }
            for row in rows
        ],
    }


def _litres(value: float) -> float:
    """Round a volume for the wire.

    Args:
        value: Litres.

    Returns:
        The value to one decimal place.
    """
    return round(float(value), 1)


def _weather_document(report: WeatherReport) -> dict[str, object]:
    """Shape one weather report.

    Args:
        report: Hours, later days, and rain totals.

    Returns:
        The wire object. Temperatures and millimetres are rounded to
        one decimal. A missing reading stays null.
    """
    return {
        "timezone": report.timezone,
        "fetched_at": None if report.fetched_at is None else report.fetched_at.isoformat(),
        "reason": report.reason,
        "now": None
        if report.now is None
        else {
            "grade": report.now.grade,
            "temperature_c": _tenth(report.now.temperature_c),
            "precipitation_mm": _tenth(report.now.precipitation_mm),
        },
        "today": None if report.today is None else _weather_day(report.today),
        "hours": [_weather_hour(hour) for hour in report.hours],
        "days": [_weather_day(day) for day in report.days],
        "rain_ahead_mm": _tenth(report.rain_ahead_mm),
        "coming_rain_mm": _tenth(report.coming_rain_mm),
        "hour_rain_mm": _tenth(report.hour_rain_mm),
    }


def _weather_hour(hour: WeatherHourRow) -> dict[str, object]:
    """Shape one hour.

    Args:
        hour: Report hour.

    Returns:
        The wire object.
    """
    return {
        "time": hour.time,
        "grade": hour.grade,
        "temperature_c": _tenth(hour.temperature_c),
        "precipitation_mm": _tenth(hour.precipitation_mm),
    }


def _weather_day(day: WeatherDayRow) -> dict[str, object]:
    """Shape one day.

    Args:
        day: Report day.

    Returns:
        The wire object.
    """
    return {
        "date": day.date,
        "grade": day.grade,
        "temperature_min_c": _tenth(day.temperature_min_c),
        "temperature_max_c": _tenth(day.temperature_max_c),
        "precipitation_mm": _tenth(day.precipitation_mm),
    }


def _tenth(value: float | None) -> float | None:
    """Round one reading for the wire.

    Args:
        value: A temperature or a rainfall total. None stays missing.

    Returns:
        The value to one decimal place, or None.
    """
    if value is None:
        return None
    return round(float(value), 1)
