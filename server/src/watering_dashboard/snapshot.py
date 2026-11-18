"""Live JSON, including desired bits, tank levels, and cutoff alarms."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.calibration import tank_level
from watering_dashboard.domain.codec import parse_sensor_payload
from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.live import LiveState
from watering_dashboard.domain.repeater import (
    Discovery,
    cutoff_unprotected,
    solenoid_masks_due,
)
from watering_dashboard.domain.sun import solar_position
from watering_dashboard.domain.yard import YardLayout


def compose_snapshot(
    live: LiveState,
    desired: DesiredState,
    discovery: Discovery,
    now: datetime,
    mqtt_connected: bool,
    layout: YardLayout | None = None,
    bindings: Sequence[Binding] = (),
    active_schedule_ids: Sequence[str] = (),
    latitude: float | None = None,
    longitude: float | None = None,
    weather: dict | None = None,
    weather_fetched_at: str | None = None,
    weather_failed_at: str | None = None,
    weather_failure: str | None = None,
) -> dict:
    """Build the document ``GET /api/live`` and the WebSocket send.

    Args:
        live: Reported slots and channels.
        desired: Desired bits, including schedule-on rows.
        discovery: Poll cycles. An online solenoid that would not be
            published is ``cutoff_unprotected``.
        now: Instant used for the stale predicate and the sun. It does
            not confirm a solenoid count.
        mqtt_connected: Whether the MQTT session is up.
        layout: Stored yard. None before the database is open.
        bindings: Binding rows used to attach a tank to a sensor.
        active_schedule_ids: Schedules whose phase is starting, running,
            or stopping.
        latitude: Site latitude. None leaves ``sun`` null.
        longitude: Site longitude. None leaves ``sun`` null.
        weather: Current hour for the yard. None leaves the yard clear.
        weather_fetched_at: When the forecast was accepted. None when
            no reading is stored.
        weather_failed_at: When the last attempt failed. None when the
            last attempt was accepted, or none has been made.
        weather_failure: Short reason for that attempt. None when
            ``weather_failed_at`` is None.

    Returns:
        The live document. ``levels`` is one row per tank. ``sun`` is
        elevation and azimuth in degrees, or null when a coordinate is
        missing. ``weather`` is the current grade, or null.
    """
    document = live.snapshot(now, mqtt_connected)
    document["desired"] = desired.snapshot_rows()
    document["active_schedule_ids"] = list(active_schedule_ids)
    conflicts = set()
    masks = solenoid_masks_due(discovery, desired.solenoid_bits(), conflicts, now)
    document["cutoff_unprotected"] = cutoff_unprotected(discovery, masks)
    document["levels"] = [] if layout is None else tank_levels(layout, bindings, document["reported"])
    position = solar_position(now, latitude, longitude)
    document["sun"] = (
        None
        if position is None
        else {"elevation": position.elevation, "azimuth": position.azimuth}
    )
    document["weather"] = weather
    document["weather_fetched_at"] = weather_fetched_at
    document["weather_failed_at"] = weather_failed_at
    document["weather_failure"] = weather_failure
    return document


def tank_levels(
    layout: YardLayout,
    bindings: Sequence[Binding],
    reported: Sequence[dict],
) -> list[dict]:
    """Compute a fill for every tank in the layout.

    Args:
        layout: Stored yard.
        bindings: Binding rows. A tank without a sensor row is uncalibrated
            in the sense that no raw value is available.
        reported: Live channel rows.

    Returns:
        One object per tank, in layout order, with ``litres``,
        ``fill_fraction``, and ``raw``. The UI does not recompute the span.
    """
    by_object = {item.object_id: item for item in bindings}
    sensors = {
        (row["prefix"], row["slot"], row["channel"]): row["payload"]
        for row in reported
        if row["kind"] == "sensor"
    }
    levels: list[dict] = []
    for obj in layout.objects:
        if obj.type != "tank":
            continue
        binding = by_object.get(obj.id)
        raw = None
        status = "connected"
        if (
            binding is not None
            and binding.kind == "sensor"
            and binding.slot is not None
        ):
            payload = sensors.get((binding.prefix, binding.slot, binding.channel))
            if payload is None:
                raw = None
            else:
                sample = parse_sensor_payload(payload)
                if sample is None:
                    raw = None
                else:
                    status = sample.status
                    raw = sample.value
        level = tank_level(
            raw,
            status,
            obj.capacity_litres,
            obj.raw_empty,
            obj.raw_full,
            obj.zero_litres,
        )
        levels.append(
            {
                "object_id": obj.id,
                "litres": level.litres,
                "fill_fraction": level.fill_fraction,
                "raw": level.raw,
            }
        )
    return levels
