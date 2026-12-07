"""What may be published to a controller.

Solenoid length is confirmed by an inventory reply, or at the end of a
later poll cycle when no reply has arrived. A quiet gap does not confirm.
A mask shorter than that length is refused. An output the inventory does
not list is the word ``off``. Pump heartbeats are ``on`` or ``off`` and
never repeat ``reset``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from watering_dashboard.domain.codec import (
    SOLENOID_COMMAND_SUFFIX,
    format_pump_command,
    format_sensor_command,
    format_sensor_read,
    format_solenoid_mask,
    format_solenoid_reset,
    parse_device_topic,
    parse_pump_payload,
    parse_sensor_inventory,
    parse_sensor_payload,
    parse_slot_line,
    parse_solenoid_inventory,
    parse_solenoid_payload,
    solenoid_command_topic,
    solenoid_query_topic,
)
from watering_dashboard.domain.subscriptions import matching_prefix

_PRESENT = frozenset({"on", "off", "disconnected", "fault"})
_HEARTBEAT = timedelta(seconds=60)
_INVENTORY_INTERVAL = timedelta(seconds=180)


@dataclass(frozen=True)
class Outbound:
    """One command publish.

    Args:
        topic: Full command topic.
        payload: Firmware text.
        qos: Always 1.
        retain: Always false. Retained commands surprise a reconnecting board.
    """

    topic: str
    payload: str
    qos: int = 1
    retain: bool = False

    def __post_init__(self) -> None:
        """Reject a publish that is not a one-shot command.

        Raises:
            ValueError: QoS is not 1 or the message would be retained.
        """
        if self.qos != 1 or self.retain:
            raise ValueError("commands are QoS 1 and retain false")


@dataclass
class _Cycle:
    """One upward walk that has not ended."""

    members: dict[int, datetime] = field(default_factory=dict)
    touched: set[int] = field(default_factory=set)
    max_index: int = 0


@dataclass
class _SlotPoll:
    """Poll-cycle memory for one motherboard slot."""

    state: str | None = None
    kind: str | None = None
    online_solenoid: bool = False
    online_pump: bool = False
    online_sensor: bool = False
    open_cycle: _Cycle | None = None
    assembled: frozenset[int] | None = None
    confirmed: int | None = None
    inventory_count: int | None = None
    connected: frozenset[int] | None = None
    payloads: dict[int, str] = field(default_factory=dict)
    pump_payload: str | None = None
    sensor_count: int | None = None
    sensor_connected: frozenset[int] | None = None
    sensor_payloads: dict[int, str] = field(default_factory=dict)


def periodic_due(
    last_periodic: datetime | None,
    now: datetime,
    interval: timedelta = _HEARTBEAT,
) -> bool:
    """Decide whether a periodic pass is due.

    Args:
        last_periodic: When this clock last published. None at start.
        now: Comparison instant.
        interval: How long to wait. The default is 60 seconds, which is
            also the sensor-command clock. Pump and solenoid clocks pass
            the site interval.

    Returns:
        True at the first pass and when ``now`` is at least ``interval``
        after ``last_periodic``. An immediate publish must not be stored
        as ``last_periodic``.
    """
    if last_periodic is None:
        return True
    return now - last_periodic >= interval


def keeping_repeated_off(outbounds: Sequence[Outbound], repeat_off: bool) -> list[Outbound]:
    """Drop periodic offs when the site says to send them once.

    Args:
        outbounds: Pump heartbeats or solenoid masks from one periodic
            pass. An immediate change is not filtered here.
        repeat_off: True keeps every item. False drops a pump payload
            that ends in ``off``, and a solenoid mask whose words after
            the slot are all ``off``.

    Returns:
        The publishes that should still go out. ``on``, a mixed mask,
        and ``reset`` stay.
    """
    if repeat_off:
        return list(outbounds)
    kept: list[Outbound] = []
    for item in outbounds:
        if item.topic.endswith("/pump") and item.payload.endswith(" off"):
            continue
        if item.topic.endswith(SOLENOID_COMMAND_SUFFIX):
            words = item.payload.split()
            if len(words) > 1 and all(word == "off" for word in words[1:]):
                continue
        kept.append(item)
    return kept


def solenoid_command(
    prefix: str,
    slot: int,
    on_flags: Sequence[bool],
    confirmed: int,
) -> Outbound:
    """Build one solenoid publish of exactly the confirmed length.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot, 1..4.
        on_flags: Desired bit per output, index 0 meaning solenoid 1.
        confirmed: The only legal word count.

    Returns:
        A QoS-1 retain-false publish on ``prefix/solenoid``.

    Raises:
        ValueError: The flag list is not exactly ``confirmed`` long.
            The caller records nothing when this raises.
    """
    if confirmed < 1 or len(on_flags) != confirmed:
        raise ValueError("refusing a mask that is not the confirmed count")
    payload = format_solenoid_mask(slot, tuple(on_flags))
    return Outbound(topic=solenoid_command_topic(prefix), payload=payload)


def solenoid_reset(prefix: str, slot: int, channel: int) -> Outbound:
    """Build the one publish that clears one solenoid fault.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot, 1..4.
        channel: Solenoid index, 1..16.

    Returns:
        ``N M reset`` on ``prefix/solenoid``. The caller does not change
        the wanted bit and does not publish a mask. The firmware does not
        restart the absence window for this payload.
    """
    return Outbound(
        topic=solenoid_command_topic(prefix),
        payload=format_solenoid_reset(slot, channel),
    )


def reset_sequence(prefix: str, slot: int) -> list[Outbound]:
    """Build the two publishes for a confirmed fault reset.

    Args:
        prefix: Controller topic prefix.
        slot: 1..4.

    Returns:
        ``N off`` followed by ``N reset``. The caller stores desired off
        and sets the latch before publishing. The reset publish is not
        repeated by the heartbeat.
    """
    return [
        Outbound(topic=f"{prefix}/pump", payload=format_pump_command(slot, "off")),
        Outbound(topic=f"{prefix}/pump", payload=format_pump_command(slot, "reset")),
    ]


class Discovery:
    """Slot lines, channel payloads, and solenoid poll cycles.

    Confirmation state is memory of messages this process has handled.
    A restarted process confirms again from the walks that arrive after
    connect. Loading the hardware cache does not confirm a count.
    """

    def __init__(self, prefixes: Sequence[str]) -> None:
        """Remember which prefixes are registered.

        Args:
            prefixes: Controller topic prefixes.
        """
        self._prefixes = tuple(prefixes)
        self._slots: dict[tuple[str, int], _SlotPoll] = {}
        self._seen_channels: set[tuple[str, int, str, int | None]] = set()
        self._live_channels: set[tuple[str, int, str, int | None]] = set()

    def set_prefixes(self, prefixes: Sequence[str]) -> None:
        """Replace the registered prefix list.

        Args:
            prefixes: Controller topic prefixes.
        """
        self._prefixes = tuple(prefixes)
        self._slots = {
            key: slot for key, slot in self._slots.items() if key[0] in self._prefixes
        }
        self._seen_channels = {key for key in self._seen_channels if key[0] in self._prefixes}
        self._live_channels = {key for key in self._live_channels if key[0] in self._prefixes}

    def add_prefix(self, prefix: str) -> None:
        """Register one more prefix.

        Args:
            prefix: Controller topic prefix.
        """
        if prefix not in self._prefixes:
            self._prefixes = tuple([*self._prefixes, prefix])

    def restore_slot_kind(
        self,
        prefix: str,
        slot: int,
        state: str,
        kind: str | None,
    ) -> None:
        """Remember a cached slot line without confirming a solenoid count.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            state: Stored slot state.
            kind: Stored module kind.
        """
        poll = self._slot(prefix, slot)
        poll.state = state
        poll.kind = kind
        online_solenoid = state == "online" and kind == "Solenoid"
        if poll.online_solenoid and not online_solenoid:
            poll.open_cycle = None
            poll.assembled = None
            poll.confirmed = None
            poll.inventory_count = None
            poll.connected = None
        poll.online_solenoid = online_solenoid
        poll.online_pump = state == "online" and kind == "Pump"
        _set_online_sensor(poll, state == "online" and kind == "Sensor")

    def restore_payload(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        payload: str,
    ) -> None:
        """Remember a cached payload without advancing a poll cycle.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``solenoid``, ``pump``, or ``sensor``.
            channel: Solenoid or sensor index. None for a pump.
            payload: Canonical payload text.
        """
        poll = self._slot(prefix, slot)
        if kind == "pump":
            poll.pump_payload = payload
        elif kind == "solenoid" and channel is not None:
            poll.payloads[channel] = payload
        elif kind == "sensor" and channel is not None and poll.online_sensor:
            sample = parse_sensor_payload(payload)
            if sample is not None:
                poll.sensor_payloads[channel] = sample.status

    def drop_prefix(self, prefix: str) -> None:
        """Forget one controller's discovery.

        Args:
            prefix: Controller topic prefix.
        """
        self._prefixes = tuple(item for item in self._prefixes if item != prefix)
        self._slots = {
            key: slot for key, slot in self._slots.items() if key[0] != prefix
        }
        self._seen_channels = {key for key in self._seen_channels if key[0] != prefix}
        self._live_channels = {key for key in self._live_channels if key[0] != prefix}

    def begin_session(self) -> None:
        """Forget which channel topics have been seen in this MQTT session.

        The next delivery of each topic is the first of the session. A
        retained first delivery does not confirm a zone for the pump.
        Payloads restored from the database are not marked live.
        """
        self._seen_channels.clear()
        self._live_channels.clear()

    def channel_is_live(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
    ) -> bool:
        """Report whether a channel payload arrived in this session.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``solenoid`` or ``pump``.
            channel: Solenoid index. None for a pump.

        Returns:
            True after a non-retained delivery, or after any delivery that
            follows the first retained one. False for a restored payload
            and for the first retained delivery.
        """
        return (prefix, slot, kind, channel) in self._live_channels

    def observe(
        self,
        topic: str,
        payload: str,
        received_at: datetime,
        *,
        retained: bool = False,
    ) -> None:
        """Apply one status message to the poll memory.

        Args:
            topic: Full MQTT topic.
            payload: Raw payload text.
            received_at: When this process handled the message.
            retained: True when the broker marked this delivery retained.
                The first retained delivery of a channel does not count as
                a live confirmation. Pump now, cycle, and totals, and
                solenoid cycle, totals, and the fault list, do not change
                this memory and do not restart the absence window.
        """
        prefix = matching_prefix(self._prefixes, topic)
        if prefix is None:
            return
        device = parse_device_topic(prefix, topic)
        if device is None or device.kind == "controller":
            return
        if device.kind in (
            "pump_now",
            "pump_cycle",
            "pump_totals",
            "solenoid_cycle",
            "solenoid_totals",
            "solenoid_fault",
        ):
            return
        slot = self._slot(prefix, device.slot)
        if device.kind == "slot":
            self._note_slot(slot, payload)
            return
        if device.kind == "solenoid" and device.channel is not None:
            text = parse_solenoid_payload(payload)
            if text is None:
                return
            self._note_delivery((prefix, device.slot, "solenoid", device.channel), retained)
            self._note_solenoid(slot, device.channel, text, received_at)
            return
        if device.kind == "pump":
            text = parse_pump_payload(payload)
            if text is None:
                return
            self._note_delivery((prefix, device.slot, "pump", None), retained)
            slot.pump_payload = text
            return
        if device.kind == "sensor" and device.channel is not None:
            sample = parse_sensor_payload(payload)
            if sample is None or not slot.online_sensor:
                return
            slot.sensor_payloads[device.channel] = sample.status
            return
        if device.kind == "sensor_inventory":
            self._note_sensor_inventory(slot, payload)
            return
        if device.kind == "inventory":
            self._note_inventory(slot, payload)

    def _note_delivery(
        self,
        key: tuple[str, int, str, int | None],
        retained: bool,
    ) -> None:
        """Record one channel delivery for the pump-start gate.

        Args:
            key: Prefix, slot, kind, and channel.
            retained: Broker retain flag.
        """
        if key not in self._seen_channels:
            self._seen_channels.add(key)
            if not retained:
                self._live_channels.add(key)
            return
        self._live_channels.add(key)

    def inventory_known(self, prefix: str, slot: int) -> bool:
        """Return whether this slot has an inventory reply.

        Args:
            prefix: Controller prefix.
            slot: 1..4.

        Returns:
            True when an Online Solenoid slot has accepted an inventory
            payload, including a count of zero. A count of zero is not a
            publishable mask.
        """
        poll = self._slots.get((prefix, slot))
        return (
            poll is not None
            and poll.online_solenoid
            and poll.inventory_count is not None
        )

    def connected_channels(self, prefix: str, slot: int) -> frozenset[int] | None:
        """Return wired outputs from the inventory reply.

        Args:
            prefix: Controller prefix.
            slot: 1..4.

        Returns:
            The connected indexes, or None when no inventory has been
            accepted. None means a walk-confirmed mask follows desired
            state for every output.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None or not poll.online_solenoid or poll.connected is None:
            return None
        return poll.connected

    def solenoid_count(self, prefix: str, slot: int) -> int | None:
        """Return the legal confirmed output count, or None.

        Args:
            prefix: Controller prefix.
            slot: 1..4.

        Returns:
            N from an inventory reply of at least 1, or from a later
            completed cycle that republished every member of ``{1..N}``,
            while that length is still legal. An inventory count does not
            require every channel payload to have arrived. None when
            nothing has been confirmed, the inventory count is 0, the slot
            is not an online solenoid, a walk is missing a member of
            ``1..N``, or any higher channel is ``on``, ``off``, or
            ``disconnected``.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None or not poll.online_solenoid:
            return None
        present = self._present(poll)
        if poll.inventory_count is not None:
            count = poll.inventory_count
            if count < 1 or any(channel > count for channel in present):
                return None
            return count
        if poll.confirmed is None:
            return None
        count = poll.confirmed
        if any(channel > count for channel in present):
            return None
        if set(range(1, count + 1)) - present:
            return None
        return count

    def module_kind(self, prefix: str, slot: int) -> str | None:
        """Return the online module word for a slot.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.

        Returns:
            The kind word when the latest line is online, such as
            ``Solenoid``. None when the slot has not been seen or is not
            online, including an ``unavailable`` gap.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None or poll.state != "online" or poll.kind is None:
            return None
        return poll.kind

    def online_solenoids(self) -> list[tuple[str, int]]:
        """List slots whose latest line is Online Solenoid.

        Returns:
            ``(prefix, slot)`` pairs in prefix then slot order.
        """
        found = [
            key for key, poll in self._slots.items() if poll.online_solenoid
        ]
        return sorted(found)

    def online_sensors(self) -> list[tuple[str, int]]:
        """List slots whose latest line is Online Sensor.

        Returns:
            ``(prefix, slot)`` pairs in prefix then slot order.
        """
        found = [key for key, poll in self._slots.items() if poll.online_sensor]
        return sorted(found)

    def sensor_count(self, prefix: str, slot: int) -> int | None:
        """Return the input count from ``P/slot/N/sensors``, or None.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.

        Returns:
            The count, including 0, while the slot is an online sensor
            and a list has been accepted. None when the list has not
            arrived, was ``unavailable``, or the slot is not an online
            sensor. The count is not kept across a restart.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None or not poll.online_sensor:
            return None
        return poll.sensor_count

    def sensor_status(self, prefix: str, slot: int, channel: int) -> str | None:
        """Return the latest sensor status word.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.
            channel: Sensor index.

        Returns:
            ``connected``, ``disconnected``, ``off``, ``fault``,
            ``unavailable``, or None when that input has not reported
            during this visit. A connected sample is stored as the word
            ``connected`` without its raw value.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None or not poll.online_sensor:
            return None
        return poll.sensor_payloads.get(channel)

    def online_pumps(self) -> list[tuple[str, int]]:
        """List slots whose latest line is Online Pump.

        Returns:
            ``(prefix, slot)`` pairs in prefix then slot order.
        """
        found = [key for key, poll in self._slots.items() if poll.online_pump]
        return sorted(found)

    def pump_payload(self, prefix: str, slot: int) -> str | None:
        """Return the latest pump payload.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.

        Returns:
            ``on``, ``off``, ``fault``, ``unavailable``, or None if the
            pump topic has not been seen. A missing payload is not a fault.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None:
            return None
        return poll.pump_payload

    def solenoid_payload(self, prefix: str, slot: int, channel: int) -> str | None:
        """Return the latest payload for one solenoid output.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.
            channel: Solenoid index.

        Returns:
            ``on``, ``off``, ``disconnected``, ``fault``, ``unavailable``,
            or None when that output has not been seen. A missing payload
            is not a fault.
        """
        poll = self._slots.get((prefix, slot))
        if poll is None:
            return None
        return poll.payloads.get(channel)

    def _slot(self, prefix: str, slot: int) -> _SlotPoll:
        """Return the poll memory for a slot, creating it if needed.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.

        Returns:
            The mutable poll record.
        """
        key = (prefix, slot)
        poll = self._slots.get(key)
        if poll is None:
            poll = _SlotPoll()
            self._slots[key] = poll
        return poll

    def _note_slot(self, poll: _SlotPoll, payload: str) -> None:
        """Store a slot line and clear confirmation when the kind changes.

        Args:
            poll: Poll memory for the slot.
            payload: Raw slot text.
        """
        parsed = parse_slot_line(payload)
        poll.state = parsed.state
        poll.kind = parsed.kind
        online_solenoid = parsed.state == "online" and parsed.kind == "Solenoid"
        online_pump = parsed.state == "online" and parsed.kind == "Pump"
        if poll.online_solenoid != online_solenoid:
            poll.open_cycle = None
            poll.assembled = None
            poll.confirmed = None
            poll.inventory_count = None
            poll.connected = None
        poll.online_solenoid = online_solenoid
        poll.online_pump = online_pump
        _set_online_sensor(poll, parsed.state == "online" and parsed.kind == "Sensor")

    def _note_solenoid(
        self,
        poll: _SlotPoll,
        channel: int,
        payload: str,
        received_at: datetime,
    ) -> None:
        """Advance the open walk with one channel publish.

        Args:
            poll: Poll memory for the slot.
            channel: Solenoid index, 1..16.
            payload: Canonical channel word.
            received_at: When this process handled the message.
        """
        poll.payloads[channel] = payload
        cycle = poll.open_cycle
        if cycle is not None and _ends_cycle(cycle, channel):
            self._finish_cycle(poll, cycle)
            cycle = _Cycle()
            poll.open_cycle = cycle
        elif cycle is None:
            cycle = _Cycle()
            poll.open_cycle = cycle
        cycle.touched.add(channel)
        cycle.max_index = max(cycle.max_index, channel)
        if payload in _PRESENT:
            cycle.members[channel] = received_at

    def _finish_cycle(self, poll: _SlotPoll, cycle: _Cycle) -> None:
        """Confirm a set only when a later walk republished it exactly.

        Args:
            poll: Poll memory for the slot.
            cycle: The walk that just ended. The publish that ended it
                is not a member.
        """
        if not poll.online_solenoid:
            return
        present = frozenset(cycle.members)
        count = _exact_count(present)
        if count is None:
            return
        if poll.assembled == present:
            poll.confirmed = count
            return
        poll.assembled = present

    def _note_inventory(self, poll: _SlotPoll, payload: str) -> None:
        """Store an inventory reply while the slot is an online solenoid.

        Args:
            poll: Poll memory for the slot.
            payload: Raw inventory text, or ``unavailable``.
        """
        if payload.strip() == "unavailable":
            poll.inventory_count = None
            poll.connected = None
            return
        parsed = parse_solenoid_inventory(payload)
        if parsed is None or not poll.online_solenoid:
            return
        poll.inventory_count = parsed.count
        poll.connected = parsed.connected

    def _note_sensor_inventory(self, poll: _SlotPoll, payload: str) -> None:
        """Store a sensor input count while the slot is an online sensor.

        Args:
            poll: Poll memory for the slot.
            payload: Raw inventory text, or ``unavailable``. The later
                numbers are inputs already on. They are stored and are
                not the list the dashboard turns on.
        """
        if not poll.online_sensor:
            return
        if payload.strip() == "unavailable":
            poll.sensor_count = None
            poll.sensor_connected = None
            return
        parsed = parse_sensor_inventory(payload)
        if parsed is None:
            return
        poll.sensor_count = parsed.count
        poll.sensor_connected = parsed.connected

    def _present(self, poll: _SlotPoll) -> set[int]:
        """Return channels whose latest payload still occupies an output.

        Args:
            poll: Poll memory for the slot.

        Returns:
            Channel indexes whose latest word is ``on``, ``off``,
            ``disconnected``, or ``fault``. ``unavailable`` is absent.
        """
        return {
            channel
            for channel, payload in poll.payloads.items()
            if payload in _PRESENT
        }


def solenoid_masks_due(
    discovery: Discovery,
    desired: Mapping[tuple[str, int, int], bool],
    kind_conflicts: set[tuple[str, int, int]],
    now: datetime,
) -> list[Outbound]:
    """Build solenoid heartbeats that are safe to publish.

    Args:
        discovery: Slot lines, channel observations, and confirmed counts.
        desired: Desired on bits. Missing bits are off.
        kind_conflicts: Channels whose binding kind no longer matches the
            slot. Each such channel inside a confirmed count is the word
            ``off``. The word is not dropped.
        now: Not used to confirm a count. A quiet gap does not confirm.

    Returns:
        One QoS-1 retain-false outbound per slot whose mask length equals
        the legal confirmed count and can be formed. A slot with no legal
        count, a higher channel above that count, or a gap inside it, is
        absent. Sibling slots are still returned.
    """
    del now
    outbounds: list[Outbound] = []
    for prefix, slot in discovery.online_solenoids():
        count = discovery.solenoid_count(prefix, slot)
        if count is None:
            continue
        connected = discovery.connected_channels(prefix, slot)
        flags = []
        for channel in range(1, count + 1):
            unwired = connected is not None and channel not in connected
            conflict = (prefix, slot, channel) in kind_conflicts
            flags.append(
                False
                if unwired or conflict
                else bool(desired.get((prefix, slot, channel), False))
            )
        outbounds.append(solenoid_command(prefix, slot, flags, count))
    return outbounds


def pump_heartbeats_due(
    discovery: Discovery,
    desired_on: Mapping[tuple[str, int], bool],
    suppress_auto_on: set[tuple[str, int]],
    kind_conflicts: set[tuple[str, int]] | None = None,
) -> list[Outbound]:
    """Build pump on/off heartbeats. Never reset.

    Args:
        discovery: Slots whose latest line is Online Pump.
        desired_on: Resolved desired bit per pump slot.
        suppress_auto_on: Slots latched off after reset.
        kind_conflicts: Pump slots whose binding no longer matches the
            online module. Those heartbeats are ``off``.

    Returns:
        ``N off`` when the report is fault, the latch is set, the binding
        conflicts, or desired is off. Otherwise ``N on``. QoS 1, retain false.
    """
    blocked = set() if kind_conflicts is None else kind_conflicts
    outbounds: list[Outbound] = []
    for prefix, slot in discovery.online_pumps():
        reported = discovery.pump_payload(prefix, slot)
        wanted = bool(desired_on.get((prefix, slot), False))
        verb = "off"
        if (
            reported != "fault"
            and (prefix, slot) not in suppress_auto_on
            and (prefix, slot) not in blocked
            and wanted
        ):
            verb = "on"
        outbounds.append(
            Outbound(
                topic=f"{prefix}/pump",
                payload=format_pump_command(slot, verb),
            )
        )
    return outbounds


def sensor_commands_due(
    discovery: Discovery,
    overrides: set[tuple[str, int, int]],
) -> list[Outbound]:
    """Build sensor on/off publishes that the latest report still needs.

    Args:
        discovery: Online sensor slots, input counts, and status words.
        overrides: ``(prefix, slot, channel)`` inputs held off. A missing
            row means the input should be on.

    Returns:
        One QoS-1 retain-false ``P/sensor`` publish per input that
        disagrees. Desired on publishes ``on`` only when the report is
        ``off``. ``connected``, ``disconnected``, ``fault``,
        ``unavailable``, and a missing report publish nothing. Desired
        off publishes ``off`` when the report is missing, ``connected``,
        or ``disconnected``. ``off``, ``fault``, and ``unavailable``
        publish nothing. A count of 0 or an unknown count publishes nothing.
    """
    outbounds: list[Outbound] = []
    for prefix, slot in discovery.online_sensors():
        count = discovery.sensor_count(prefix, slot)
        if count is None or count < 1:
            continue
        for channel in range(1, count + 1):
            report = discovery.sensor_status(prefix, slot, channel)
            if (prefix, slot, channel) in overrides:
                if report is None or report in ("connected", "disconnected"):
                    outbounds.append(sensor_command(prefix, slot, channel, "off"))
                continue
            if report == "off":
                outbounds.append(sensor_command(prefix, slot, channel, "on"))
    return outbounds


def matching_sensor_commands(
    outbounds: Sequence[Outbound],
    inputs: set[tuple[str, int, int]],
) -> list[Outbound]:
    """Keep sensor publishes that name one of the inputs.

    Args:
        outbounds: Publishes, usually from ``sensor_commands_due``.
        inputs: ``(prefix, slot, channel)`` triples.

    Returns:
        Items whose topic ends with ``/sensor`` and whose payload starts
        with that slot and channel. Other topics are dropped.
    """
    kept: list[Outbound] = []
    for item in outbounds:
        if not item.topic.endswith("/sensor"):
            continue
        prefix = item.topic[: -len("/sensor")]
        words = item.payload.split()
        if len(words) < 2:
            continue
        try:
            slot = int(words[0])
            channel = int(words[1])
        except ValueError:
            continue
        if (prefix, slot, channel) in inputs:
            kept.append(item)
    return kept


def sensor_queries_due(
    discovery: Discovery,
    asked: dict[tuple[str, int], datetime],
    now: datetime,
) -> list[Outbound]:
    """Ask online sensor slots for their input count.

    Args:
        discovery: Slot lines and sensor inventory replies.
        asked: When this process last asked each slot. Updated for every
            query this call returns. Entries for slots that are no longer
            waiting are removed, so a module that returns is asked at once.
            This dict is not the solenoid inventory clock.
        now: Comparison instant.

    Returns:
        One QoS-1 retain-false publish on ``prefix/sensor/connected``
        per slot that is Online Sensor, has no input count, and was last
        asked at least 180 seconds ago or never. The payload is the slot
        number. A count of 0 is an answer and is not asked again.
    """
    online = set(discovery.online_sensors())
    for key in list(asked):
        if key not in online or discovery.sensor_count(*key) is not None:
            del asked[key]
    outbounds: list[Outbound] = []
    for prefix, slot in discovery.online_sensors():
        if discovery.sensor_count(prefix, slot) is not None:
            continue
        last = asked.get((prefix, slot))
        if last is not None and now - last < _INVENTORY_INTERVAL:
            continue
        asked[(prefix, slot)] = now
        outbounds.append(Outbound(topic=f"{prefix}/sensor/connected", payload=str(slot)))
    return outbounds


def sensor_command(prefix: str, slot: int, channel: int, verb: str) -> Outbound:
    """Build one sensor on, off, or reset publish.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot, 1..4.
        channel: Sensor index, 1..16.
        verb: ``on``, ``off``, or ``reset``.

    Returns:
        A QoS-1 retain-false publish on ``prefix/sensor``.
    """
    return Outbound(
        topic=f"{prefix}/sensor",
        payload=format_sensor_command(slot, channel, verb),
    )


def sensor_read(prefix: str, slot: int, channel: int) -> Outbound:
    """Build one immediate sensor read.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot, 1..4.
        channel: Sensor index, 1..16.

    Returns:
        A QoS-1 retain-false publish on ``prefix/sensor/read``. The
        dashboard does not track the firmware queue of four.
    """
    return Outbound(
        topic=f"{prefix}/sensor/read",
        payload=format_sensor_read(slot, channel),
    )


def inventory_queries_due(
    discovery: Discovery,
    asked: dict[tuple[str, int], datetime],
    now: datetime,
) -> list[Outbound]:
    """Ask online solenoid slots for their output list.

    Args:
        discovery: Slot lines and inventory replies.
        asked: When this process last asked each slot. Updated for every
            query this call returns. Entries for slots that are no longer
            waiting are removed, so a module that returns is asked at once.
        now: Comparison instant.

    Returns:
        One QoS-1 retain-false publish on ``prefix/solenoid/connected``
        per slot that is Online Solenoid, has no inventory reply, and was
        last asked at least 180 seconds ago or never. The payload is the
        slot number. This is not a desired-state mask.
    """
    online = set(discovery.online_solenoids())
    for key in list(asked):
        if key not in online or discovery.inventory_known(*key):
            del asked[key]
    outbounds: list[Outbound] = []
    for prefix, slot in discovery.online_solenoids():
        if discovery.inventory_known(prefix, slot):
            continue
        last = asked.get((prefix, slot))
        if last is not None and now - last < _INVENTORY_INTERVAL:
            continue
        asked[(prefix, slot)] = now
        outbounds.append(Outbound(topic=solenoid_query_topic(prefix), payload=str(slot)))
    return outbounds


def cutoff_unprotected(
    discovery: Discovery,
    published: Sequence[Outbound],
) -> list[dict[str, int | str]]:
    """List online solenoid slots this pass did not publish.

    Args:
        discovery: Current slot lines.
        published: Solenoid outbounds about to be sent. Pump publishes
            are ignored.

    Returns:
        ``{"prefix", "slot"}`` rows. A sibling that was published is not
        included. These slots are not covered by the 15-minute cutoff
        while any other slot on the controller is still being heartbeated.
    """
    sent: set[tuple[str, int]] = set()
    for item in published:
        if not item.topic.endswith(SOLENOID_COMMAND_SUFFIX):
            continue
        prefix = item.topic[: -len(SOLENOID_COMMAND_SUFFIX)]
        slot_text = item.payload.split(" ", 1)[0]
        sent.add((prefix, int(slot_text)))
    return [
        {"prefix": prefix, "slot": slot}
        for prefix, slot in discovery.online_solenoids()
        if (prefix, slot) not in sent
    ]


def _set_online_sensor(poll: _SlotPoll, online: bool) -> None:
    """Remember whether the slot is an online sensor module.

    Args:
        poll: Poll memory for the slot.
        online: True when the latest line is Online Sensor.

    Leaving that state drops the input count and the cached sensor
    words, so the next visit commands on as soon as the count returns.
    Becoming online does not drop words restored for a slot that was
    already a sensor.
    """
    if poll.online_sensor and not online:
        poll.sensor_count = None
        poll.sensor_connected = None
        poll.sensor_payloads.clear()
    poll.online_sensor = online


def _ends_cycle(cycle: _Cycle, channel: int) -> bool:
    """Return whether this publish closes the open walk.

    Args:
        cycle: The open walk.
        channel: Channel index of the new publish.

    Returns:
        True when the new index is lower than the highest already seen,
        or when it is channel 1 and channel 1 was already published.
        The new publish itself belongs to the next walk.
    """
    if channel < cycle.max_index:
        return True
    return channel == 1 and 1 in cycle.touched


def _exact_count(channels: frozenset[int]) -> int | None:
    """Return N when the set is exactly ``{1..N}``.

    Args:
        channels: Channel indexes published as present in one walk.

    Returns:
        N, or None when the set is empty or has a gap.
    """
    if not channels:
        return None
    count = max(channels)
    if channels != frozenset(range(1, count + 1)):
        return None
    return count
