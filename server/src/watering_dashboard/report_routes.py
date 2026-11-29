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
from watering_dashboard.domain.report import DayWater, LevelReading, PumpHistory, ReportRun, build_report
from watering_dashboard.domain.schedule import Schedule, Site, schedule_document
from watering_dashboard.domain.weather import (
    StoredWeather,
    WeatherDayRow,
    WeatherHourRow,
    WeatherReport,
    build_weather_report,
)
from watering_dashboard.domain.yard import SceneObject
from watering_dashboard.history_routes import _instant, _object_samples, _yard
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
        zone_name, zone, latitude, longitude = _site_place(app)
        tanks = [item for item in layout.objects if item.type == "tank"]
        pumps = [item for item in layout.objects if item.type == "pump"]
        schedules = _schedules(app)
        tail = end + _RUN_TAIL
        tank_rows = [(tank.id, _tank_readings(repository, tank, bindings, start, tail)) for tank in tanks]
        pump_rows = [_pump_history(repository, pump, bindings, start, tail) for pump in pumps]
        ledger = repository.runs_starting_between(start, end)
        overlapping = repository.runs_overlapping(start, end)
        stored = [
            ReportRun(
                run.schedule_id,
                run.occurrence_start,
                run.water_l,
                run.cycles,
                run.on_seconds,
                run.outcome,
            )
            for run in ledger
        ]
        occupied = [
            (
                run.pump_object_id,
                run.occurrence_start,
                run.occurrence_start + timedelta(seconds=run.duration_seconds),
            )
            for run in overlapping
            if run.outcome == "ran"
        ]
        days, runs, manual = build_report(
            tank_rows,
            pump_rows,
            schedules,
            start,
            end,
            zone,
            stored,
            occupied,
            latitude=latitude,
            longitude=longitude,
        )
        by_id = {tank_id: rows for tank_id, rows in days}
        return JSONResponse(
            {
                "timezone": zone_name,
                "tanks": [_tank_document(tank, by_id.get(tank.id, [])) for tank in tanks],
                "schedules": _schedule_documents(
                    app, repository, runs, end, zone, latitude, longitude
                ),
                "runs": [
                    {
                        "schedule_id": run.schedule_id,
                        "start": run.start.isoformat(),
                        "water_l": _litres(run.water_l),
                        "cycles": run.cycles,
                        "on_seconds": run.on_seconds,
                        "outcome": run.outcome,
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


def _site_place(app: FastAPI) -> tuple[str, ZoneInfo, float | None, float | None]:
    """Read the stored site timezone and coordinates.

    Args:
        app: Application whose plan was filled at startup.

    Returns:
        The IANA name, the zone, and the coordinates. A missing site is
        UTC with no coordinates.
    """
    plan = getattr(app.state, "plan", None)
    site = plan.get("site") if isinstance(plan, dict) else None
    if not isinstance(site, Site):
        return "UTC", ZoneInfo("UTC"), None, None
    return site.timezone, ZoneInfo(site.timezone), site.latitude, site.longitude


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


def _schedule_documents(
    app: FastAPI,
    repository: Repository,
    runs: list[ReportRun],
    at: datetime,
    zone: ZoneInfo,
    latitude: float | None,
    longitude: float | None,
) -> list[dict]:
    """List the live definitions and any superseded one a run still names.

    Args:
        app: Application whose plan holds the live schedules.
        repository: Open repository. Used to load a superseded definition.
        runs: Runs in the report window.
        at: Instant used for the next edge.
        zone: Site timezone.
        latitude: Degrees north. A sun schedule uses both coordinates.
        longitude: Degrees east.

    Returns:
        Schedule documents. A superseded definition is included when the
        window contains one of its runs.
    """
    ordered = _schedules(app)
    seen = {schedule.id for schedule in ordered}
    for run in runs:
        if run.schedule_id in seen:
            continue
        stored = repository.schedule_by_id(run.schedule_id)
        if stored is None:
            continue
        ordered.append(stored)
        seen.add(stored.id)
    plan = getattr(app.state, "plan", None)
    runtime = plan.get("runtime") if isinstance(plan, dict) else {}
    if not isinstance(runtime, dict):
        runtime = {}
    return [
        schedule_document(
            schedule,
            runtime.get(schedule.id),
            at,
            zone,
            latitude=latitude,
            longitude=longitude,
        )
        for schedule in ordered
    ]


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
    points, earlier = _object_samples(repository, tank, binding, start, tail)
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
    points, earlier = _object_samples(repository, pump, binding, start, tail)
    return PumpHistory(pump.id, tuple(points), earlier, pump.source_tank_ids)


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
