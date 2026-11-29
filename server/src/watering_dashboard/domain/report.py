"""Daily tank change and the runs that can be seen in stored samples.

Litres are already computed. This module does not read the clock, the
database, or MQTT. A missing sample is not a change. A reading with no
litres breaks the chain, so a later number does not invent a gain or a
loss across the gap.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from watering_dashboard.domain.history import SamplePoint, on_seconds
from watering_dashboard.domain.schedule import Schedule, occurrence_starts


@dataclass(frozen=True)
class LevelReading:
    """One tank level at an instant.

    Args:
        at: Timezone-aware instant.
        litres: Volume, or None when that sample had no level.
    """

    at: datetime
    litres: float | None


@dataclass(frozen=True)
class DayWater:
    """Gain, use, and the level at the end of one civil day.

    Args:
        day: Site-local date.
        gained_l: Rises between numeric readings inside the day.
        used_l: Falls between numeric readings inside the day.
        end_l: Last numeric level at the end of the day. None when the
            level is not known yet, or the latest reading had no level.
    """

    day: date
    gained_l: float
    used_l: float
    end_l: float | None


@dataclass(frozen=True)
class PumpHistory:
    """Stored pump payloads and the tanks that pump draws from.

    Args:
        pump_id: Yard pump id.
        points: Samples in time order. Callers include the run that can
            extend past the report window.
        earlier: Last sample strictly before the report window.
        source_tank_ids: Tanks this pump draws from, in stored order.
            Empty means every tank passed into the report.
    """

    pump_id: str
    points: tuple[SamplePoint, ...]
    earlier: SamplePoint | None
    source_tank_ids: tuple[str, ...]


@dataclass(frozen=True)
class ReportRun:
    """One occurrence that ran.

    Args:
        schedule_id: Schedule that owned the occurrence.
        start: UTC start.
        water_l: Litres the measured tanks lost during the occurrence.
        cycles: Off-to-on transitions, plus one when the pump was already on.
        on_seconds: Whole seconds the pump reported ``on``.
        outcome: ``ran`` or ``skipped``. A skipped occurrence stored no water.
    """

    schedule_id: str
    start: datetime
    water_l: float
    cycles: int
    on_seconds: int
    outcome: str = "ran"


@dataclass(frozen=True)
class ManualUse:
    """Pump-on time that no schedule occurrence covered.

    Args:
        runs: Contiguous on intervals left after schedule windows.
        water_l: Litres the measured tanks lost during those intervals.
        cycles: One per interval.
        on_seconds: Whole seconds in those intervals.
    """

    runs: int
    water_l: float
    cycles: int
    on_seconds: int


def measured_tank_ids(source_tank_ids: Sequence[str], tank_ids: Sequence[str]) -> tuple[str, ...]:
    """Choose the tanks whose falls count for one pump.

    Args:
        source_tank_ids: Tanks the pump draws from. Empty means every tank.
        tank_ids: Tanks in the report, in yard order.

    Returns:
        Ids in source order, dropping any id that is not a tank. An empty
        source list returns every tank. A source list that names none of
        them returns no tanks.
    """
    if len(source_tank_ids) == 0:
        return tuple(tank_ids)
    known = set(tank_ids)
    return tuple(tank_id for tank_id in source_tank_ids if tank_id in known)


def water_days(
    readings: Sequence[LevelReading],
    start: datetime,
    end: datetime,
    tz: ZoneInfo,
) -> list[DayWater]:
    """Split one tank into site-local days.

    Args:
        readings: Levels before and inside the window. Order does not matter.
        start: Inclusive UTC instant.
        end: Exclusive UTC instant.
        tz: Site timezone. Day boundaries are local midnights.

    Returns:
        One row for each local date the window touches. A day with no
        sample keeps the previous numeric level. A reading with no litres
        clears that level until the next number, and the jump is not counted.

    Raises:
        ValueError: An instant is naive, or ``end`` is not after ``start``.
    """
    _require_window(start, end)
    ordered = sorted(readings, key=lambda item: item.at)
    first = start.astimezone(tz).date()
    last = (end.astimezone(tz) - timedelta(microseconds=1)).date()
    rows: list[DayWater] = []
    day = first
    while day <= last:
        day_start = _midnight(day, tz)
        day_end = _midnight(day + timedelta(days=1), tz)
        gained, used, held = _level_change(ordered, max(start, day_start), min(end, day_end))
        rows.append(DayWater(day, gained, used, held))
        day += timedelta(days=1)
    return rows


def build_report(
    tank_readings: Sequence[tuple[str, Sequence[LevelReading]]],
    pumps: Sequence[PumpHistory],
    schedules: Sequence[Schedule],
    start: datetime,
    end: datetime,
    tz: ZoneInfo,
    stored_runs: Sequence[ReportRun] | None = None,
    occupied: Sequence[tuple[str, datetime, datetime]] | None = None,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> tuple[list[tuple[str, list[DayWater]]], list[ReportRun], ManualUse]:
    """Build day rows, finished runs, and manual pump use.

    A finished run is an occurrence whose start is inside the window and
    whose pump was on for at least one second, or whose measured tanks
    fell. Overlapping schedules each count the same fall. A pump that is
    not in ``pumps`` measures no tanks.

    When ``stored_runs`` is passed, those rows are the run list and
    ``occupied`` is the pump time already claimed by a ran occurrence.
    The inferred list is used only when ``stored_runs`` is omitted.

    Manual use is pump-on time inside the window that does not overlap an
    occurrence of a schedule using that pump, including an occurrence that
    started before the window. Disabled schedules do not cover that time.

    Args:
        tank_readings: Tank id and its levels, in yard order.
        pumps: One history per yard pump.
        schedules: Stored schedules. Used to infer runs when no ledger
            is passed.
        start: Inclusive UTC instant.
        end: Exclusive UTC instant. Readings after ``end`` still count
            inside an occurrence that began before ``end``.
        tz: Site timezone.
        stored_runs: Ledger rows. None infers runs from the schedules.
        occupied: Pump id and the half-open window a ran occurrence
            claimed. Ignored when ``stored_runs`` is omitted.
        latitude: Degrees north. A sun schedule needs both coordinates
            before an inferred run can be placed.
        longitude: Degrees east.

    Returns:
        Day rows per tank, runs newest first, and the manual totals.

    Raises:
        ValueError: An instant is naive, or ``end`` is not after ``start``.
    """
    _require_window(start, end)
    tank_ids = tuple(tank_id for tank_id, _readings in tank_readings)
    ordered = {
        tank_id: tuple(sorted(readings, key=lambda item: item.at))
        for tank_id, readings in tank_readings
    }
    days = [(tank_id, water_days(ordered[tank_id], start, end, tz)) for tank_id in tank_ids]
    if stored_runs is None:
        runs = _inferred_runs(
            pumps, schedules, ordered, tank_ids, start, end, tz, latitude=latitude, longitude=longitude
        )
        manual = _manual_use(
            pumps, schedules, ordered, tank_ids, start, end, tz, latitude=latitude, longitude=longitude
        )
        return days, runs, manual
    runs = [run for run in stored_runs if start <= run.start < end]
    runs.sort(key=lambda run: (-run.start.timestamp(), run.schedule_id))
    manual = _manual_from_windows(pumps, occupied or (), ordered, tank_ids, start, end)
    return days, runs, manual


def measured_run(
    points: Sequence[SamplePoint],
    earlier: SamplePoint | None,
    readings: dict[str, Sequence[LevelReading]],
    tank_ids: Sequence[str],
    start: datetime,
    end: datetime,
) -> tuple[float, int, int]:
    """Measure water, cycles, and pump-on seconds for one window.

    Args:
        points: Pump samples. Instants outside the window are ignored.
        earlier: Last pump sample before ``start``.
        readings: Sorted tank levels by tank id.
        tank_ids: Tanks whose falls count.
        start: Inclusive instant.
        end: Exclusive instant.

    Returns:
        Litres lost, cycles, and whole seconds on. An empty window is
        zeros.
    """
    if end <= start:
        return (0.0, 0, 0)
    return (
        _dropped(readings, tank_ids, start, end),
        _on_cycles(points, earlier, start, end),
        on_seconds(points, earlier, start, end),
    )


def _inferred_runs(
    pumps: Sequence[PumpHistory],
    schedules: Sequence[Schedule],
    ordered: dict[str, Sequence[LevelReading]],
    tank_ids: Sequence[str],
    start: datetime,
    end: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> list[ReportRun]:
    """Infer runs from the current schedule definitions and the samples.

    Args:
        pumps: One history per yard pump.
        schedules: Definitions whose occurrences are candidates.
        ordered: Sorted tank readings.
        tank_ids: Tanks in the report.
        start: Inclusive instant.
        end: Exclusive instant.
        tz: Site timezone.
        latitude: Degrees north. A sun schedule needs both coordinates.
        longitude: Degrees east.

    Returns:
        Runs newest first. An occurrence with no pump-on time and no
        tank fall is left out.
    """
    pumps_by_id = {pump.pump_id: pump for pump in pumps}
    runs: list[ReportRun] = []
    for schedule in schedules:
        pump = pumps_by_id.get(schedule.pump_id)
        points = () if pump is None else pump.points
        earlier = None if pump is None else pump.earlier
        sources = () if pump is None else measured_tank_ids(pump.source_tank_ids, tank_ids)
        for occur in occurrence_starts(schedule, start, end, tz, latitude=latitude, longitude=longitude):
            stop = occur + timedelta(seconds=schedule.duration_seconds)
            seconds = on_seconds(points, earlier, occur, stop)
            water = _dropped(ordered, sources, occur, stop)
            if seconds < 1 and water <= 0:
                continue
            runs.append(
                ReportRun(
                    schedule.id,
                    occur,
                    water,
                    _on_cycles(points, earlier, occur, stop),
                    seconds,
                )
            )
    runs.sort(key=lambda run: (-run.start.timestamp(), run.schedule_id))
    return runs


def _require_window(start: datetime, end: datetime) -> None:
    """Reject a window the report cannot walk.

    Args:
        start: Inclusive instant.
        end: Exclusive instant.

    Raises:
        ValueError: An instant is naive, or ``end`` is not after ``start``.
    """
    if start.tzinfo is None or end.tzinfo is None:
        raise ValueError("instant")
    if end <= start:
        raise ValueError("range")


def _midnight(day: date, tz: ZoneInfo) -> datetime:
    """Return the UTC instant of a local midnight.

    Args:
        day: Civil date.
        tz: Site timezone.

    Returns:
        That date's local midnight in UTC.
    """
    wall = datetime(day.year, day.month, day.day, tzinfo=tz)
    return wall.astimezone(timezone.utc)


def _level_change(
    ordered: Sequence[LevelReading],
    start: datetime,
    end: datetime,
) -> tuple[float, float, float | None]:
    """Sum rises and falls, and keep the level known at ``end``.

    Args:
        ordered: Readings sorted by time.
        start: Inclusive instant.
        end: Exclusive instant.

    Returns:
        Gained litres, used litres, and the level at ``end``. None when
        no numeric reading has been seen, or the latest reading in force
        had no litres. A missing sample leaves the previous level in place.
    """
    held: float | None = None
    chain: float | None = None
    for reading in ordered:
        if reading.at >= start:
            break
        if reading.litres is None:
            chain = None
            held = None
        else:
            chain = reading.litres
            held = reading.litres
    gained = 0.0
    used = 0.0
    for reading in ordered:
        if reading.at < start:
            continue
        if reading.at >= end:
            break
        chain, held, rise, fall = _apply_counted(reading.litres, chain, held)
        gained += rise
        used += fall
    return gained, used, held


def _apply_counted(
    litres: float | None,
    chain: float | None,
    held: float | None,
) -> tuple[float | None, float | None, float, float]:
    """Apply one in-window reading and return any rise or fall.

    Args:
        litres: The new reading. None clears the chain and the carried level.
        chain: Previous numeric level, or None when the chain is broken.
        held: Level carried into a later empty day.

    Returns:
        New chain, new carried level, litres gained, and litres used.
    """
    if litres is None:
        return None, None, 0.0, 0.0
    gained = 0.0
    used = 0.0
    if chain is not None:
        delta = litres - chain
        if delta > 0:
            gained = delta
        elif delta < 0:
            used = -delta
    return litres, litres, gained, used


def _dropped(
    ordered: dict[str, Sequence[LevelReading]],
    tank_ids: Sequence[str],
    start: datetime,
    end: datetime,
) -> float:
    """Sum falls on the named tanks.

    Args:
        ordered: Sorted readings by tank id.
        tank_ids: Tanks to include.
        start: Inclusive instant.
        end: Exclusive instant.

    Returns:
        Litres lost. Rises are not subtracted.
    """
    total = 0.0
    for tank_id in tank_ids:
        _gained, used, _held = _level_change(ordered.get(tank_id, ()), start, end)
        total += used
    return total


def _on_cycles(
    points: Sequence[SamplePoint],
    earlier: SamplePoint | None,
    start: datetime,
    end: datetime,
) -> int:
    """Count times the pump came on inside a window.

    Args:
        points: Samples. Instants outside the window are ignored.
        earlier: Last sample before the report, used only as the state at
            ``start`` when no earlier point is inside the window.
        start: Inclusive instant.
        end: Exclusive instant.

    Returns:
        Off-to-on transitions inside the window, plus one when the payload
        is already ``on`` at ``start``.
    """
    state = None if earlier is None else earlier.payload
    cycles = 1 if state == "on" else 0
    for point in points:
        if point.received_at < start or point.received_at >= end:
            continue
        if point.payload == "on" and state != "on":
            cycles += 1
        state = point.payload
    return cycles


def _on_intervals(
    points: Sequence[SamplePoint],
    earlier: SamplePoint | None,
    start: datetime,
    end: datetime,
) -> list[tuple[datetime, datetime]]:
    """Return half-open intervals where the pump payload is ``on``.

    Args:
        points: Samples.
        earlier: Last sample before ``start``.
        start: Inclusive instant.
        end: Exclusive instant.

    Returns:
        Intervals clipped to the window.
    """
    state = None if earlier is None else earlier.payload
    cursor = start
    spans: list[tuple[datetime, datetime]] = []
    for point in points:
        if point.received_at < start or point.received_at >= end:
            continue
        if state == "on" and point.received_at > cursor:
            spans.append((cursor, point.received_at))
        state = point.payload
        cursor = point.received_at
    if state == "on" and cursor < end:
        spans.append((cursor, end))
    return spans


def _uncovered(
    spans: Sequence[tuple[datetime, datetime]],
    occupied: Sequence[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    """Remove schedule windows from pump-on intervals.

    Args:
        spans: Pump-on intervals.
        occupied: Occurrence windows, clipped to the report.

    Returns:
        The pieces that do not overlap an occurrence. A window in the
        middle of an on interval splits it. Touching pieces are joined.
    """
    pieces = list(spans)
    for occ_start, occ_end in occupied:
        nxt: list[tuple[datetime, datetime]] = []
        for span_start, span_end in pieces:
            if occ_end <= span_start or occ_start >= span_end:
                nxt.append((span_start, span_end))
                continue
            if span_start < occ_start:
                nxt.append((span_start, occ_start))
            if occ_end < span_end:
                nxt.append((occ_end, span_end))
        pieces = nxt
    if not pieces:
        return []
    pieces.sort()
    merged = [pieces[0]]
    for span_start, span_end in pieces[1:]:
        last_start, last_end = merged[-1]
        if span_start <= last_end:
            merged[-1] = (last_start, max(last_end, span_end))
        else:
            merged.append((span_start, span_end))
    return merged


def _occupied(
    schedule: Schedule,
    start: datetime,
    end: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> list[tuple[datetime, datetime]]:
    """Return occurrence windows that overlap the report, clipped to it.

    Args:
        schedule: Stored schedule.
        start: Inclusive report instant.
        end: Exclusive report instant.
        tz: Site timezone.
        latitude: Degrees north. A sun schedule needs both coordinates.
        longitude: Degrees east.

    Returns:
        Half-open pieces inside the report. A disabled schedule covers nothing.
    """
    if not schedule.enabled:
        return []
    lookback = start - timedelta(seconds=schedule.duration_seconds)
    windows: list[tuple[datetime, datetime]] = []
    for occur in occurrence_starts(
        schedule, lookback, end, tz, latitude=latitude, longitude=longitude
    ):
        stop = occur + timedelta(seconds=schedule.duration_seconds)
        if stop <= start or occur >= end:
            continue
        windows.append((max(occur, start), min(stop, end)))
    return windows


def _manual_use(
    pumps: Sequence[PumpHistory],
    schedules: Sequence[Schedule],
    ordered: dict[str, Sequence[LevelReading]],
    tank_ids: Sequence[str],
    start: datetime,
    end: datetime,
    tz: ZoneInfo,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
) -> ManualUse:
    """Sum pump-on time that no schedule on that pump covered.

    Args:
        pumps: Yard pumps.
        schedules: Stored schedules.
        ordered: Sorted tank readings.
        tank_ids: Tanks in the report.
        start: Inclusive instant.
        end: Exclusive instant.
        tz: Site timezone.
        latitude: Degrees north. A sun schedule needs both coordinates.
        longitude: Degrees east.

    Returns:
        The manual totals. Two pumps that share a tank can each count
        the same fall when both are on outside a schedule.
    """
    runs = 0
    water = 0.0
    seconds = 0.0
    for pump in pumps:
        covered: list[tuple[datetime, datetime]] = []
        for schedule in schedules:
            if schedule.pump_id != pump.pump_id:
                continue
            covered.extend(
                _occupied(schedule, start, end, tz, latitude=latitude, longitude=longitude)
            )
        pieces = _uncovered(_on_intervals(pump.points, pump.earlier, start, end), covered)
        sources = measured_tank_ids(pump.source_tank_ids, tank_ids)
        for piece_start, piece_end in pieces:
            runs += 1
            seconds += (piece_end - piece_start).total_seconds()
            water += _dropped(ordered, sources, piece_start, piece_end)
    return ManualUse(runs, water, runs, int(seconds))


def _manual_from_windows(
    pumps: Sequence[PumpHistory],
    occupied: Sequence[tuple[str, datetime, datetime]],
    ordered: dict[str, Sequence[LevelReading]],
    tank_ids: Sequence[str],
    start: datetime,
    end: datetime,
) -> ManualUse:
    """Sum pump-on time outside the windows a stored run already claimed.

    Args:
        pumps: Yard pumps.
        occupied: Pump id and the half-open window of a ran occurrence.
            A skipped occurrence is not in this list.
        ordered: Sorted tank readings.
        tank_ids: Tanks in the report.
        start: Inclusive instant.
        end: Exclusive instant.

    Returns:
        The manual totals.
    """
    runs = 0
    water = 0.0
    seconds = 0.0
    for pump in pumps:
        covered: list[tuple[datetime, datetime]] = []
        for pump_id, win_start, win_end in occupied:
            if pump_id != pump.pump_id or win_end <= start or win_start >= end:
                continue
            covered.append((max(win_start, start), min(win_end, end)))
        pieces = _uncovered(_on_intervals(pump.points, pump.earlier, start, end), covered)
        sources = measured_tank_ids(pump.source_tank_ids, tank_ids)
        for piece_start, piece_end in pieces:
            runs += 1
            seconds += (piece_end - piece_start).total_seconds()
            water += _dropped(ordered, sources, piece_start, piece_end)
    return ManualUse(runs, water, runs, int(seconds))
