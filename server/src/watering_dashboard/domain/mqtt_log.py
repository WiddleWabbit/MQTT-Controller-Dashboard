"""Slot and yard object for one MQTT message.

The log stores every status line and every command. This module decides
which slot a command addresses, and which yard object was linked to a
channel when the message was handled. It does not open a database.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import timedelta

from watering_dashboard.domain.bindings import Binding

LOG_RETENTION = timedelta(days=14)

_COMMANDS = (
    ("/solenoids/connected", None),
    ("/solenoids", None),
    ("/pump", "pump"),
)
_SLOTS = {"1", "2", "3", "4"}


def outbound_command(topic: str, payload: str) -> tuple[str, int, str | None] | None:
    """Return the prefix, slot, and channel kind of one outbound command.

    Args:
        topic: Full command topic.
        payload: Firmware text. The first word is the slot, 1..4.

    Returns:
        The prefix, the slot, and ``pump`` when the topic is the pump
        command. The kind is None for a solenoid mask or an inventory
        query, because those lines are not one channel. None when the
        topic is not one of those commands or the slot is missing.
    """
    for suffix, kind in _COMMANDS:
        if not topic.endswith(suffix):
            continue
        prefix = topic[: -len(suffix)]
        if prefix == "" or "/" in prefix:
            return None
        slot = _leading_slot(payload)
        if slot is None:
            return None
        return prefix, slot, kind
    return None


def object_for_message(
    bindings: Sequence[Binding],
    prefix: str,
    slot: int,
    kind: str | None,
    channel: int | None,
) -> str | None:
    """Return the yard object linked to this channel at this moment.

    Args:
        bindings: Binding rows as they stand when the message is handled.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        kind: ``sensor``, ``solenoid``, or ``pump``. None for a slot
            line, a solenoid mask, or an inventory query.
        channel: Channel index. A pump uses channel 1. The pump topic
            itself carries no channel.

    Returns:
        The object id, or None when no single channel applies or no row
        matches.
    """
    if kind not in ("sensor", "solenoid", "pump"):
        return None
    wanted = 1 if kind == "pump" else channel
    for item in bindings:
        if (
            item.prefix == prefix
            and item.slot == slot
            and item.kind == kind
            and item.channel == wanted
        ):
            return item.object_id
    return None


def _leading_slot(payload: str) -> int | None:
    """Read a slot number from the first word of a command payload.

    Args:
        payload: Firmware text.

    Returns:
        The slot, 1..4, or None.
    """
    token = payload.strip().split(" ", 1)[0] if payload.strip() else ""
    if token not in _SLOTS:
        return None
    return int(token)
