"""Stored forecast, the current hour, and the reports-page forecast.

The Open-Meteo body is merged here. A finite number is a supplied
reading, and ``0`` is a reading. ``null``, a missing series, an empty
time list, and an error object supply nothing, so a stored reading stays.
The module does not open a socket or read the clock.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from watering_dashboard.domain.schedule import Site


FAILURE_BACKOFF = timedelta(minutes=30)

_CLEAR = frozenset({0, 1})
_CLOUD = frozenset({2, 3})
_FOG = frozenset({45, 48})
_RAIN = frozenset({51, 53, 55, 56, 57, 61, 63, 71, 73, 75, 77, 80, 81, 85, 86})
_STORM = frozenset({65, 66, 67, 82, 95, 96, 99})


@dataclass(frozen=True)
class HourPoint:
    """One local hour of the forecast.

    Args:
        time: Hour start in the forecast time zone, without an offset.
        temperature_c: Celsius. None has never been supplied.
        precipitation_mm: Millimetres. None has never been supplied.
            Zero is a dry hour.
        weather_code: WMO code. None has never been supplied. Zero is clear.
        cloud_cover: Percent from 0 to 100. None has never been supplied.
    """

    time: str
    temperature_c: float | None
    precipitation_mm: float | None
    weather_code: int | None
    cloud_cover: float | None


@dataclass(frozen=True)
class DayPoint:
    """One local day of the forecast.

    Args:
        date: Local date, ``YYYY-MM-DD``.
        temperature_max_c: Celsius. None has never been supplied.
        temperature_min_c: Celsius. None has never been supplied.
        weather_code: WMO code. None has never been supplied.
        precipitation_mm: Daily sum in millimetres. None has never been
            supplied. Zero is a dry day.
    """

    date: str
    temperature_max_c: float | None
    temperature_min_c: float | None
    weather_code: int | None
    precipitation_mm: float | None


@dataclass(frozen=True)
class Forecast:
    """Hours and days accepted so far.

    Args:
        hourly: Hour starts in API order.
        daily: Dates in API order.
    """

    hourly: tuple[HourPoint, ...]
    daily: tuple[DayPoint, ...]


@dataclass(frozen=True)
class StoredWeather:
    """The last forecast that supplied at least one reading.

    Args:
        fetched_at: When that forecast was accepted.
        latitude: Latitude the request used.
        longitude: Longitude the request used.
        timezone: IANA name the request used.
        forecast: Hours and days after the merge.
    """

    fetched_at: datetime
    latitude: float
    longitude: float
    timezone: str
    forecast: Forecast


@dataclass(frozen=True)
class WeatherHourRow:
    """One local hour on the weather report.

    Args:
        time: Hour start in the forecast time zone, without an offset.
        grade: Yard grade. None when this hour has no weather code.
        temperature_c: Celsius. None has never been supplied.
        precipitation_mm: Millimetres in the hour. None has never been
            supplied. Zero is a dry hour.
    """

    time: str
    grade: str | None
    temperature_c: float | None
    precipitation_mm: float | None


@dataclass(frozen=True)
class WeatherDayRow:
    """One local day on the weather report.

    Args:
        date: Local date, ``YYYY-MM-DD``.
        grade: Yard grade. None when this day has no weather code.
        temperature_min_c: Celsius. None has never been supplied.
        temperature_max_c: Celsius. None has never been supplied.
        precipitation_mm: Daily sum in millimetres. None has never been
            supplied. Zero is a dry day.
    """

    date: str
    grade: str | None
    temperature_min_c: float | None
    temperature_max_c: float | None
    precipitation_mm: float | None


@dataclass(frozen=True)
class WeatherNow:
    """The current hour, when it has a weather code.

    Args:
        grade: Yard grade.
        temperature_c: Celsius. None has never been supplied.
        precipitation_mm: Millimetres. None has never been supplied.
    """

    grade: str
    temperature_c: float | None
    precipitation_mm: float | None


@dataclass(frozen=True)
class WeatherReport:
    """The forecast the reports page draws.

    Args:
        timezone: Site time zone the dates were chosen in.
        fetched_at: When the forecast was accepted. None when this report
            has no matching forecast.
        reason: ``no_place`` when a coordinate is missing, ``no_forecast``
            when nothing stored matches the site, or None.
        now: The current hour. None when that hour has no weather code.
        today: The local date. None when ``reason`` is set. Readings stay
            None when the daily row was not supplied.
        hours: Stored hours whose local date is today, in stored order.
        days: Stored days after today, in stored order.
        rain_ahead_mm: Today's daily rainfall plus the later days. None
            when every one of those readings is missing. Zero counts.
        coming_rain_mm: Rainfall on the days after today. None when every
            later day is missing.
        hour_rain_mm: Rainfall on today's hours. None when every hour is
            missing.
    """

    timezone: str
    fetched_at: datetime | None
    reason: str | None
    now: WeatherNow | None
    today: WeatherDayRow | None
    hours: tuple[WeatherHourRow, ...]
    days: tuple[WeatherDayRow, ...]
    rain_ahead_mm: float | None
    coming_rain_mm: float | None
    hour_rain_mm: float | None


def grade_for_code(code: int) -> str:
    """Map a WMO code onto a yard grade.

    Args:
        code: WMO interpretation code.

    Returns:
        ``clear``, ``cloud``, ``fog``, ``rain``, or ``storm``. A code
        this yard does not name is ``clear``.
    """
    if code in _CLOUD:
        return "cloud"
    if code in _FOG:
        return "fog"
    if code in _RAIN:
        return "rain"
    if code in _STORM:
        return "storm"
    if code in _CLEAR:
        return "clear"
    return "clear"


def _yard_grade(code: int, precipitation_mm: float | None, minimum_mm: float) -> str:
    """Return the grade the yard draws for one hour.

    Args:
        code: WMO interpretation code.
        precipitation_mm: Millimetres in the hour. None has never been
            supplied.
        minimum_mm: Millimetres required before rain or storm is drawn.

    Returns:
        The weather-code grade. Rain and storm become ``cloud`` when the
        rainfall is missing or below ``minimum_mm``.
    """
    grade = grade_for_code(code)
    if grade in ("rain", "storm") and (precipitation_mm is None or precipitation_mm < minimum_mm):
        return "cloud"
    return grade


def merge_forecast(previous: Forecast | None, payload: object) -> tuple[Forecast | None, bool]:
    """Apply supplied readings onto the stored forecast.

    Args:
        previous: The accepted forecast. None when nothing has been stored.
        payload: An Open-Meteo JSON object, or anything the client returned.

    Returns:
        The forecast to keep, and whether at least one reading was
        supplied. False keeps ``previous``, including None.
    """
    if not isinstance(payload, dict) or payload.get("error") is True:
        return previous, False
    hourly, hourly_supplied = _merge_hours(
        () if previous is None else previous.hourly,
        payload.get("hourly"),
    )
    daily, daily_supplied = _merge_days(
        () if previous is None else previous.daily,
        payload.get("daily"),
    )
    if not hourly_supplied and not daily_supplied:
        return previous, False
    return Forecast(hourly, daily), True


def current_hour(forecast: Forecast, at: datetime, timezone_name: str) -> HourPoint | None:
    """Return the hour that contains an instant.

    Args:
        forecast: Accepted hours.
        at: Timezone-aware UTC instant.
        timezone_name: IANA name the hour strings were requested in.

    Returns:
        The latest hour starting at or before ``at`` in that zone.
        None when every hour starts later, or the zone name is unknown.

    Raises:
        ValueError: ``at`` is naive.
    """
    if at.tzinfo is None:
        raise ValueError("naive")
    try:
        zone = ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError:
        return None
    local = at.astimezone(zone)
    chosen: tuple[datetime, HourPoint] | None = None
    for hour in forecast.hourly:
        start = _as_local(hour.time, zone)
        if start is None or start > local:
            continue
        if chosen is None or start >= chosen[0]:
            chosen = (start, hour)
    if chosen is None:
        return None
    return chosen[1]


def fetch_due(
    *,
    enabled: bool,
    latitude: float | None,
    longitude: float | None,
    timezone_name: str,
    stored_latitude: float | None,
    stored_longitude: float | None,
    stored_timezone: str | None,
    fetched_at: datetime | None,
    last_failure: datetime | None,
    now: datetime,
    interval_hours: int,
) -> bool:
    """Decide whether a forecast request should be made.

    Args:
        enabled: The site fetch switch.
        latitude: Site latitude. None skips the call.
        longitude: Site longitude. None skips the call.
        timezone_name: Site time zone.
        stored_latitude: Latitude of the stored forecast.
        stored_longitude: Longitude of the stored forecast.
        stored_timezone: Time zone of the stored forecast.
        fetched_at: When the stored forecast was accepted.
        last_failure: When the last call failed or supplied nothing.
        now: Comparison instant.
        interval_hours: How long an accepted forecast stays fresh.

    Returns:
        True when the call should be made. A failure inside the last
        30 minutes waits, including after the place changes.
    """
    if not enabled or latitude is None or longitude is None:
        return False
    if last_failure is not None and now - last_failure < FAILURE_BACKOFF:
        return False
    if fetched_at is None:
        return True
    moved = (
        stored_latitude is None
        or stored_longitude is None
        or stored_timezone != timezone_name
        or round(stored_latitude, 4) != round(latitude, 4)
        or round(stored_longitude, 4) != round(longitude, 4)
    )
    if moved:
        return True
    return now - fetched_at >= timedelta(hours=interval_hours)


def _place_matches(site: Site, stored: StoredWeather) -> bool:
    """Return whether the stored forecast is for this site.

    Args:
        site: Coordinates and time zone.
        stored: Accepted forecast.

    Returns:
        True when both coordinates are set and match the stored place
        to four decimal places, and the time zone names are equal.
    """
    if site.latitude is None or site.longitude is None:
        return False
    if site.timezone != stored.timezone:
        return False
    if round(site.latitude, 4) != round(stored.latitude, 4):
        return False
    return round(site.longitude, 4) == round(stored.longitude, 4)


def view_weather(site: Site, stored: StoredWeather | None, now: datetime) -> dict[str, object] | None:
    """Return the current hour for the yard, when it should be shown.

    Args:
        site: Display switch, coordinates, and time zone.
        stored: Last accepted forecast.
        now: Timezone-aware UTC instant.

    Returns:
        Grade, temperature, precipitation, and weather code. None when
        display is off, the stored place is not the site place, or the
        current hour has no weather code. Rain and storm become cloud
        when that hour's rainfall is missing or below
        ``site.weather_rain_mm``.
    """
    if not site.weather_shown or stored is None or not _place_matches(site, stored):
        return None
    hour = current_hour(stored.forecast, now, stored.timezone)
    if hour is None or hour.weather_code is None:
        return None
    return {
        "grade": _yard_grade(hour.weather_code, hour.precipitation_mm, site.weather_rain_mm),
        "temperature_c": hour.temperature_c,
        "precipitation_mm": hour.precipitation_mm,
        "weather_code": hour.weather_code,
    }


def build_weather_report(site: Site, stored: StoredWeather | None, now: datetime) -> WeatherReport:
    """Return today's hours and the days after today.

    The yard display switch is ignored. Past days are dropped. Rain
    totals skip a reading that was never supplied and count zero.

    Args:
        site: Coordinates and time zone. The display switch is not read.
        stored: Last accepted forecast. None when nothing has been stored.
        now: Timezone-aware UTC instant.

    Returns:
        The report. ``reason`` is set when the page should not draw days.

    Raises:
        ValueError: ``now`` is naive.
    """
    if now.tzinfo is None:
        raise ValueError("naive")
    if site.latitude is None or site.longitude is None:
        return _empty_weather(site, "no_place")
    if stored is None or not _place_matches(site, stored):
        return _empty_weather(site, "no_forecast")
    try:
        zone = ZoneInfo(site.timezone)
    except ZoneInfoNotFoundError:
        return _empty_weather(site, "no_forecast")
    today = now.astimezone(zone).date().isoformat()
    hours = tuple(
        _hour_row(hour)
        for hour in stored.forecast.hourly
        if _same_day(hour.time, zone, today)
    )
    today_point: DayPoint | None = None
    later: list[DayPoint] = []
    for day in stored.forecast.daily:
        parsed = _parse_time(day.date)
        if parsed is None:
            continue
        day_iso = parsed.date().isoformat()
        if day_iso == today and today_point is None:
            today_point = day
        elif day_iso > today:
            later.append(day)
    today_row = _day_row(today_point) if today_point is not None else WeatherDayRow(today, None, None, None, None)
    day_rows = tuple(_day_row(day) for day in later)
    current = current_hour(stored.forecast, now, stored.timezone)
    now_row = None
    if current is not None and current.weather_code is not None:
        now_row = WeatherNow(
            grade_for_code(current.weather_code),
            current.temperature_c,
            current.precipitation_mm,
        )
    ahead = [None if today_point is None else today_point.precipitation_mm]
    ahead.extend(day.precipitation_mm for day in later)
    return WeatherReport(
        site.timezone,
        stored.fetched_at,
        None,
        now_row,
        today_row,
        hours,
        day_rows,
        _sum_mm(ahead),
        _sum_mm([day.precipitation_mm for day in later]),
        _sum_mm([hour.precipitation_mm for hour in hours]),
    )


def _empty_weather(site: Site, reason: str) -> WeatherReport:
    """Return a report with no hours and no days.

    Args:
        site: Site whose time zone is named on the report.
        reason: ``no_place`` or ``no_forecast``.

    Returns:
        The empty report.
    """
    return WeatherReport(site.timezone, None, reason, None, None, (), (), None, None, None)


def _hour_row(hour: HourPoint) -> WeatherHourRow:
    """Copy one stored hour onto the report.

    Args:
        hour: Accepted hour.

    Returns:
        The hour. A missing weather code leaves the grade empty.
    """
    grade = None if hour.weather_code is None else grade_for_code(hour.weather_code)
    return WeatherHourRow(hour.time, grade, hour.temperature_c, hour.precipitation_mm)


def _day_row(day: DayPoint) -> WeatherDayRow:
    """Copy one stored day onto the report.

    Args:
        day: Accepted day.

    Returns:
        The day. A missing weather code leaves the grade empty.
    """
    grade = None if day.weather_code is None else grade_for_code(day.weather_code)
    return WeatherDayRow(
        day.date,
        grade,
        day.temperature_min_c,
        day.temperature_max_c,
        day.precipitation_mm,
    )


def _same_day(text: str, zone: ZoneInfo, today: str) -> bool:
    """Return whether a forecast time falls on one local date.

    Args:
        text: ISO time. A value without an offset is in ``zone``.
        zone: Zone used when the text has no offset.
        today: Local date, ``YYYY-MM-DD``.

    Returns:
        True when the time parses and its local date is ``today``.
    """
    stamp = _as_local(text, zone)
    return stamp is not None and stamp.date().isoformat() == today


def _sum_mm(values: list[float | None]) -> float | None:
    """Add the readings that were supplied.

    Args:
        values: Millimetres. None was never supplied.

    Returns:
        The sum. None when every value is missing. Zero counts.
    """
    supplied = [value for value in values if value is not None]
    if not supplied:
        return None
    return float(sum(supplied))


def forecast_document(forecast: Forecast) -> dict[str, object]:
    """Return the JSON object stored for a forecast.

    Args:
        forecast: Accepted hours and days.

    Returns:
        Hours and days. A missing reading is JSON null.
    """
    return {
        "hourly": [
            {
                "time": hour.time,
                "temperature_c": hour.temperature_c,
                "precipitation_mm": hour.precipitation_mm,
                "weather_code": hour.weather_code,
                "cloud_cover": hour.cloud_cover,
            }
            for hour in forecast.hourly
        ],
        "daily": [
            {
                "date": day.date,
                "temperature_max_c": day.temperature_max_c,
                "temperature_min_c": day.temperature_min_c,
                "weather_code": day.weather_code,
                "precipitation_mm": day.precipitation_mm,
            }
            for day in forecast.daily
        ],
    }


def forecast_from_document(raw: object) -> Forecast:
    """Read a forecast document written by this process.

    Args:
        raw: Parsed JSON object.

    Returns:
        Hours and days. A missing field is an empty series.

    Raises:
        ValueError: ``raw`` is not an object, or a row has no time.
    """
    if not isinstance(raw, dict):
        raise ValueError("forecast")
    return Forecast(_hours_from_document(raw.get("hourly")), _days_from_document(raw.get("daily")))


def _merge_hours(
    previous: tuple[HourPoint, ...],
    block: object,
) -> tuple[tuple[HourPoint, ...], bool]:
    """Merge one hourly block onto the stored hours.

    Args:
        previous: Stored hours.
        block: The ``hourly`` object, or anything else.

    Returns:
        The hours to keep, and whether a reading was supplied.
    """
    times = _indexed_text(block, hour=True)
    if times is None:
        return previous, False
    by_time = {hour.time: hour for hour in previous}
    temperature = _column(block, "temperature_2m")
    precipitation = _column(block, "precipitation")
    codes = _column(block, "weather_code")
    cloud = _column(block, "cloud_cover")
    merged: list[HourPoint] = []
    supplied = False
    seen: dict[str, int] = {}
    for index, time in times:
        base = by_time.get(time, HourPoint(time, None, None, None, None))
        next_temperature, temperature_supplied = _keep(
            base.temperature_c, _at(temperature, index), _temperature
        )
        next_precipitation, precipitation_supplied = _keep(
            base.precipitation_mm, _at(precipitation, index), _precipitation
        )
        next_code, code_supplied = _keep(base.weather_code, _at(codes, index), _code)
        next_cloud, cloud_supplied = _keep(base.cloud_cover, _at(cloud, index), _cloud)
        supplied = supplied or temperature_supplied or precipitation_supplied or code_supplied or cloud_supplied
        point = HourPoint(time, next_temperature, next_precipitation, next_code, next_cloud)
        if time in seen:
            merged[seen[time]] = point
            continue
        seen[time] = len(merged)
        merged.append(point)
    if not supplied:
        return previous, False
    return tuple(merged), True


def _merge_days(
    previous: tuple[DayPoint, ...],
    block: object,
) -> tuple[tuple[DayPoint, ...], bool]:
    """Merge one daily block onto the stored days.

    Args:
        previous: Stored days.
        block: The ``daily`` object, or anything else.

    Returns:
        The days to keep, and whether a reading was supplied.
    """
    dates = _indexed_text(block, hour=False)
    if dates is None:
        return previous, False
    by_date = {day.date: day for day in previous}
    maximum = _column(block, "temperature_2m_max")
    minimum = _column(block, "temperature_2m_min")
    codes = _column(block, "weather_code")
    precipitation = _column(block, "precipitation_sum")
    merged: list[DayPoint] = []
    supplied = False
    seen: dict[str, int] = {}
    for index, date in dates:
        base = by_date.get(date, DayPoint(date, None, None, None, None))
        next_max, max_supplied = _keep(base.temperature_max_c, _at(maximum, index), _temperature)
        next_min, min_supplied = _keep(base.temperature_min_c, _at(minimum, index), _temperature)
        next_code, code_supplied = _keep(base.weather_code, _at(codes, index), _code)
        next_precipitation, precipitation_supplied = _keep(
            base.precipitation_mm, _at(precipitation, index), _precipitation
        )
        supplied = supplied or max_supplied or min_supplied or code_supplied or precipitation_supplied
        point = DayPoint(date, next_max, next_min, next_code, next_precipitation)
        if date in seen:
            merged[seen[date]] = point
            continue
        seen[date] = len(merged)
        merged.append(point)
    if not supplied:
        return previous, False
    return tuple(merged), True


def _indexed_text(block: object, *, hour: bool) -> list[tuple[int, str]] | None:
    """Return parseable times and the series index of each.

    Args:
        block: The ``hourly`` or ``daily`` object.
        hour: True keeps the hour string. False stores the local date.

    Returns:
        Pairs of series index and text. None when no time was supplied.
    """
    column = _column(block, "time")
    if not column:
        return None
    found: list[tuple[int, str]] = []
    for index, item in enumerate(column):
        if not isinstance(item, str):
            continue
        parsed = _parse_time(item)
        if parsed is None:
            continue
        found.append((index, item if hour else parsed.date().isoformat()))
    if not found:
        return None
    return found


def _column(block: object, name: str) -> list[object] | None:
    """Return one series list.

    Args:
        block: ``hourly`` or ``daily``.
        name: Series name.

    Returns:
        The list, or None when the series was not supplied.
    """
    if not isinstance(block, dict):
        return None
    value = block.get(name)
    if not isinstance(value, list):
        return None
    return value


def _at(column: list[object] | None, index: int) -> object:
    """Return one series value.

    Args:
        column: Series, or None when it was not supplied.
        index: Position in the time list.

    Returns:
        The value, or None when that position was not supplied.
    """
    if column is None or index >= len(column):
        return None
    return column[index]


def _keep[Value](
    previous: Value | None,
    raw: object,
    parse: object,
) -> tuple[Value | None, bool]:
    """Keep a stored reading unless a new reading was supplied.

    Args:
        previous: Stored value. None has never been supplied.
        raw: The JSON value at this time.
        parse: Turns a supplied JSON value into ``Value``.

    Returns:
        The value to store, and whether ``raw`` was a reading.
    """
    parsed = parse(raw)  # type: ignore[operator]
    if parsed is None:
        return previous, False
    return parsed, True


def _temperature(value: object) -> float | None:
    """Return a supplied temperature.

    Args:
        value: JSON value.

    Returns:
        Celsius, or None when the value is not a finite number.
    """
    return _number(value)


def _precipitation(value: object) -> float | None:
    """Return a supplied precipitation total.

    Args:
        value: JSON value.

    Returns:
        Millimetres of zero or more, or None when the value is missing
        or negative.
    """
    number = _number(value)
    if number is None or number < 0:
        return None
    return number


def _cloud(value: object) -> float | None:
    """Return a supplied cloud cover.

    Args:
        value: JSON value.

    Returns:
        Percent from 0 to 100, or None when the value is outside that.
    """
    number = _number(value)
    if number is None or number < 0 or number > 100:
        return None
    return number


def _code(value: object) -> int | None:
    """Return a supplied WMO code.

    Args:
        value: JSON value.

    Returns:
        A whole number of zero or more, or None.
    """
    number = _number(value)
    if number is None or number < 0 or not number.is_integer():
        return None
    return int(number)


def _number(value: object) -> float | None:
    """Return a finite JSON number.

    Args:
        value: JSON value. A boolean is not a number.

    Returns:
        The number, or None.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    return number


def _parse_time(text: str) -> datetime | None:
    """Parse an ISO time without choosing a zone.

    Args:
        text: ISO date or time.

    Returns:
        The parsed value, or None when it is not a time.
    """
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _as_local(text: str, zone: ZoneInfo) -> datetime | None:
    """Parse an Open-Meteo time in one zone.

    Args:
        text: ISO time. A value without an offset is in ``zone``.
        zone: Zone used when the text has no offset.

    Returns:
        An aware instant, or None when the text is not a time.
    """
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=zone)
    return parsed.astimezone(zone)


def _hours_from_document(raw: object) -> tuple[HourPoint, ...]:
    """Read stored hours.

    Args:
        raw: The ``hourly`` list.

    Returns:
        Hours. A row without a time is skipped.

    Raises:
        ValueError: ``raw`` is present and is not a list.
    """
    if raw is None:
        return ()
    if not isinstance(raw, list):
        raise ValueError("hourly")
    hours: list[HourPoint] = []
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("time"), str):
            raise ValueError("hourly")
        hours.append(
            HourPoint(
                str(item["time"]),
                _optional_number(item.get("temperature_c")),
                _optional_number(item.get("precipitation_mm")),
                _optional_code(item.get("weather_code")),
                _optional_number(item.get("cloud_cover")),
            )
        )
    return tuple(hours)


def _days_from_document(raw: object) -> tuple[DayPoint, ...]:
    """Read stored days.

    Args:
        raw: The ``daily`` list.

    Returns:
        Days.

    Raises:
        ValueError: ``raw`` is present and is not a list, or a row has no date.
    """
    if raw is None:
        return ()
    if not isinstance(raw, list):
        raise ValueError("daily")
    days: list[DayPoint] = []
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("date"), str):
            raise ValueError("daily")
        days.append(
            DayPoint(
                str(item["date"]),
                _optional_number(item.get("temperature_max_c")),
                _optional_number(item.get("temperature_min_c")),
                _optional_code(item.get("weather_code")),
                _optional_number(item.get("precipitation_mm")),
            )
        )
    return tuple(days)


def _optional_number(value: object) -> float | None:
    """Return a stored number or None.

    Args:
        value: JSON value from this process's document.

    Returns:
        The number, or None.
    """
    return _number(value)


def _optional_code(value: object) -> int | None:
    """Return a stored weather code or None.

    Args:
        value: JSON value from this process's document.

    Returns:
        The code, or None.
    """
    return _code(value)
