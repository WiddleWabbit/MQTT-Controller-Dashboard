"""Apply a zone, pump, or sensor command and build publishes.

The caller persists a solenoid, pump, or sensor override before handing
the outbounds to MQTT. A sensor read or reset does not change the override.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from watering_dashboard.domain.codec import solenoid_command_topic
from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.repeater import (
    Discovery,
    Outbound,
    pump_heartbeats_due,
    reset_sequence,
    sensor_command,
    sensor_read,
    solenoid_masks_due,
    solenoid_reset,
)


@dataclass(frozen=True)
class CommandOutcome:
    """HTTP result of one command.

    Args:
        status: 204 when a publish was produced, 202 when the bit was
            stored but the mask is not legal, or an error status.
        body: JSON body. None for 204.
        outbounds: Publishes to hand over after the database commit.
            Empty unless status is 204.
    """

    status: int
    body: dict | None
    outbounds: tuple[Outbound, ...]


def command_zone(
    desired: DesiredState,
    discovery: Discovery,
    prefix: str,
    slot: int,
    channel: int,
    state: str,
    now: datetime,
    kind_conflicts: set[tuple[str, int, int]] | None = None,
) -> CommandOutcome:
    """Hold one solenoid and publish that slot's mask when it is legal.

    Args:
        desired: Desired bits. Updated before the return.
        discovery: Poll memory. Not modified.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Solenoid index.
        state: ``on``, ``off``, or ``reset``. ``schedule`` is handled
            by the route before this function.
        now: Command time.
        kind_conflicts: Channels forced off inside the mask.

    Returns:
        204 and the one solenoid publish, 202 when an on or off was
        stored but the mask is not legal, 409 ``solenoid_fault`` for On
        while faulted, 409 ``not_fault`` for Reset otherwise, or 400 for
        a state this function does not accept. Reset publishes
        ``N M reset`` and does not change the wanted bit. No pump topic
        is included.
    """
    if state not in ("on", "off", "reset"):
        return CommandOutcome(400, {"error": "bad_state"}, ())
    reported = discovery.solenoid_payload(prefix, slot, channel)
    if state == "on" and reported == "fault":
        return CommandOutcome(409, {"error": "solenoid_fault"}, ())
    if state == "reset":
        if reported != "fault":
            return CommandOutcome(409, {"error": "not_fault"}, ())
        return CommandOutcome(204, None, (solenoid_reset(prefix, slot, channel),))
    desired.set_solenoid_hold(prefix, slot, channel, state == "on", now)
    conflicts = set() if kind_conflicts is None else kind_conflicts
    masks = solenoid_masks_due(discovery, desired.solenoid_bits(), conflicts, now)
    mine = tuple(
        item
        for item in masks
        if item.topic == solenoid_command_topic(prefix) and item.payload.startswith(f"{slot} ")
    )
    if not mine:
        return CommandOutcome(202, {"pending_hardware": True}, ())
    return CommandOutcome(204, None, mine)


def command_pump(
    desired: DesiredState,
    discovery: Discovery,
    prefix: str,
    slot: int,
    state: str,
    now: datetime,
    kind_conflicts: set[tuple[str, int]] | None = None,
) -> CommandOutcome:
    """Hold, reject, or reset one pump.

    Args:
        desired: Desired bits. A rejected command does not change them.
        discovery: Slot line and latest pump payload.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        state: ``on``, ``off``, or ``reset``.
        now: Command time.
        kind_conflicts: Pump slots whose binding no longer matches the
            module. Their on/off heartbeat is ``off``.

    Returns:
        409 ``pump_fault`` for On while faulted, 409 ``not_fault`` for
        Reset otherwise, 202 when the slot is not an online pump, or 204
        and the publishes. Reset is ``off`` then one ``reset``.
    """
    if state not in ("on", "off", "reset"):
        return CommandOutcome(400, {"error": "bad_state"}, ())
    reported = discovery.pump_payload(prefix, slot)
    if state == "on" and reported == "fault":
        return CommandOutcome(409, {"error": "pump_fault"}, ())
    if state == "reset":
        if reported != "fault":
            return CommandOutcome(409, {"error": "not_fault"}, ())
        desired.apply_reset(prefix, slot, now)
        return CommandOutcome(204, None, tuple(reset_sequence(prefix, slot)))
    desired.set_pump_hold(prefix, slot, state == "on", now)
    if (prefix, slot) not in set(discovery.online_pumps()):
        return CommandOutcome(202, {"pending_hardware": True}, ())
    beats = pump_heartbeats_due(
        discovery,
        desired.pump_bits(),
        desired.suppress_auto_on(),
        kind_conflicts,
    )
    mine = tuple(
        item
        for item in beats
        if item.topic == f"{prefix}/pump" and item.payload.startswith(f"{slot} ")
    )
    return CommandOutcome(204, None, mine)


def command_sensor(
    desired: DesiredState,
    discovery: Discovery,
    prefix: str,
    slot: int,
    channel: int,
    state: str,
    now: datetime,
) -> CommandOutcome:
    """Turn a sensor input on or off, or reset a fault.

    Args:
        desired: Sensor overrides. A row means held off. On removes it.
            Reset does not change it. On during a fault changes nothing.
        discovery: Online sensor slots, the input count, and status words.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Sensor index, 1..16.
        state: ``on``, ``off``, or ``reset``.
        now: Command time.

    Returns:
        400 ``bad_state`` or ``bad_channel`` when the input is above a
        known count. 409 ``sensor_fault`` for On while faulted. 409
        ``not_fault`` for Reset otherwise. 202 when the slot is not an
        online sensor, after an on or off has been stored. 204 and one
        ``N M on|off|reset`` publish otherwise. Off during a fault still
        stores the override and publishes ``off``. Reset publishes
        ``reset`` alone.
    """
    if state not in ("on", "off", "reset"):
        return CommandOutcome(400, {"error": "bad_state"}, ())
    count = discovery.sensor_count(prefix, slot)
    if count is not None and channel > count:
        return CommandOutcome(400, {"error": "bad_channel"}, ())
    reported = discovery.sensor_status(prefix, slot, channel)
    online = (prefix, slot) in set(discovery.online_sensors())
    if state == "reset":
        if reported != "fault":
            return CommandOutcome(409, {"error": "not_fault"}, ())
        if not online:
            return CommandOutcome(202, {"pending_hardware": True}, ())
        return CommandOutcome(204, None, (sensor_command(prefix, slot, channel, "reset"),))
    if state == "on" and reported == "fault":
        return CommandOutcome(409, {"error": "sensor_fault"}, ())
    if state == "off":
        desired.override_sensor_off(prefix, slot, channel, now)
        verb = "off"
    else:
        desired.clear_sensor_override(prefix, slot, channel)
        verb = "on"
    if not online:
        return CommandOutcome(202, {"pending_hardware": True}, ())
    return CommandOutcome(204, None, (sensor_command(prefix, slot, channel, verb),))


def command_sensor_read(prefix: str, slot: int, channel: int) -> CommandOutcome:
    """Request one sensor sample.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Sensor index, 1..16.

    Returns:
        204 and one ``P/sensor/read`` publish. The override is not
        changed. The slot does not have to be online. The firmware
        queues the read.
    """
    return CommandOutcome(204, None, (sensor_read(prefix, slot, channel),))
