"""Slot and yard object for one MQTT message.

The log stores every status line and every command. This module decides
which slot a command addresses, and which yard object was linked to a
channel when the message was handled. It does not open a database.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import timedelta

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.codec import SOLENOID_COMMAND_SUFFIX, SOLENOID_QUERY_SUFFIX

LOG_RETENTION = timedelta(days=14)

_COMMANDS = (
    (SOLENOID_QUERY_SUFFIX, None),
    (SOLENOID_COMMAND_SUFFIX, None),
    ("/sensor/read", "sensor"),
    ("/sensor/connected", None),
    ("/sensor", "sensor"),
    ("/pump", "pump"),
)
_SLOTS = {"1", "2", "3", "4"}


def outbound_command(
    topic: str,
    payload: str,
) -> tuple[str, int, str | None, int | None] | None:
    """Return the prefix, slot, kind, and channel of one outbound command.

    Args:
        topic: Full command topic. The solenoid list request is matched
            before the mask topic. Longer sensor suffixes are matched
            before ``/sensor``, so a read is not stored as an on/off.
        payload: Firmware text. The first word is the slot, 1..4.
            A sensor command's second word is the input, 1..16.

    Returns:
        The prefix, the slot, the kind, and the channel. The kind is
        ``pump`` or ``sensor`` for those commands, and None for a
        solenoid mask or an inventory query. The channel is set for a
        sensor on, off, reset, or read. None when the topic is not one
        of those commands or the slot is missing.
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
        channel = _sensor_channel(payload) if kind == "sensor" else None
        return prefix, slot, kind, channel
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


def _sensor_channel(payload: str) -> int | None:
    """Read a sensor index from the second word of a command payload.

    Args:
        payload: Firmware text, ``N M`` or ``N M on|off|reset``.

    Returns:
        The sensor, 1..16, or None when the word is missing.
    """
    parts = payload.strip().split()
    if len(parts) < 2 or not parts[1].isdigit():
        return None
    channel = int(parts[1])
    if channel < 1 or channel > 16:
        return None
    return channel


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
