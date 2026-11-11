"""Parse and format the controller MQTT contract.

The firmware publishes retained slot and channel text. This module turns
that text into values and turns a desired command into the payload string.
It does not open a socket.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

_INT32_MIN = -2147483648
_INT32_MAX = 2147483647

_REV = r"(0|[1-9][0-9]{0,2})"
_VERSION = rf"(?: board (?P<board>{_REV}) firmware (?P<firmware>{_REV}))?"
_ONLINE = re.compile(
    rf"^Online (?P<kind>[A-Za-z]+[0-9]*) addr=0x(?P<addr>[0-9A-Fa-f]{{1,2}}){_VERSION}$"
)
_UNSUPPORTED = re.compile(
    rf"^Unsupported type=0x(?P<type_id>[0-9A-Fa-f]{{1,4}}) "
    rf"addr=0x(?P<addr>[0-9A-Fa-f]{{1,2}}){_VERSION}$"
)
_CONTROLLER = re.compile(rf"^board (?P<board>{_REV}) firmware (?P<firmware>{_REV})$")
_FAULT = re.compile(r"^Fault(?: (?P<reason>.*))?$")
_EXACT_SLOT: dict[str, SlotState] = {
    "Empty": "empty",
    "Debouncing": "debouncing",
    "Enumerating": "enumerating",
}

_SENSOR_CHANNEL = r"(?:[1-9]|1[0-6])"
_SLOT_NUMBER = r"[1-4]"
_DEVICE = re.compile(
    rf"^slot/(?P<slot>{_SLOT_NUMBER})"
    rf"(?:/(?P<leaf>sensor|solenoid|pump)(?:/(?P<channel>{_SENSOR_CHANNEL}))?)?$"
)

SlotState = Literal[
    "empty",
    "debouncing",
    "enumerating",
    "online",
    "unsupported",
    "fault",
    "unknown",
]
SensorStatus = Literal["connected", "disconnected", "unavailable", "off", "fault"]
DeviceKind = Literal[
    "slot",
    "sensor",
    "solenoid",
    "pump",
    "inventory",
    "sensor_inventory",
    "pump_fault",
    "sensor_fault",
    "controller",
]
_PUMP_FAULT_WORDS = frozenset({"none", "slow-start", "overcurrent", "undercurrent", "stuck-on"})
_SENSOR_FAULT_WORDS = frozenset({"none", "overcurrent"})


@dataclass(frozen=True)
class SlotSnapshot:
    """One parsed ``P/slot/N`` line.

    Args:
        state: Normalised slot state. ``unknown`` is unrecognised text.
        kind: Module word when ``state`` is ``online``.
        address: I2C address when the line carried ``addr=0xHH``.
        type_id: Unsupported module type when the line carried one.
        reason: Text after ``Fault``. Empty when the line is bare ``Fault``.
        board: Daughter board revision when the line carried one.
        firmware: Daughter firmware revision when the line carried one.
    """

    state: SlotState
    kind: str | None = None
    address: int | None = None
    type_id: int | None = None
    reason: str | None = None
    board: int | None = None
    firmware: int | None = None


@dataclass(frozen=True)
class SensorSample:
    """One parsed sensor channel payload.

    Args:
        status: ``connected``, ``disconnected``, ``unavailable``, ``off``,
            or ``fault``.
        value: Raw int32 when ``status`` is ``connected``.
    """

    status: SensorStatus
    value: int | None = None


@dataclass(frozen=True)
class DeviceTopic:
    """A status topic under one controller prefix.

    Args:
        kind: ``slot``, ``sensor``, ``solenoid``, ``pump``, ``inventory``,
            ``sensor_inventory``, ``pump_fault``, or ``sensor_fault``.
        slot: Motherboard slot, 1..4.
        channel: Sensor or solenoid index, 1..16. None for a slot, pump,
            either inventory topic, or a fault topic.
    """

    kind: DeviceKind
    slot: int
    channel: int | None = None


def parse_slot_line(payload: str) -> SlotSnapshot:
    """Parse a retained ``P/slot/N`` payload.

    Args:
        payload: Raw MQTT text, without the topic.

    Returns:
        A snapshot. Unrecognized text has state ``unknown`` and does not raise.
    """
    text = _strip_ends(payload)
    exact = _EXACT_SLOT.get(text)
    if exact is not None:
        return SlotSnapshot(state=exact)
    online = _ONLINE.fullmatch(text)
    if online is not None:
        versions = _revisions(online)
        if versions is None:
            return SlotSnapshot(state="unknown")
        board, firmware = versions
        return SlotSnapshot(
            state="online",
            kind=online.group("kind"),
            address=int(online.group("addr"), 16),
            board=board,
            firmware=firmware,
        )
    unsupported = _UNSUPPORTED.fullmatch(text)
    if unsupported is not None:
        versions = _revisions(unsupported)
        if versions is None:
            return SlotSnapshot(state="unknown")
        board, firmware = versions
        return SlotSnapshot(
            state="unsupported",
            address=int(unsupported.group("addr"), 16),
            type_id=int(unsupported.group("type_id"), 16),
            board=board,
            firmware=firmware,
        )
    fault = _FAULT.fullmatch(text)
    if fault is not None:
        reason = fault.group("reason")
        return SlotSnapshot(state="fault", reason="" if reason is None else reason)
    return SlotSnapshot(state="unknown")


def parse_controller_identity(payload: str) -> tuple[int, int] | None:
    """Parse a retained ``P/controller`` payload.

    Args:
        payload: Raw MQTT text, without the topic.

    Returns:
        Board revision and firmware revision, each 0..255, or None
        when the text is not ``board N firmware N``.
    """
    match = _CONTROLLER.fullmatch(_strip_ends(payload))
    if match is None:
        return None
    versions = _revisions(match)
    if versions is None or versions[0] is None or versions[1] is None:
        return None
    return versions[0], versions[1]


def _revisions(match: re.Match[str]) -> tuple[int | None, int | None] | None:
    """Read an optional board and firmware pair from a match.

    Args:
        match: A match that may contain ``board`` and ``firmware`` groups.

    Returns:
        The two revisions, or ``(None, None)`` when the suffix is absent.
        None when a number is above 255.
    """
    board_text = match.group("board")
    firmware_text = match.group("firmware")
    if board_text is None and firmware_text is None:
        return (None, None)
    if board_text is None or firmware_text is None:
        return None
    board = int(board_text)
    firmware = int(firmware_text)
    if board > 255 or firmware > 255:
        return None
    return (board, firmware)


def parse_sensor_payload(payload: str) -> SensorSample | None:
    """Parse a sensor channel payload.

    Args:
        payload: Raw MQTT text. ``connected`` carries an int32.
            ``off``, ``fault``, ``disconnected``, and ``unavailable``
            carry no value. ``ON`` is rejected.

    Returns:
        The sample, or None when the text is malformed or the integer
        does not fit in int32.
    """
    text = _strip_ends(payload)
    if text == "disconnected":
        return SensorSample(status="disconnected")
    if text == "unavailable":
        return SensorSample(status="unavailable")
    if text == "off":
        return SensorSample(status="off")
    if text == "fault":
        return SensorSample(status="fault")
    if not text.startswith("connected "):
        return None
    value = _parse_int32(text[len("connected "):])
    if value is None:
        return None
    return SensorSample(status="connected", value=value)


def parse_solenoid_payload(payload: str) -> str | None:
    """Parse ``on``, ``off``, ``disconnected``, or ``unavailable``.

    Args:
        payload: Raw MQTT text.

    Returns:
        The matched word, or None.
    """
    return _exact_word(payload, ("on", "off", "disconnected", "unavailable"))


def parse_pump_payload(payload: str) -> str | None:
    """Parse ``on``, ``off``, ``fault``, or ``unavailable``.

    Args:
        payload: Raw MQTT text.

    Returns:
        The matched word, or None.
    """
    return _exact_word(payload, ("on", "off", "fault", "unavailable"))


@dataclass(frozen=True)
class SolenoidInventory:
    """Output count and the indexes that are electrically connected.

    Args:
        count: Module output count, 0..16. Zero is an answer and not a mask.
        connected: 1-based indexes whose state is ``on`` or ``off``.
    """

    count: int
    connected: frozenset[int]


def parse_solenoid_inventory(payload: str) -> SolenoidInventory | None:
    """Parse ``P/slot/N/solenoids``.

    Args:
        payload: Raw MQTT text. The first number is the output count.
            Each later number is a connected output, for example
            ``4 1 2 4``.

    Returns:
        The inventory, or None when a token is not a decimal integer,
        the count is above 16, a duplicate appears, or an index is
        outside ``1..count``.
    """
    return _parse_index_list(payload)


@dataclass(frozen=True)
class SensorFaultReport:
    """One parsed ``P/slot/N/sensors/fault`` payload.

    Args:
        clear: True when the payload is ``unavailable`` and every stored
            reason for that slot should be dropped.
        reasons: One word per input, in index order. Empty when ``clear``
            is true or the count is 0. ``none`` means that input has no
            fault. A decimal is the reason byte.
    """

    clear: bool
    reasons: tuple[str, ...]


def parse_pump_fault(payload: str) -> str | None:
    """Parse ``P/slot/N/pump/fault``.

    Args:
        payload: Raw MQTT text. One reason word, then the pump index,
            for example ``slow-start 0`` or ``9 0``.

    Returns:
        The reason, including ``none``, or None when a token is missing,
        extra, unknown, or the reason byte is above 255. The index is
        checked and not returned.
    """
    parts = _strip_ends(payload).split()
    if len(parts) != 2 or not parts[1].isdigit():
        return None
    return _fault_token(parts[0], _PUMP_FAULT_WORDS)


def parse_sensor_fault_list(payload: str) -> SensorFaultReport | None:
    """Parse ``P/slot/N/sensors/fault``.

    Args:
        payload: Raw MQTT text. The count, then one reason per input,
            for example ``3 none overcurrent none``. ``unavailable``
            clears the list.

    Returns:
        The report, or None when the count is above 16, the number of
        words does not match, or a word is not a sensor reason.
    """
    text = _strip_ends(payload)
    if text == "unavailable":
        return SensorFaultReport(clear=True, reasons=())
    parts = text.split()
    if not parts or not parts[0].isdigit():
        return None
    count = int(parts[0])
    if count > 16 or len(parts) != count + 1:
        return None
    reasons: list[str] = []
    for token in parts[1:]:
        word = _fault_token(token, _SENSOR_FAULT_WORDS)
        if word is None:
            return None
        reasons.append(word)
    return SensorFaultReport(clear=False, reasons=tuple(reasons))


def parse_sensor_inventory(payload: str) -> SolenoidInventory | None:
    """Parse ``P/slot/N/sensors``.

    Args:
        payload: Raw MQTT text. The first number is the input count,
            0..16. Each later number is an input whose state is already
            on, for example ``3``, ``3 1``, or ``0``. A fresh board
            publishes the count and no indexes.

    Returns:
        The inventory, or None when a token is not a decimal integer,
        the count is above 16, a duplicate appears, or an index is
        outside ``1..count``.
    """
    return _parse_index_list(payload)


def parse_device_topic(prefix: str, topic: str) -> DeviceTopic | None:
    """Classify a topic under one registered prefix.

    Args:
        prefix: Controller topic prefix, without a trailing slash.
        topic: Full topic.

    Returns:
        A slot, sensor, solenoid, pump, inventory, fault, or controller
        reference. Slot indexes are 1-based. A controller topic uses
        slot 0 because it is not a bay. None if the topic is outside
        the contract or the prefix. ``P/sensor/read`` is a command and
        returns None. Pump ``now``, ``cycle``, and ``totals`` return
        None.
    """
    if prefix == "" or any(mark in topic for mark in ("+", "#")):
        return None
    head = prefix + "/"
    if not topic.startswith(head):
        return None
    rest = topic[len(head):]
    if rest == "controller":
        return DeviceTopic(kind="controller", slot=0)
    inventory = re.fullmatch(rf"slot/({_SLOT_NUMBER})/solenoids", rest)
    if inventory is not None:
        return DeviceTopic(kind="inventory", slot=int(inventory.group(1)))
    sensors = re.fullmatch(rf"slot/({_SLOT_NUMBER})/sensors", rest)
    if sensors is not None:
        return DeviceTopic(kind="sensor_inventory", slot=int(sensors.group(1)))
    pump_fault = re.fullmatch(rf"slot/({_SLOT_NUMBER})/pump/fault", rest)
    if pump_fault is not None:
        return DeviceTopic(kind="pump_fault", slot=int(pump_fault.group(1)))
    sensor_fault = re.fullmatch(rf"slot/({_SLOT_NUMBER})/sensors/fault", rest)
    if sensor_fault is not None:
        return DeviceTopic(kind="sensor_fault", slot=int(sensor_fault.group(1)))
    match = _DEVICE.fullmatch(rest)
    if match is None:
        return None
    leaf = match.group("leaf")
    channel_text = match.group("channel")
    slot = int(match.group("slot"))
    if leaf is None:
        return DeviceTopic(kind="slot", slot=slot)
    if leaf == "pump":
        if channel_text is not None:
            return None
        return DeviceTopic(kind="pump", slot=slot)
    if channel_text is None:
        return None
    kind: DeviceKind = "sensor" if leaf == "sensor" else "solenoid"
    return DeviceTopic(kind=kind, slot=slot, channel=int(channel_text))


def format_solenoid_mask(slot: int, on_flags: list[bool] | tuple[bool, ...]) -> str:
    """Format a ``P/solenoids`` payload.

    Args:
        slot: Motherboard slot, 1..4.
        on_flags: Desired bit per output, index 0 meaning solenoid 1.
            Length 1..16. True is ``on``.

    Returns:
        ``"<slot> on off ..."`` with single spaces and no trailing space.

    Raises:
        ValueError: slot or length is outside the firmware range.
            This does not know the module count. The repeater checks that.
    """
    _require_slot(slot)
    length = len(on_flags)
    if length < 1 or length > 16:
        raise ValueError("solenoid mask length must be 1..16")
    words = " ".join("on" if flag else "off" for flag in on_flags)
    return f"{slot} {words}"


def format_pump_command(slot: int, verb: str) -> str:
    """Format a ``P/pump`` payload.

    Args:
        slot: Motherboard slot, 1..4.
        verb: Lowercase command, ``on``, ``off``, or ``reset``.

    Returns:
        ``"<slot> <verb>"``.

    Raises:
        ValueError: slot or verb is illegal.
    """
    _require_slot(slot)
    if verb not in ("on", "off", "reset"):
        raise ValueError("pump verb must be on, off, or reset")
    return f"{slot} {verb}"


def format_sensor_read(slot: int, sensor: int) -> str:
    """Format a ``P/sensor/read`` payload.

    Args:
        slot: 1..4.
        sensor: 1..16.

    Returns:
        ``"<slot> <sensor>"``.

    Raises:
        ValueError: either index is outside range. The firmware drops
            anything else and drops a fifth request while four are queued.
            The dashboard does not track that queue.
    """
    _require_slot(slot)
    if sensor < 1 or sensor > 16:
        raise ValueError("sensor must be 1..16")
    return f"{slot} {sensor}"


def format_sensor_command(slot: int, sensor: int, verb: str) -> str:
    """Format a ``P/sensor`` payload.

    Args:
        slot: Motherboard slot, 1..4.
        sensor: Sensor index, 1..16.
        verb: ``on``, ``off``, or ``reset``.

    Returns:
        ``"<slot> <sensor> <verb>"``.

    Raises:
        ValueError: The slot, the sensor, or the verb is outside the
            firmware contract.
    """
    _require_slot(slot)
    if sensor < 1 or sensor > 16:
        raise ValueError("sensor must be 1..16")
    if verb not in ("on", "off", "reset"):
        raise ValueError("sensor verb must be on, off, or reset")
    return f"{slot} {sensor} {verb}"


def _parse_index_list(payload: str) -> SolenoidInventory | None:
    """Parse a count followed by unique indexes inside that count.

    Args:
        payload: Raw MQTT text. The first number is the count, 0..16.

    Returns:
        The inventory, or None when a token is not a decimal integer,
        the count is above 16, a duplicate appears, or an index is
        outside ``1..count``.
    """
    parts = _strip_ends(payload).split()
    if not parts or any(not part.isdigit() for part in parts):
        return None
    numbers = [int(part) for part in parts]
    count = numbers[0]
    if count > 16:
        return None
    connected = numbers[1:]
    if len(connected) != len(set(connected)):
        return None
    if any(channel < 1 or channel > count for channel in connected):
        return None
    return SolenoidInventory(count=count, connected=frozenset(connected))


def _fault_token(token: str, words: frozenset[str]) -> str | None:
    """Return a fault reason word, or the decimal byte without leading zeros.

    Args:
        token: One payload word.
        words: Reason names this module publishes, including ``none``.

    Returns:
        The word, or the decimal ``0``..``255``. None when the token is
        some other text or a number above 255.
    """
    if token in words:
        return token
    if not token.isdigit():
        return None
    value = int(token)
    if value > 255:
        return None
    return str(value)


def _strip_ends(payload: str) -> str:
    """Remove leading and trailing ASCII whitespace.

    Args:
        payload: Raw MQTT text.

    Returns:
        The text with spaces, tabs, and newlines removed from both ends.
    """
    return payload.strip(" \t\r\n")


def _parse_int32(text: str) -> int | None:
    """Parse a decimal int32 with an optional leading minus.

    Args:
        text: The token after ``connected``.

    Returns:
        The integer, or None when the token is not a decimal int32.
    """
    if re.fullmatch(r"-?\d+", text) is None:
        return None
    value = int(text)
    if value < _INT32_MIN or value > _INT32_MAX:
        return None
    return value


def _exact_word(payload: str, allowed: tuple[str, ...]) -> str | None:
    """Return the payload when it is one of the allowed words.

    Args:
        payload: Raw MQTT text.
        allowed: Lowercase words the firmware publishes.

    Returns:
        The word, or None.
    """
    text = _strip_ends(payload)
    if text in allowed:
        return text
    return None


def _require_slot(slot: int) -> None:
    """Reject a slot number the firmware will ignore.

    Args:
        slot: Motherboard slot.

    Raises:
        ValueError: ``slot`` is outside 1..4.
    """
    if slot < 1 or slot > 4:
        raise ValueError("slot must be 1..4")
