"""Watering schedules.

A schedule opens its zones on a start edge and starts the pump only after
one of those zones reports on in this MQTT session. The stop edge turns
the pump off, then the zones. Callers pass the time in. This module does
not read a clock and does not publish.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone
from typing import Protocol
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from watering_dashboard.domain.desired import ChannelId, DesiredState, ManualHold
from watering_dashboard.domain.live import is_stale
from watering_dashboard.domain.retention import HISTORY_YEARS, MQTT_WEEKS
from watering_dashboard.domain.sun import sun_event

_ACTIVE = frozenset({"starting", "running", "stopping"})
_PUMP_WAIT = timedelta(seconds=5)

# Saturated tokens for a schedule bar. Yard layout colours are a separate palette.
SCHEDULE_COLOURS = ("royal", "green", "amber", "violet", "teal")

# How far a schedule looks at stored daily rain before a start.
RAIN_WINDOWS = frozenset({"off", "day", "three_days", "week"})

# Where a schedule takes its start. ``clock`` uses ``start_minute``.
ANCHORS = frozenset({"clock", "sunrise", "sunset"})

# Minutes a sunrise or sunset start may sit before or after the event.
SUN_OFFSET_LIMIT = 360


@dataclass(frozen=True)
class Schedule:
    """One stored watering run.

    Args:
        id: Stable id, 1..64 characters.
        name: Operator label, 1..80 characters.
        enabled: False skips start edges. Disabling an active run is a stop.
        days: ISO weekdays, Monday 0 through Sunday 6. At least one.
        start_minute: Local minute of the day, 0..1439. Used when
            ``anchor`` is ``clock``. A sun schedule keeps the last clock
            time so a switch back still has it.
        duration_seconds: Run length, 60..14400.
        zone_ids: Yard zone ids. Empty is treated as no bound zone.
        pump_id: Yard pump object id.
        colour: One of ``SCHEDULE_COLOURS``. New schedules use ``royal``.
        rain_window: ``off``, ``day``, ``three_days``, or ``week``.
            ``off`` waters even when rain is forecast.
        anchor: ``clock``, ``sunrise``, or ``sunset``. The weekday is the
            day of that event in the site time zone.
        sun_offset_minutes: Minutes added to that day's sunrise or
            sunset. Negative is before the event. Ignored for ``clock``.
            ``-360`` through ``360``.
    """

    id: str
    name: str
    enabled: bool
    days: frozenset[int]
    start_minute: int
    duration_seconds: int
    zone_ids: tuple[str, ...]
    pump_id: str
    colour: str = "royal"
    rain_window: str = "off"
    anchor: str = "clock"
    sun_offset_minutes: int = 0


@dataclass(frozen=True)
class ScheduleRuntime:
    """Phase of one schedule.

    ``phase_deadline`` is the pump-off wait after a stop. It is not a
    deadline that starts the pump. ``pump_started`` is stored so a resumed
    run keeps commanding the pump, and a run that never had a pump does
    not gain one just because the phase is ``running``.

    Args:
        phase: ``idle``, ``starting``, ``running``, or ``stopping``.
        phase_deadline: When a stopping wait gives up. None otherwise.
        suppressed_occurrence_start: Occurrence the advisor refused.
        occurrence_start: Occurrence already decided, including a skip.
        pump_started: True after this run commanded the pump on.
        zone_channels: Solenoid channels resolved on the latest tick.
        pump_channel: Bound pump, or None when missing or kind-conflicting.
        running_since: When this occurrence entered ``running``. None
            until then, and after the run has been recorded.
    """

    phase: str = "idle"
    phase_deadline: datetime | None = None
    suppressed_occurrence_start: datetime | None = None
    occurrence_start: datetime | None = None
    pump_started: bool = False
    zone_channels: tuple[ChannelId, ...] = ()
    pump_channel: ChannelId | None = None
    running_since: datetime | None = None


@dataclass(frozen=True)
class ObjectBinding:
    """One yard object resolved to a channel for the tick.

    Args:
        channel: Hardware channel, or None when the object is unbound.
        kind_conflict: True when the online module kind disagrees. The
            tick treats that like unbound.
    """

    channel: ChannelId | None
    kind_conflict: bool = False


@dataclass(frozen=True)
class ChannelReport:
    """Latest payload the tick may use as a confirmation.

    Args:
        payload: Canonical text such as ``on``, ``off``, or ``fault``.
        received_at: When this process handled it. None is unseen.
        session_replay: True for the first retained delivery this session,
            and for a payload restored from the database.
        stale: True when the caller already decided the payload is stale.
    """

    payload: str
    received_at: datetime | None
    session_replay: bool = False
    stale: bool = False


PUMP_REPEAT_SECONDS = frozenset({15, 30, 60, 120})
SOLENOID_REPEAT_SECONDS = frozenset({30, 60, 120, 300, 600})
OVERRIDE_SECONDS = frozenset({900, 1800, 3600, 7200, 14400, 28800, 86400})
WEATHER_INTERVAL_HOURS = frozenset({6, 12, 24})
WEATHER_RAIN_MM_MAX = 50


@dataclass(frozen=True)
class Site:
    """Household timezone, coordinates, and command settings.

    Args:
        timezone: IANA name. ``UTC`` until the operator sets one.
        latitude: Degrees, or None.
        longitude: Degrees, or None. Both coordinates are set or both null.
        pump_repeat_seconds: How often a pump command is sent again.
            Shorter than the board's 3 minute cutoff.
        pump_repeat_off: When False, a periodic pass skips a pump whose
            command is off. The off that turns it off is still sent once.
        solenoid_repeat_seconds: How often a solenoid mask is sent again.
            Shorter than the board's 15 minute cutoff.
        solenoid_repeat_off: When False, a periodic pass skips an all-off
            mask. The mask that turns the zones off is still sent once.
        override_seconds: How long a manual hold or a sensor held off
            lasts. None keeps it until Return to schedule, or until the
            operator turns the sensor back on.
        weather_shown: When True, the yard uses the current forecast hour.
        weather_fetch: When True, the forecast is requested on the interval.
        weather_interval_hours: How long an accepted forecast stays fresh.
            One of 6, 12, or 24.
        weather_rain_mm: Millimetres the current hour needs before the
            yard draws rain or storm. Zero still counts a supplied dry
            hour when the weather code says rain.
        history_years: Whole years of readings and runs to keep, 1 through 20.
        mqtt_retention_weeks: Whole weeks of MQTT messages to keep, 1 through 52.
    """

    timezone: str = "UTC"
    latitude: float | None = None
    longitude: float | None = None
    pump_repeat_seconds: int = 60
    pump_repeat_off: bool = True
    solenoid_repeat_seconds: int = 60
    solenoid_repeat_off: bool = True
    override_seconds: int | None = 7200
    weather_shown: bool = True
    weather_fetch: bool = True
    weather_interval_hours: int = 6
    weather_rain_mm: float = 0.5
    history_years: int = 5
    mqtt_retention_weeks: int = 2


@dataclass(frozen=True)
class Transition:
    """One phase change on a tick.

    Args:
        schedule_id: Schedule whose phase changed.
        phase: Phase after the change.
    """

    schedule_id: str
    phase: str


@dataclass(frozen=True)
class TickResult:
    """Runtime and holds after one instant.

    Args:
        runtime: Phase of each schedule. The caller's dict is not mutated.
        holds: Manual holds still in force.
        suppress_auto_on: Post-reset latches still in force.
        transitions: Phase changes, in schedule order.
        warnings: One entry per schedule that skipped an occurrence
            because no zone was bound. Not repeated on later ticks.
    """

    runtime: dict[str, ScheduleRuntime]
    holds: dict[ChannelId, ManualHold]
    suppress_auto_on: set[ChannelId]
    transitions: tuple[Transition, ...]
    warnings: tuple[str, ...]


class WeatherAdvisor(Protocol):
    """Decides whether one occurrence may open valves."""

    def allow(self, schedule: Schedule, at: datetime) -> bool:
        """Return whether this occurrence may start.

        Called once per start edge, not per tick. False skips the
        occurrence until the next one. Stop edges are not consulted.

        Args:
            schedule: The schedule that would become active.
            at: Timezone-aware UTC instant of the edge.

        Returns:
            True to open valves.
        """


class PermitAdvisor:
    """Advisor used until the site slice supplies a weather rule.

    ``allow`` returns True. This is not the site slice's ``AlwaysAllow``.
    """

    def allow(self, schedule: Schedule, at: datetime) -> bool:
        """Allow the occurrence.

        Args:
            schedule: The schedule that would become active.
            at: Timezone-aware UTC instant of the edge.

        Returns:
            True.
        """
        del schedule, at
        return True


def idle_runtime() -> ScheduleRuntime:
    """Return a schedule that is not in a run.

    Returns:
        Phase ``idle`` with no deadline and no commanded pump.
    """
    return ScheduleRuntime()


def new_schedule_id() -> str:
    """Return a new schedule id.

    Returns:
        Sixteen hex characters.
    """
    return uuid4().hex[:16]


def days_to_mask(days: frozenset[int] | set[int]) -> int:
    """Pack weekdays into a bit mask.

    Args:
        days: ISO weekdays, Monday 0 through Sunday 6.

    Returns:
        Bit 0 for Monday through bit 6 for Sunday.
    """
    mask = 0
    for day in days:
        mask |= 1 << day
    return mask


def mask_to_days(mask: int) -> frozenset[int]:
    """Unpack a weekday bit mask.

    Args:
        mask: Bit 0 for Monday through bit 6 for Sunday.

    Returns:
        The set weekdays.
    """
    return frozenset(day for day in range(7) if mask & (1 << day))


def parse_site(body: Mapping[str, object], previous: Site | None = None) -> Site:
    """Validate a site write.

    Command fields that the body omits stay as they are on ``previous``.
    A body with only the time zone and coordinates therefore does not
    reset the repeater. With no previous site, an omitted command field
    uses the household default.

    Args:
        body: JSON object with ``timezone``, ``latitude``, and ``longitude``.
            Optional ``pump_repeat_seconds``, ``pump_repeat_off``,
            ``solenoid_repeat_seconds``, ``solenoid_repeat_off``,
            ``override_seconds``, ``weather_shown``, ``weather_fetch``,
            ``weather_interval_hours``, ``weather_rain_mm``,
            ``history_years``, and ``mqtt_retention_weeks``.
        previous: Stored site. None uses the defaults for omitted fields.

    Returns:
        The site to store.

    Raises:
        ValueError: The timezone is not an IANA name, the coordinates
            are not both null or both inside range, or a command field
            is not one of the allowed values.
    """
    stored = Site() if previous is None else previous
    timezone_name = body.get("timezone")
    if not isinstance(timezone_name, str) or timezone_name == "":
        raise ValueError("timezone")
    try:
        ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("timezone") from None
    latitude = _coordinate(body.get("latitude"), "latitude", -90, 90)
    longitude = _coordinate(body.get("longitude"), "longitude", -180, 180)
    if (latitude is None) != (longitude is None):
        raise ValueError("coordinates")
    return Site(
        timezone_name,
        latitude,
        longitude,
        _choice(body, "pump_repeat_seconds", stored.pump_repeat_seconds, PUMP_REPEAT_SECONDS),
        _flag(body, "pump_repeat_off", stored.pump_repeat_off),
        _choice(
            body,
            "solenoid_repeat_seconds",
            stored.solenoid_repeat_seconds,
            SOLENOID_REPEAT_SECONDS,
        ),
        _flag(body, "solenoid_repeat_off", stored.solenoid_repeat_off),
        _override(body, stored.override_seconds),
        _flag(body, "weather_shown", stored.weather_shown),
        _flag(body, "weather_fetch", stored.weather_fetch),
        _choice(body, "weather_interval_hours", stored.weather_interval_hours, WEATHER_INTERVAL_HOURS),
        _millimetres(body, "weather_rain_mm", stored.weather_rain_mm, WEATHER_RAIN_MM_MAX),
        _choice(body, "history_years", stored.history_years, HISTORY_YEARS),
        _choice(body, "mqtt_retention_weeks", stored.mqtt_retention_weeks, MQTT_WEEKS),
    )


def site_document(
    site: Site,
    *,
    weather_fetched_at: str | None = None,
    weather_failed_at: str | None = None,
    weather_failure: str | None = None,
) -> dict[str, object]:
    """Return the site JSON used by bootstrap and ``GET /api/site``.

    Args:
        site: Stored site.
        weather_fetched_at: When the forecast was last accepted, or None
            when no reading has been stored. The field is not a setting.
        weather_failed_at: When the last attempt failed, or None.
            The field is not a setting.
        weather_failure: Short reason for that attempt, or None.

    Returns:
        Timezone, coordinates, repeat intervals, the off-repeat flags,
        the weather switches, and ``override_seconds`` or None.
    """
    return {
        "timezone": site.timezone,
        "latitude": site.latitude,
        "longitude": site.longitude,
        "pump_repeat_seconds": site.pump_repeat_seconds,
        "pump_repeat_off": site.pump_repeat_off,
        "solenoid_repeat_seconds": site.solenoid_repeat_seconds,
        "solenoid_repeat_off": site.solenoid_repeat_off,
        "override_seconds": site.override_seconds,
        "weather_shown": site.weather_shown,
        "weather_fetch": site.weather_fetch,
        "weather_interval_hours": site.weather_interval_hours,
        "weather_rain_mm": site.weather_rain_mm,
        "history_years": site.history_years,
        "mqtt_retention_weeks": site.mqtt_retention_weeks,
        "weather_fetched_at": weather_fetched_at,
        "weather_failed_at": weather_failed_at,
        "weather_failure": weather_failure,
    }


def _choice(
    body: Mapping[str, object],
    key: str,
    default: int,
    allowed: frozenset[int],
) -> int:
    """Return one allowed interval, or the stored value when the key is absent.

    Args:
        body: JSON object.
        key: Field name.
        default: Value used when the field is omitted.
        allowed: Seconds the operator may store.

    Returns:
        The interval in seconds.

    Raises:
        ValueError: The field is present and is not one of ``allowed``.
            A boolean is rejected even though it is an int.
    """
    if key not in body:
        return default
    value = body[key]
    if isinstance(value, bool) or not isinstance(value, int) or value not in allowed:
        raise ValueError(key)
    return value


def _flag(body: Mapping[str, object], key: str, default: bool) -> bool:
    """Return a JSON boolean, or the stored value when the key is absent.

    Args:
        body: JSON object.
        key: Field name.
        default: Value used when the field is omitted.

    Returns:
        The flag.

    Raises:
        ValueError: The field is present and is not a boolean.
    """
    if key not in body:
        return default
    value = body[key]
    if not isinstance(value, bool):
        raise ValueError(key)
    return value


def _millimetres(
    body: Mapping[str, object],
    key: str,
    default: float,
    high: float,
) -> float:
    """Return a millimetre setting, or the stored value when the key is absent.

    Args:
        body: JSON object.
        key: Field name.
        default: Value used when the field is omitted.
        high: Largest millimetre value the operator may store.

    Returns:
        The stored millimetres. An integer JSON number is accepted.

    Raises:
        ValueError: The field is present and is not a finite number from
            zero through ``high``. A boolean is rejected.
    """
    if key not in body:
        return default
    value = body[key]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(key)
    number = float(value)
    if (
        number != number
        or number in (float("inf"), float("-inf"))
        or number < 0
        or number > high
    ):
        raise ValueError(key)
    return number


def _override(body: Mapping[str, object], default: int | None) -> int | None:
    """Return the override limit, or the stored value when the key is absent.

    Args:
        body: JSON object.
        default: Value used when ``override_seconds`` is omitted.

    Returns:
        Seconds, or None when overrides are not cleared by time.

    Raises:
        ValueError: The field is present and is not null or an allowed
            duration. A boolean is rejected.
    """
    if "override_seconds" not in body:
        return default
    value = body["override_seconds"]
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value not in OVERRIDE_SECONDS:
        raise ValueError("override_seconds")
    return value


def parse_schedule(
    body: Mapping[str, object],
    *,
    schedule_id: str,
    kinds: Mapping[str, str] | None = None,
) -> Schedule:
    """Validate a schedule write.

    Args:
        body: JSON object using ``days`` and ``pump_id``.
        schedule_id: Id to store. The client does not choose it on create.
        kinds: Object id to yard type. When given, every zone id must be
            a zone and the pump id must be a pump.

    Returns:
        The schedule to store.

    Raises:
        ValueError: A field is missing, the wrong type, or out of range.
            Booleans are rejected where a number is required.
    """
    name = body.get("name")
    if not isinstance(name, str) or not 1 <= len(name) <= 80:
        raise ValueError("name")
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise ValueError("enabled")
    days = _days(body.get("days"))
    start_minute = _whole(body.get("start_minute"), "start_minute", 0, 1439)
    duration_seconds = _whole(body.get("duration_seconds"), "duration_seconds", 60, 14400)
    zone_ids = _ids(body.get("zone_ids"), "zone_ids")
    pump_id = body.get("pump_id")
    if not isinstance(pump_id, str) or pump_id == "":
        raise ValueError("pump_id")
    colour = body.get("colour")
    if colour not in SCHEDULE_COLOURS:
        raise ValueError("colour")
    rain_window = body.get("rain_window", "off")
    if not isinstance(rain_window, str) or rain_window not in RAIN_WINDOWS:
        raise ValueError("rain_window")
    anchor = body.get("anchor", "clock")
    if not isinstance(anchor, str) or anchor not in ANCHORS:
        raise ValueError("anchor")
    if "sun_offset_minutes" in body:
        sun_offset_minutes = _whole(
            body.get("sun_offset_minutes"),
            "sun_offset_minutes",
            -SUN_OFFSET_LIMIT,
            SUN_OFFSET_LIMIT,
        )
    else:
        sun_offset_minutes = 0
    if kinds is not None:
        for zone_id in zone_ids:
            if kinds.get(zone_id) != "zone":
                raise ValueError("zone_ids")
        if kinds.get(pump_id) != "pump":
            raise ValueError("pump_id")
    return Schedule(
        id=schedule_id,
        name=name,
        enabled=enabled,
        days=days,
        start_minute=start_minute,
        duration_seconds=duration_seconds,
        zone_ids=zone_ids,
        pump_id=pump_id,
        colour=str(colour),
        rain_window=rain_window,
        anchor=anchor,
        sun_offset_minutes=sun_offset_minutes,
    )


def schedule_covers(
    schedule: Schedule,
    at: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> bool:
    """Report whether ``at`` sits inside a selected run.

    The window is half-open: it includes the start and excludes the
    instant ``duration`` later. A stop on the next civil day counts
    even when that day is not selected. A disabled schedule never covers.
    A start that does not exist that day is skipped. A start that happens
    twice uses the first occurrence only.

    Args:
        schedule: Stored schedule.
        at: Timezone-aware UTC instant.
        tz: Site timezone.
        latitude: Degrees north. A sun schedule with no coordinates
            does not cover.
        longitude: Degrees east.

    Returns:
        True when a run that started on a selected day still contains ``at``.
    """
    return _containing_start(schedule, at, tz, latitude, longitude) is not None


def covering_start(
    schedule: Schedule,
    at: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> datetime | None:
    """Return the start of the run that contains ``at``.

    Args:
        schedule: Stored schedule.
        at: Timezone-aware UTC instant.
        tz: Site timezone.
        latitude: Degrees north. Used when ``anchor`` is a sun event.
        longitude: Degrees east.

    Returns:
        The UTC start, or None when ``at`` is outside every window.
        A disabled schedule has no containing start.
    """
    return _containing_start(schedule, at, tz, latitude, longitude)


def next_edge(
    schedule: Schedule,
    at: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> datetime | None:
    """Return the next start or stop in site local time.

    Args:
        schedule: Stored schedule.
        at: Timezone-aware UTC instant.
        tz: Site timezone.
        latitude: Degrees north. Used when ``anchor`` is a sun event.
        longitude: Degrees east.

    Returns:
        The stop when ``at`` is inside a run, otherwise the next start
        within eight civil days. None when the schedule is disabled or
        no start exists in that search.
    """
    if not schedule.enabled:
        return None
    start = _containing_start(schedule, at, tz, latitude, longitude)
    if start is not None:
        stop = start + timedelta(seconds=schedule.duration_seconds)
        return stop.astimezone(tz)
    local_date = at.astimezone(tz).date()
    for offset in range(8):
        day = local_date + timedelta(days=offset)
        if day.weekday() not in schedule.days:
            continue
        candidate = _occurrence_start(schedule, day, tz, latitude, longitude)
        if candidate is not None and candidate > at:
            return candidate.astimezone(tz)
    return None


def occurrence_starts(
    schedule: Schedule,
    start: datetime,
    end: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> list[datetime]:
    """List run starts that fall inside a half-open window.

    Args:
        schedule: Stored schedule. A disabled schedule has no starts.
        start: Inclusive UTC instant.
        end: Exclusive UTC instant.
        tz: Site timezone. Wall times come from this zone.
        latitude: Degrees north. Used when ``anchor`` is a sun event.
        longitude: Degrees east.

    Returns:
        UTC starts, oldest first. A start that falls in a DST gap is
        skipped. A wall time that happens twice contributes the first
        occurrence only. A sun start is included when its instant is
        inside the window, including one whose event day is the day
        before or the day after that window.

    Raises:
        ValueError: An instant is naive, or ``end`` is not after ``start``.
    """
    if start.tzinfo is None or end.tzinfo is None:
        raise ValueError("instant")
    if end <= start:
        raise ValueError("range")
    if not schedule.enabled:
        return []
    first = start.astimezone(tz).date()
    last = (end.astimezone(tz) - timedelta(microseconds=1)).date()
    if schedule.anchor != "clock":
        first -= timedelta(days=1)
        last += timedelta(days=1)
    found: list[datetime] = []
    day = first
    while day <= last:
        if day.weekday() in schedule.days:
            candidate = _occurrence_start(schedule, day, tz, latitude, longitude)
            if candidate is not None and start <= candidate < end:
                found.append(candidate)
        day += timedelta(days=1)
    return found


def schedule_document(
    schedule: Schedule,
    runtime: ScheduleRuntime | None,
    at: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> dict:
    """Build one schedule JSON object.

    Args:
        schedule: Stored schedule.
        runtime: Current phase. None is ``idle``.
        at: Timezone-aware UTC instant.
        tz: Site timezone.
        latitude: Degrees north. Used when ``anchor`` is a sun event.
        longitude: Degrees east.

    Returns:
        The wire object, including ``days``, ``colour``, ``rain_window``,
        ``anchor``, ``sun_offset_minutes``, ``day_starts``, and
        ``next_edge``. A disabled schedule has ``next_edge`` null.
        ``day_starts`` is seven minutes, Monday first, for the site week
        that contains ``at``. A missing start is null.
    """
    phase = "idle" if runtime is None else runtime.phase
    edge = next_edge(schedule, at, tz, latitude=latitude, longitude=longitude)
    return {
        "id": schedule.id,
        "name": schedule.name,
        "enabled": schedule.enabled,
        "days": sorted(schedule.days),
        "start_minute": schedule.start_minute,
        "duration_seconds": schedule.duration_seconds,
        "zone_ids": list(schedule.zone_ids),
        "pump_id": schedule.pump_id,
        "colour": schedule.colour,
        "rain_window": schedule.rain_window,
        "anchor": schedule.anchor,
        "sun_offset_minutes": schedule.sun_offset_minutes,
        "day_starts": _week_day_starts(schedule, at, tz, latitude, longitude),
        "phase": phase,
        "next_edge": None if edge is None else edge.isoformat(),
    }


def active_ids(runtime: Mapping[str, ScheduleRuntime]) -> list[str]:
    """List schedules that are starting, running, or stopping.

    Args:
        runtime: Phase of each schedule.

    Returns:
        Sorted schedule ids.
    """
    return sorted(schedule_id for schedule_id, row in runtime.items() if row.phase in _ACTIVE)


def schedule_tick(
    schedules: Sequence[Schedule],
    runtime: Mapping[str, ScheduleRuntime],
    holds: Mapping[ChannelId, ManualHold],
    suppress_auto_on: set[ChannelId],
    reported: Mapping[ChannelId, ChannelReport | str],
    bindings: Mapping[str, ObjectBinding],
    tz: ZoneInfo,
    advisor: WeatherAdvisor,
    at: datetime,
    *,
    synthesize: bool = False,
    latitude: float | None = None,
    longitude: float | None = None,
) -> TickResult:
    """Advance every schedule across one instant.

    A live start or stop clears manual holds on the channels that edge
    includes, and a start also clears ``suppress_auto_on`` for its pump.
    A synthesized missed stop, used before the first publish of a session,
    does neither. It drops straight to idle.

    Args:
        schedules: Stored schedules.
        runtime: Phase before this tick. Missing ids are idle.
        holds: Manual holds. Not mutated.
        suppress_auto_on: Post-reset latches. Not mutated.
        reported: Latest payloads. A string is a live, fresh payload.
        bindings: Object id to channel. Unbound and kind-conflicting
            zones are skipped.
        tz: Site timezone.
        advisor: Consulted once when a schedule would enter its window.
        at: Timezone-aware UTC instant.
        synthesize: True only on the tick before a session's first publish.
            An elapsed window goes idle without the pump-off wait.
        latitude: Degrees north. A sun schedule with no coordinates
            does not start.
        longitude: Degrees east.

    Returns:
        New runtime, holds, latches, transitions, and skip warnings.
    """
    holds_out = dict(holds)
    suppress_out = set(suppress_auto_on)
    warnings: list[str] = []
    transitions: list[Transition] = []
    current: dict[str, ScheduleRuntime] = {}
    for schedule in schedules:
        zones, pump = bound_channels(schedule, bindings)
        previous = runtime.get(schedule.id, idle_runtime())
        current[schedule.id] = replace(previous, zone_channels=zones, pump_channel=pump)
    original = dict(current)
    ending = {
        schedule.id
        for schedule in schedules
        if original[schedule.id].phase == "running"
        and not schedule_covers(schedule, at, tz, latitude=latitude, longitude=longitude)
    }
    for schedule in schedules:
        row = _advance(
            schedule,
            current[schedule.id],
            original,
            ending,
            schedules,
            holds_out,
            suppress_out,
            reported,
            tz,
            advisor,
            at,
            synthesize,
            warnings,
            latitude,
            longitude,
        )
        if row.phase != original[schedule.id].phase:
            transitions.append(Transition(schedule.id, row.phase))
        current[schedule.id] = row
    return TickResult(current, holds_out, suppress_out, tuple(transitions), tuple(warnings))


def resolve_desired(
    channels: Sequence[ChannelId],
    schedules: Sequence[object],
    holds: Mapping[ChannelId, ManualHold],
    reported: Mapping[ChannelId, ChannelReport | str],
    suppress_auto_on: set[ChannelId],
    at: datetime,
    runtime: Mapping[str, ScheduleRuntime] | None = None,
    tz: ZoneInfo | None = None,
) -> dict[ChannelId, bool]:
    """Resolve the desired bit for each channel at one instant.

    Fault forces a pump off. A manual hold wins until an edge clears it.
    The post-reset latch forces a pump off. Otherwise the bit is on when
    any active schedule wants the channel. An idle schedule does not.

    Args:
        channels: Solenoid and pump channels under consideration.
        schedules: Stored schedules. An object without a string ``id``
            wants nothing.
        holds: Manual holds still in force.
        reported: Latest payloads. Fault forces a pump bit off.
        suppress_auto_on: Post-reset latches.
        at: Timezone-aware UTC instant. The phase has already been advanced.
        runtime: Phase of each schedule. None means every schedule is idle.
        tz: Site timezone. Unused once the phase is known.

    Returns:
        Desired on/off per channel. Does not publish.
    """
    del at, tz
    phases = {} if runtime is None else runtime
    resolved: dict[ChannelId, bool] = {}
    for channel in channels:
        if channel.kind == "pump" and _payload(reported.get(channel)) == "fault":
            resolved[channel] = False
            continue
        hold = holds.get(channel)
        if hold is not None:
            resolved[channel] = hold.on
            continue
        if channel in suppress_auto_on:
            resolved[channel] = False
            continue
        resolved[channel] = any(
            _schedule_wants(channel, schedule, phases) for schedule in schedules
        )
    return resolved


def channels_for(
    schedules: Sequence[Schedule],
    runtime: Mapping[str, ScheduleRuntime],
    holds: Mapping[ChannelId, ManualHold],
    suppress_auto_on: set[ChannelId],
) -> list[ChannelId]:
    """List channels whose bit this tick might change.

    Args:
        schedules: Stored schedules.
        runtime: Phase after the tick, including resolved channels.
        holds: Manual holds still in force.
        suppress_auto_on: Post-reset latches.

    Returns:
        Zone channels, pump channels, holds, and latches, without duplicates.
    """
    found: list[ChannelId] = []
    seen: set[ChannelId] = set()

    def add(channel: ChannelId | None) -> None:
        if channel is None or channel in seen:
            return
        seen.add(channel)
        found.append(channel)

    for schedule in schedules:
        row = runtime.get(schedule.id)
        if row is None:
            continue
        for channel in row.zone_channels:
            add(channel)
        add(row.pump_channel)
    for channel in holds:
        add(channel)
    for channel in suppress_auto_on:
        add(channel)
    return found


def apply_resolution(
    desired: DesiredState,
    resolved: Mapping[ChannelId, bool],
    holds: Mapping[ChannelId, ManualHold],
    suppress_auto_on: set[ChannelId],
    at: datetime,
) -> bool:
    """Write resolved bits onto desired state.

    A bit and its hold are stored independently, so a schedule can turn a
    channel on without a manual hold. The post-reset latch is written from
    ``suppress_auto_on``.

    Args:
        desired: Desired bits. Updated in place when a row changes.
        resolved: On/off per channel.
        holds: Manual holds still in force. Presence is the hold flag.
        suppress_auto_on: Pumps whose latch stays set.
        at: Timestamp stored on a row that changes.

    Returns:
        Channels whose stored row changed.
    """
    changed: list[ChannelId] = []
    for channel, on in resolved.items():
        manual = channel in holds
        if channel.kind == "solenoid" and channel.channel is not None:
            row = desired.solenoid_row(channel.prefix, channel.slot, channel.channel)
            if row is not None and row.on == on and row.manual_hold == manual:
                continue
            if row is None and not on and not manual:
                continue
            desired.restore_solenoid(
                channel.prefix, channel.slot, channel.channel, on, manual, at
            )
            changed.append(channel)
            continue
        if channel.kind != "pump":
            continue
        latched = channel in suppress_auto_on
        row = desired.pump_row(channel.prefix, channel.slot)
        if (
            row is not None
            and row.on == on
            and row.manual_hold == manual
            and row.suppress_auto_on == latched
        ):
            continue
        if row is None and not on and not manual and not latched:
            continue
        desired.restore_pump(
            channel.prefix, channel.slot, on, manual, latched, at
        )
        changed.append(channel)
    return changed


def return_to_schedule(
    channel: ChannelId,
    holds: Mapping[ChannelId, ManualHold],
) -> dict[ChannelId, ManualHold]:
    """Drop the manual hold on one control.

    Args:
        channel: The zone solenoid or the pump the operator released.
        holds: Manual holds still in force.

    Returns:
        The other holds. The caller resolves again. A channel no schedule
        includes resolves off.
    """
    return {key: value for key, value in holds.items() if key != channel}


def persisted_key(row: ScheduleRuntime) -> tuple:
    """Return the runtime fields that survive a restart.

    Args:
        row: Phase after a tick.

    Returns:
        Phase, deadline, the two occurrence instants, and ``pump_started``.
        Resolved channels are left out. They are rebuilt on the next tick.
    """
    return (
        row.phase,
        row.phase_deadline,
        row.suppressed_occurrence_start,
        row.occurrence_start,
        row.pump_started,
        row.running_since,
    )


def bound_channels(
    schedule: Schedule,
    bindings: Mapping[str, ObjectBinding],
) -> tuple[tuple[ChannelId, ...], ChannelId | None]:
    """Resolve a schedule's objects to channels.

    Args:
        schedule: Stored schedule.
        bindings: Object id to channel.

    Returns:
        The solenoid channels that remain, and the pump channel. Missing,
        unbound, and kind-conflicting objects are omitted. A pump that
        does not resolve is None.
    """
    zones: list[ChannelId] = []
    for zone_id in schedule.zone_ids:
        found = _usable(bindings.get(zone_id), "solenoid")
        if found is not None:
            zones.append(found)
    pump = _usable(bindings.get(schedule.pump_id), "pump")
    return tuple(zones), pump


def _advance(
    schedule: Schedule,
    row: ScheduleRuntime,
    original: Mapping[str, ScheduleRuntime],
    ending: set[str],
    schedules: Sequence[Schedule],
    holds: dict[ChannelId, ManualHold],
    suppress: set[ChannelId],
    reported: Mapping[ChannelId, ChannelReport | str],
    tz: ZoneInfo,
    advisor: WeatherAdvisor,
    at: datetime,
    synthesize: bool,
    warnings: list[str],
    latitude: float | None,
    longitude: float | None,
) -> ScheduleRuntime:
    """Advance one schedule.

    Args:
        schedule: Stored schedule.
        row: Phase with channels refreshed for this tick.
        original: Phases before any schedule on this tick changed.
        ending: Runs whose window has ended, computed before stops.
        schedules: All stored schedules.
        holds: Holds to update when a live edge includes a channel.
        suppress: Latches to update when a start includes a pump.
        reported: Latest payloads.
        tz: Site timezone.
        advisor: Consulted once per new occurrence.
        at: Timezone-aware UTC instant.
        synthesize: True when a missed stop must not wait or clear holds.
        warnings: Skip messages appended at most once per occurrence.
        latitude: Degrees north. A sun schedule with no coordinates
            does not start.
        longitude: Degrees east.

    Returns:
        The phase after this instant.
    """
    covers = schedule_covers(schedule, at, tz, latitude=latitude, longitude=longitude)
    if synthesize and row.phase in _ACTIVE and not covers:
        return _to_idle(row)
    if row.phase in ("starting", "running") and not covers:
        row = _begin_stop(schedule, row, original, ending, schedules, holds)
        row = _finish_stop(row, reported, at)
    elif row.phase == "stopping" and not covers:
        return _finish_stop(row, reported, at)
    elif row.phase == "stopping" and covers:
        row = _to_idle(row)
    if row.phase == "idle" and covers:
        row = _begin_start(
            schedule,
            row,
            holds,
            suppress,
            tz,
            advisor,
            at,
            warnings,
            latitude,
            longitude,
        )
    if row.phase == "starting":
        return _promote(row, reported, suppress, at)
    return row


def _begin_start(
    schedule: Schedule,
    row: ScheduleRuntime,
    holds: dict[ChannelId, ManualHold],
    suppress: set[ChannelId],
    tz: ZoneInfo,
    advisor: WeatherAdvisor,
    at: datetime,
    warnings: list[str],
    latitude: float | None,
    longitude: float | None,
) -> ScheduleRuntime:
    """Open a window, or remember that this occurrence will not run.

    Args:
        schedule: Stored schedule.
        row: Idle phase with channels refreshed.
        holds: Holds cleared on the channels this edge includes.
        suppress: Latch cleared for the bound pump.
        tz: Site timezone.
        advisor: Consulted once for this occurrence.
        at: Timezone-aware UTC instant.
        warnings: Receives one skip line when no zone is bound.
        latitude: Degrees north.
        longitude: Degrees east.

    Returns:
        ``starting``, or idle with the occurrence recorded.
    """
    start = _containing_start(schedule, at, tz, latitude, longitude)
    if start is None:
        return row
    if row.suppressed_occurrence_start == start or row.occurrence_start == start:
        return row
    if not advisor.allow(schedule, at):
        return replace(
            idle_runtime(),
            suppressed_occurrence_start=start,
            occurrence_start=start,
            pump_channel=row.pump_channel,
        )
    if not row.zone_channels:
        warnings.append(f"schedule {schedule.id} skipped; no zone is bound")
        return replace(
            idle_runtime(),
            suppressed_occurrence_start=row.suppressed_occurrence_start,
            occurrence_start=start,
            pump_channel=row.pump_channel,
        )
    for channel in row.zone_channels:
        holds.pop(channel, None)
    if row.pump_channel is not None:
        holds.pop(row.pump_channel, None)
        suppress.discard(row.pump_channel)
    return replace(
        row,
        phase="starting",
        phase_deadline=None,
        suppressed_occurrence_start=None,
        occurrence_start=start,
        pump_started=False,
        running_since=None,
    )


def _promote(
    row: ScheduleRuntime,
    reported: Mapping[ChannelId, ChannelReport | str],
    suppress: set[ChannelId],
    at: datetime,
) -> ScheduleRuntime:
    """Start the pump once a zone has confirmed on.

    Five seconds with no confirmation leaves the phase in ``starting``.
    There is no deadline that starts the pump.

    Args:
        row: Starting phase.
        reported: Latest payloads.
        suppress: Latches. A latched pump stays in ``starting``.
        at: Timezone-aware UTC instant, used for the stale predicate.

    Returns:
        ``running`` when a zone confirmed and the pump may start, otherwise
        the same starting phase.
    """
    if not any(_confirmed(channel, reported, at) for channel in row.zone_channels):
        return row
    if row.pump_channel is None:
        return replace(row, phase="running", pump_started=False)
    if _payload(reported.get(row.pump_channel)) == "fault":
        return row
    if row.pump_channel in suppress:
        return row
    return replace(row, phase="running", pump_started=True)


def _begin_stop(
    schedule: Schedule,
    row: ScheduleRuntime,
    original: Mapping[str, ScheduleRuntime],
    ending: set[str],
    schedules: Sequence[Schedule],
    holds: dict[ChannelId, ManualHold],
) -> ScheduleRuntime:
    """Leave a window.

    Args:
        schedule: Schedule whose window ended or that was disabled.
        row: Starting or running phase.
        original: Phases before this tick's stops.
        ending: Runs that are also leaving on this tick.
        schedules: All stored schedules.
        holds: Holds cleared on the channels this edge includes.

    Returns:
        Idle when the pump was never commanded or another run still wants
        it. Otherwise ``stopping``. The caller adds the five-second deadline.
    """
    for channel in row.zone_channels:
        holds.pop(channel, None)
    if row.pump_channel is not None:
        holds.pop(row.pump_channel, None)
    if not row.pump_started or _other_wants_pump(schedule.id, row.pump_channel, original, ending, schedules, holds):
        return _to_idle(row)
    return replace(
        row,
        phase="stopping",
        phase_deadline=None,  # filled by the caller via _with_deadline
        pump_started=False,
    )


def _other_wants_pump(
    schedule_id: str,
    pump: ChannelId | None,
    original: Mapping[str, ScheduleRuntime],
    ending: set[str],
    schedules: Sequence[Schedule],
    holds: Mapping[ChannelId, ManualHold],
) -> bool:
    """Report whether the pump should stay on after this schedule leaves.

    Args:
        schedule_id: Schedule that is leaving.
        pump: Its pump channel.
        original: Phases before this tick's stops.
        ending: Other runs that are also leaving. They do not count.
        schedules: All stored schedules.
        holds: Holds after this edge cleared its own channels.

    Returns:
        True when another run has started that pump, or a hold still says on.
    """
    if pump is None:
        return False
    hold = holds.get(pump)
    if hold is not None and hold.on:
        return True
    for other in schedules:
        if other.id == schedule_id or other.id in ending:
            continue
        other_row = original.get(other.id)
        if other_row is None:
            continue
        if other_row.phase == "running" and other_row.pump_started and other_row.pump_channel == pump:
            return True
    return False


def _finish_stop(
    row: ScheduleRuntime,
    reported: Mapping[ChannelId, ChannelReport | str],
    at: datetime,
) -> ScheduleRuntime:
    """Complete a pump-off wait, or keep waiting.

    A missing report is not off. The wait ends when the pump reports off,
    the pump is unbound, or five seconds have elapsed.

    Args:
        row: Stopping phase, or a phase that just entered it without a deadline.
        reported: Latest payloads.
        at: Timezone-aware UTC instant.

    Returns:
        Idle when the wait is over, otherwise stopping.
    """
    if row.phase != "stopping":
        return row
    deadline = row.phase_deadline
    if deadline is None:
        deadline = at + _PUMP_WAIT
        row = replace(row, phase_deadline=deadline)
    if row.pump_channel is None:
        return _to_idle(row)
    if _payload(reported.get(row.pump_channel)) == "off":
        return _to_idle(row)
    if at >= deadline:
        return _to_idle(row)
    return row


def _to_idle(row: ScheduleRuntime) -> ScheduleRuntime:
    """Drop a run without forgetting a refused occurrence.

    Args:
        row: Phase being left.

    Returns:
        Idle. ``occurrence_start`` is cleared so enabling the schedule
        again inside the same window is a new start. A refusal recorded
        on ``suppressed_occurrence_start`` stays.
    """
    return replace(
        idle_runtime(),
        suppressed_occurrence_start=row.suppressed_occurrence_start,
        pump_channel=row.pump_channel,
        zone_channels=row.zone_channels,
    )


def _schedule_wants(
    channel: ChannelId,
    schedule: object,
    runtime: Mapping[str, ScheduleRuntime],
) -> bool:
    """Report whether one schedule wants a channel on.

    Args:
        channel: Solenoid or pump.
        schedule: Stored schedule, or any other object.
        runtime: Phase after the tick.

    Returns:
        True when the phase includes the channel. Stopping wants zones
        and does not want the pump. An unbound pump is not wanted.
    """
    schedule_id = getattr(schedule, "id", None)
    if not isinstance(schedule_id, str):
        return False
    row = runtime.get(schedule_id)
    if row is None or row.phase not in _ACTIVE:
        return False
    if channel.kind == "solenoid":
        return channel in row.zone_channels
    return row.phase == "running" and row.pump_started and row.pump_channel == channel


def _confirmed(
    channel: ChannelId,
    reported: Mapping[ChannelId, ChannelReport | str],
    at: datetime,
) -> bool:
    """Report whether a zone has a live in-session ``on``.

    Args:
        channel: Solenoid channel.
        reported: Latest payloads.
        at: Timezone-aware UTC instant.

    Returns:
        True only for ``on`` that is not stale, not unseen, and not the
        first retained delivery of the topic. ``disconnected``,
        ``unavailable``, and ``off`` do not count.
    """
    report = reported.get(channel)
    if isinstance(report, str):
        return report == "on"
    if not isinstance(report, ChannelReport):
        return False
    if report.payload != "on" or report.session_replay or report.stale:
        return False
    if report.received_at is None or is_stale(report.received_at, at):
        return False
    return True


def _payload(report: ChannelReport | str | None) -> str | None:
    """Return the payload text.

    Args:
        report: A channel report, a bare payload, or None.

    Returns:
        The text, or None when unseen.
    """
    if report is None:
        return None
    if isinstance(report, str):
        return report
    return report.payload


def _usable(binding: ObjectBinding | None, kind: str) -> ChannelId | None:
    """Return a channel the schedule may command.

    Args:
        binding: Resolved object, or None when the id is unknown.
        kind: ``solenoid`` or ``pump``.

    Returns:
        The channel, or None when it is missing, unbound, the wrong kind,
        or in kind conflict.
    """
    if binding is None or binding.kind_conflict or binding.channel is None:
        return None
    if binding.channel.kind != kind:
        return None
    return binding.channel


def _containing_start(
    schedule: Schedule,
    at: datetime,
    tz: ZoneInfo,
    latitude: float | None = None,
    longitude: float | None = None,
) -> datetime | None:
    """Find the run that contains ``at``, if any.

    Args:
        schedule: Stored schedule.
        at: Timezone-aware UTC instant.
        tz: Site timezone.
        latitude: Degrees north. Used when ``anchor`` is a sun event.
        longitude: Degrees east.

    Returns:
        The UTC start of the containing run, or None. The previous civil
        date is included so a window can cross midnight. A sun schedule
        also looks at the next date, because the start can fall the
        evening before the event.
    """
    if not schedule.enabled:
        return None
    local_date = at.astimezone(tz).date()
    days = (local_date, local_date - timedelta(days=1))
    if schedule.anchor != "clock":
        days = (local_date - timedelta(days=1), local_date, local_date + timedelta(days=1))
    for day in days:
        if day.weekday() not in schedule.days:
            continue
        start = _occurrence_start(schedule, day, tz, latitude, longitude)
        if start is None:
            continue
        stop = start + timedelta(seconds=schedule.duration_seconds)
        if start <= at < stop:
            return start
    return None


def _occurrence_start(
    schedule: Schedule,
    day: date,
    tz: ZoneInfo,
    latitude: float | None,
    longitude: float | None,
) -> datetime | None:
    """Return the absolute start for one selected event day.

    A clock schedule uses the saved minute. A sunrise or sunset schedule
    adds ``sun_offset_minutes`` to that day's event and drops the seconds
    in the site zone. The weekday of ``day`` is the event's day. The
    instant may fall on the previous or next civil date.

    Args:
        schedule: Stored schedule.
        day: Civil date of the clock minute or the sun event.
        tz: Site timezone.
        latitude: Degrees north. None skips a sun schedule.
        longitude: Degrees east. None skips a sun schedule.

    Returns:
        The UTC start, or None when the wall minute does not exist, the
        site has no coordinates, or the sun does not cross the horizon.
    """
    if schedule.anchor == "clock":
        return _civil_start(day, schedule.start_minute, tz)
    if latitude is None or longitude is None:
        return None
    event = sun_event(schedule.anchor, day, latitude, longitude, tz)
    if event is None:
        return None
    shifted = event + timedelta(minutes=schedule.sun_offset_minutes)
    local = shifted.astimezone(tz).replace(second=0, microsecond=0)
    return local.astimezone(timezone.utc)


def _week_day_starts(
    schedule: Schedule,
    at: datetime,
    tz: ZoneInfo,
    latitude: float | None,
    longitude: float | None,
) -> list[int | None]:
    """Return the local start minute for each weekday of the current week.

    Args:
        schedule: Stored schedule. A disabled schedule still has minutes.
        at: Timezone-aware instant inside the week to show.
        tz: Site timezone. Monday is the first column.
        latitude: Degrees north.
        longitude: Degrees east.

    Returns:
        Seven minutes, Monday first. Null when that column has no start.
        The minute is the local time of the resolved instant, so a start
        the evening before the event sits on the previous weekday.
    """
    local = at.astimezone(tz).date()
    monday = local - timedelta(days=local.weekday())
    starts: list[int | None] = [None, None, None, None, None, None, None]
    for offset in range(7):
        day = monday + timedelta(days=offset)
        if day.weekday() not in schedule.days:
            continue
        instant = _occurrence_start(schedule, day, tz, latitude, longitude)
        if instant is None:
            continue
        shown = instant.astimezone(tz)
        column = shown.weekday()
        if starts[column] is None:
            starts[column] = shown.hour * 60 + shown.minute
    return starts


def _civil_start(day: date, start_minute: int, tz: ZoneInfo) -> datetime | None:
    """Convert one local start into UTC, or None when it does not exist.

    Args:
        day: Civil date. A ``datetime`` is accepted.
        start_minute: Minute of that local day.
        tz: Site timezone.

    Returns:
        The first absolute instant of that wall time, or None when the
        wall time falls in a DST gap. The fold-1 occurrence is not a start.
    """
    hour, minute = divmod(start_minute, 60)
    wall = datetime(day.year, day.month, day.day, hour, minute)
    attached = wall.replace(tzinfo=tz, fold=0)
    utc = attached.astimezone(timezone.utc)
    back = utc.astimezone(tz)
    matched = (back.year, back.month, back.day, back.hour, back.minute, back.fold)
    if matched != (day.year, day.month, day.day, hour, minute, 0):
        return None
    return utc


def _days(value: object) -> frozenset[int]:
    """Validate the weekday array.

    Args:
        value: JSON ``days``. Monday is 0.

    Returns:
        The weekdays.

    Raises:
        ValueError: The list is empty, contains a boolean, or leaves 0..6.
    """
    if not isinstance(value, list) or not value:
        raise ValueError("days")
    days: list[int] = []
    for item in value:
        number = _whole(item, "days", 0, 6)
        if number in days:
            raise ValueError("days")
        days.append(number)
    return frozenset(days)


def _ids(value: object, name: str) -> tuple[str, ...]:
    """Validate a list of object ids.

    Args:
        value: JSON array.
        name: Field name used in the error.

    Returns:
        The ids. At least one.

    Raises:
        ValueError: The list is empty or an entry is not a string.
    """
    if not isinstance(value, list) or not value:
        raise ValueError(name)
    ids: list[str] = []
    for item in value:
        if not isinstance(item, str) or item == "" or item in ids:
            raise ValueError(name)
        ids.append(item)
    return tuple(ids)


def _whole(value: object, name: str, low: int, high: int) -> int:
    """Validate an integer in range.

    Args:
        value: JSON number. Booleans are rejected.
        name: Field name used in the error.
        low: Inclusive minimum.
        high: Inclusive maximum.

    Returns:
        The integer.

    Raises:
        ValueError: The value is a boolean, not an int, or out of range.
    """
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(name)
    if value < low or value > high:
        raise ValueError(name)
    return value


def _coordinate(value: object, name: str, low: float, high: float) -> float | None:
    """Validate one coordinate.

    Args:
        value: JSON number or null. Booleans are rejected.
        name: Field name used in the error.
        low: Inclusive minimum.
        high: Inclusive maximum.

    Returns:
        The coordinate, or None.

    Raises:
        ValueError: The value is not null and not inside the range.
    """
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(name)
    number = float(value)
    if number < low or number > high:
        raise ValueError(name)
    return number
