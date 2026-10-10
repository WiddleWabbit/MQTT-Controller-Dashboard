"""Which reports become rows, and how a long read is shortened.

The chart plots the arrays this module already reduced. A range of 24
hours or less is returned as stored.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

RETENTION = timedelta(days=730, hours=12)
UNCHANGED_INTERVAL = timedelta(minutes=5)
RAW_RANGE = timedelta(hours=24)
DELETE_BATCH = 5000


@dataclass(frozen=True)
class SamplePoint:
    """One stored report.

    Args:
        received_at: When this process handled the message.
        payload: Canonical MQTT text. Litres are not stored.
    """

    received_at: datetime
    payload: str


def should_store_sample(
    previous_payload: str | None,
    previous_at: datetime | None,
    payload: str,
    received_at: datetime,
) -> bool:
    """Decide whether an inbound payload becomes a history row.

    Args:
        previous_payload: Last stored text for this series, if any.
        previous_at: When that row was stored.
        payload: New MQTT text.
        received_at: When this process handled the message.

    Returns:
        True when the text changed, or when the same text has not been
        stored for 5 minutes. False when no time has been reached and
        the text is unchanged. Does not invent rows for silent gaps.
    """
    if previous_payload is None or previous_at is None:
        return True
    if payload != previous_payload:
        return True
    return received_at - previous_at >= UNCHANGED_INTERVAL


def bucket_samples(
    points: Sequence[SamplePoint],
    range_start: datetime,
    range_end: datetime,
    max_points: int = 500,
) -> list[SamplePoint]:
    """Down-sample one series for a read longer than 24 hours.

    The API does not call this for a range of 24 hours or less. Those
    reads return the stored points unchanged.

    Args:
        points: Stored samples in time order.
        range_start: Inclusive start of the requested range.
        range_end: Exclusive end of the requested range.
        max_points: Cap. Defaults to 500.

    Returns:
        At most ``max_points`` points. The range is split into
        ``min(max_points, len(points))`` equal buckets. Each non-empty
        bucket contributes its last payload. Payload changes are inserted
        as well only when every change still fits under ``max_points``.
        If they would not, the result is the bucket ends only.

    Raises:
        ValueError: ``max_points`` is below 1, or ``range_end`` is not
            after ``range_start``.
    """
    if max_points < 1:
        raise ValueError("max_points")
    if range_end <= range_start:
        raise ValueError("range")
    inside = [
        point
        for point in points
        if range_start <= point.received_at < range_end
    ]
    if not inside:
        return []
    bucket_count = min(max_points, len(inside))
    width = (range_end - range_start).total_seconds() / bucket_count
    grouped: list[list[SamplePoint]] = [[] for _ in range(bucket_count)]
    for point in inside:
        offset = (point.received_at - range_start).total_seconds()
        index = int(offset / width)
        if index >= bucket_count:
            index = bucket_count - 1
        if index < 0:
            index = 0
        grouped[index].append(point)
    ends = [group[-1] for group in grouped if group]
    changes: list[SamplePoint] = []
    previous = inside[0].payload
    for point in inside[1:]:
        if point.payload != previous:
            changes.append(point)
        previous = point.payload
    chosen: dict[int, SamplePoint] = {id(point): point for point in ends}
    for point in changes:
        chosen[id(point)] = point
    if len(chosen) <= max_points:
        return sorted(chosen.values(), key=lambda point: point.received_at)
    return ends


def points_for_read(
    points: Sequence[SamplePoint],
    range_start: datetime,
    range_end: datetime,
    max_points: int = 500,
) -> list[SamplePoint]:
    """Choose the points a history read returns.

    Args:
        points: Stored samples already limited to the range, in time order.
        range_start: Inclusive start.
        range_end: Exclusive end.
        max_points: Cap used only when the range is longer than 24 hours.

    Returns:
        The stored points when the range is 24 hours or less. Otherwise
        the bucketed points.
    """
    if range_end - range_start <= RAW_RANGE:
        return list(points)
    return bucket_samples(points, range_start, range_end, max_points)


def on_seconds(
    points: Sequence[SamplePoint],
    earlier: SamplePoint | None,
    range_start: datetime,
    range_end: datetime,
) -> int:
    """Count whole seconds a zone or pump reported ``on``.

    Args:
        points: Samples inside the range, in time order. These are the
            stored rows, not the shortened chart points.
        earlier: The last sample before the range, if any.
        range_start: Inclusive start.
        range_end: Exclusive end.

    Returns:
        Whole seconds. Time before the first in-range sample counts only
        when ``earlier`` is ``on``.
    """
    state = None if earlier is None else earlier.payload
    cursor = range_start
    total = 0.0
    for point in points:
        if point.received_at < range_start or point.received_at >= range_end:
            continue
        if state == "on":
            total += (point.received_at - cursor).total_seconds()
        state = point.payload
        cursor = point.received_at
    if state == "on" and cursor < range_end:
        total += (range_end - cursor).total_seconds()
    return int(total)
