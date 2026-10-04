"""Apply a zone or pump command to desired state and build publishes.

The caller persists the desired rows before handing the outbounds to MQTT.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.repeater import (
    Discovery,
    Outbound,
    pump_heartbeats_due,
    reset_sequence,
    solenoid_masks_due,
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
        state: ``on`` or ``off``. ``schedule`` is rejected in this slice.
        now: Command time.
        kind_conflicts: Channels forced off inside the mask.

    Returns:
        204 and the one solenoid publish, 202 when nothing can be
        published, or 400 for a state this slice does not accept.
        No pump topic is included.
    """
    if state not in ("on", "off"):
        return CommandOutcome(400, {"error": "bad_state"}, ())
    desired.set_solenoid_hold(prefix, slot, channel, state == "on", now)
    conflicts = set() if kind_conflicts is None else kind_conflicts
    masks = solenoid_masks_due(discovery, desired.solenoid_bits(), conflicts, now)
    mine = tuple(
        item
        for item in masks
        if item.topic == f"{prefix}/solenoids" and item.payload.startswith(f"{slot} ")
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
