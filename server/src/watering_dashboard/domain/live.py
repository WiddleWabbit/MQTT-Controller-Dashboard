"""In-memory reported state for the registered controllers.

Desired state, schedules, and solenoid counts are not kept here. This is
the watcher's cache of the last payload on each status topic.
"""

from __future__ import annotations

import threading
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from watering_dashboard.domain.codec import (
    DeviceTopic,
    PumpCycle,
    PumpNow,
    PumpTotals,
    SlotSnapshot,
    SolenoidCycle,
    SolenoidTotals,
    parse_controller_identity,
    parse_device_topic,
    parse_pump_cycle,
    parse_pump_fault,
    parse_pump_now,
    parse_pump_payload,
    parse_pump_totals,
    parse_sensor_fault_list,
    parse_sensor_inventory,
    parse_sensor_payload,
    parse_slot_line,
    parse_solenoid_cycle,
    parse_solenoid_fault_list,
    parse_solenoid_inventory,
    parse_solenoid_payload,
    parse_solenoid_totals,
)
from watering_dashboard.domain.subscriptions import matching_prefix

_STALE_AFTER = timedelta(seconds=180)
_EXPECTED_BASE = 0x10
_MODULE_CHANNEL = {"Sensor": "sensor", "Solenoid": "solenoid", "Pump": "pump"}


@dataclass
class _SlotRecord:
    """Last slot line for one motherboard slot."""

    state: str = "unseen"
    kind: str | None = None
    address: int | None = None
    type_id: int | None = None
    reason: str | None = None
    board: int | None = None
    firmware: int | None = None
    received_at: datetime | None = None


@dataclass
class _ChannelRecord:
    """Last channel payload under one slot."""

    kind: str
    channel: int | None
    payload: str
    received_at: datetime


@dataclass
class _PumpSample:
    """Latest now, cycle, and totals for one pump slot."""

    now: PumpNow | None = None
    now_at: datetime | None = None
    cycle: PumpCycle | None = None
    cycle_at: datetime | None = None
    totals: PumpTotals | None = None
    totals_at: datetime | None = None

    def present(self) -> bool:
        """Report whether any part has been stored.

        Returns:
            True when now, cycle, or totals is present.
        """
        return self.now is not None or self.cycle is not None or self.totals is not None


@dataclass
class _SolenoidSample:
    """Latest cycle and totals for one solenoid output."""

    cycle: SolenoidCycle | None = None
    cycle_at: datetime | None = None
    totals: SolenoidTotals | None = None
    totals_at: datetime | None = None

    def present(self) -> bool:
        """Report whether any part has been stored.

        Returns:
            True when cycle or totals is present.
        """
        return self.cycle is not None or self.totals is not None


def is_stale(received_at: datetime | None, now: datetime) -> bool:
    """Report whether a channel republish is overdue.

    Args:
        received_at: Last time this process handled a payload. None if unseen.
        now: Comparison instant.

    Returns:
        True when a payload has been seen and ``now - received_at`` is
        at least 180 seconds. Unseen is not stale; the UI calls it unseen.
    """
    if received_at is None:
        return False
    return now - received_at >= _STALE_AFTER


def online_channel_kind(state: str, kind: str | None) -> str | None:
    """Return the channel kind an online slot still accepts.

    Args:
        state: Slot state word.
        kind: Module word from an online line, such as ``Pump``.

    Returns:
        ``sensor``, ``solenoid``, or ``pump`` when the slot is online as
        that module. None while the slot is faulted, enumerating, or not
        yet identified, so the last report can stay. An empty slot is
        cleared by the caller and accepts nothing.
    """
    if state != "online" or kind is None:
        return None
    return _MODULE_CHANNEL.get(kind)


def expected_address(slot: int) -> int:
    """Return the I2C address the motherboard assigns to a slot.

    Args:
        slot: Motherboard slot, 1..4.

    Returns:
        ``0x10`` for slot 1 through ``0x13`` for slot 4.
    """
    return _EXPECTED_BASE + (slot - 1)


class LiveState:
    """Reported slots and channels for a fixed set of prefixes.

    The lock lets the MQTT task and a request handler share the cache.
    Callers pass the time in. This class does not read a clock.
    """

    def __init__(self, prefixes: Sequence[str]) -> None:
        """Remember the prefixes the watcher is allowed to show.

        Args:
            prefixes: Controller topic prefixes from config.
        """
        self._prefixes = tuple(prefixes)
        self._slots: dict[tuple[str, int], _SlotRecord] = {
            (prefix, slot): _SlotRecord()
            for prefix in self._prefixes
            for slot in range(1, 5)
        }
        self._channels: dict[tuple[str, int, str, int | None], _ChannelRecord] = {}
        self._reasons: dict[tuple[str, int, str, int | None], str] = {}
        self._samples: dict[tuple[str, int], _PumpSample] = {}
        self._solenoid_samples: dict[tuple[str, int, int], _SolenoidSample] = {}
        self._revisions: dict[str, tuple[int, int]] = {}
        self._view_refresh = False
        self._lock = threading.Lock()

    def prefixes(self) -> tuple[str, ...]:
        """Return the registered prefixes.

        Returns:
            Prefixes in registration order.
        """
        with self._lock:
            return self._prefixes

    def apply(self, topic: str, payload: str, received_at: datetime) -> bool:
        """Store one inbound status message.

        Args:
            topic: Full MQTT topic.
            payload: Raw payload text.
            received_at: When this process handled the message.

        Returns:
            True when reported status changed. Malformed channel or fault
            text, a topic outside the registered prefixes, and a
            non-status topic return False and leave the cache as it was.
            Pump ``now``, ``cycle``, and ``totals``, and solenoid
            ``cycle`` and ``totals``, return False even when the sample
            is stored, so the caller does not publish.
        """
        prefix = matching_prefix(self._prefixes, topic)
        if prefix is None:
            return False
        device = parse_device_topic(prefix, topic)
        if device is None:
            return False
        if device.kind == "inventory":
            text = payload.strip()
            if text == "unavailable":
                return True
            return parse_solenoid_inventory(payload) is not None
        if device.kind == "sensor_inventory":
            text = payload.strip()
            if text == "unavailable":
                return True
            return parse_sensor_inventory(payload) is not None
        with self._lock:
            if device.kind == "controller":
                return self._apply_controller(prefix, payload)
            if device.kind == "slot":
                return self._apply_slot(prefix, device, payload, received_at)
            if device.kind == "pump_fault":
                return self._apply_pump_fault(prefix, device, payload)
            if device.kind == "sensor_fault":
                return self._apply_sensor_fault(prefix, device, payload)
            if device.kind == "solenoid_fault":
                return self._apply_solenoid_fault(prefix, device, payload)
            if device.kind in ("pump_now", "pump_cycle", "pump_totals"):
                if self._apply_pump_info(prefix, device, payload, received_at):
                    self._view_refresh = True
                return False
            if device.kind in ("solenoid_cycle", "solenoid_totals"):
                if self._apply_solenoid_info(prefix, device, payload, received_at):
                    self._view_refresh = True
                return False
            return self._apply_channel(prefix, device, payload, received_at)

    def snapshot(self, now: datetime, mqtt_connected: bool) -> dict:
        """Build the live JSON document.

        Args:
            now: Instant used for the stale predicate.
            mqtt_connected: Whether the MQTT session is up.

        Returns:
            The watch snapshot. Slot rows are always four per prefix.
            Channel ``stale`` follows ``is_stale``. Slot rows have no stale flag.
            Desired state and cutoff alarms are empty in the watcher.
        """
        with self._lock:
            slots = [
                self._slot_view(prefix, slot, record)
                for (prefix, slot), record in sorted(self._slots.items())
            ]
            reported = [
                self._channel_view(key, record, now)
                for key, record in sorted(self._channels.items())
            ]
            revisions = [
                {"prefix": prefix, "board": board, "firmware": firmware}
                for prefix, (board, firmware) in sorted(self._revisions.items())
            ]
        return {
            "mqtt_connected": mqtt_connected,
            "prefixes": list(self._prefixes),
            "slots": slots,
            "reported": reported,
            "revisions": revisions,
            "desired": [],
            "active_schedule_ids": [],
            "cutoff_unprotected": [],
        }

    def take_view_refresh(self) -> bool:
        """Return whether a pump sample changed the snapshot.

        A true result is not a status change. The caller refreshes open
        pages and does not publish a command.

        Returns:
            True when a pump or solenoid sample was stored or cleared
            since the previous take.
        """
        with self._lock:
            ready = self._view_refresh
            self._view_refresh = False
            return ready

    def stale_ids(self, now: datetime) -> set[tuple[str, int, str, int | None]]:
        """List channel keys whose last payload is stale.

        Args:
            now: Instant used for the stale predicate.

        Returns:
            Keys of channels where ``is_stale`` is true. Unseen channels
            are absent. Slot lines are not included.
        """
        with self._lock:
            return {
                key
                for key, record in self._channels.items()
                if is_stale(record.received_at, now)
            }

    def replace_prefixes(self, prefixes: Sequence[str]) -> None:
        """Match the registered controllers, keeping rows that remain.

        Args:
            prefixes: Controller topic prefixes now stored.
        """
        with self._lock:
            wanted = tuple(prefixes)
            for prefix in wanted:
                if prefix not in self._prefixes:
                    for slot in range(1, 5):
                        self._slots.setdefault((prefix, slot), _SlotRecord())
            if any(prefix not in wanted for prefix in self._prefixes):
                self._slots = {
                    key: record
                    for key, record in self._slots.items()
                    if key[0] in wanted
                }
                self._channels = {
                    key: record
                    for key, record in self._channels.items()
                    if key[0] in wanted
                }
                self._reasons = {
                    key: reason
                    for key, reason in self._reasons.items()
                    if key[0] in wanted
                }
                self._samples = {
                    key: record
                    for key, record in self._samples.items()
                    if key[0] in wanted
                }
                self._revisions = {
                    prefix: revision
                    for prefix, revision in self._revisions.items()
                    if prefix in wanted
                }
            self._prefixes = wanted

    def add_prefix(self, prefix: str) -> None:
        """Add a controller and its four unseen slots.

        Args:
            prefix: Controller topic prefix. A duplicate is ignored.
        """
        with self._lock:
            if prefix in self._prefixes:
                return
            self._prefixes = tuple([*self._prefixes, prefix])
            for slot in range(1, 5):
                self._slots[(prefix, slot)] = _SlotRecord()

    def remove_prefix(self, prefix: str) -> None:
        """Drop a controller, its slots, and its channels.

        Args:
            prefix: Controller topic prefix.
        """
        with self._lock:
            self._prefixes = tuple(item for item in self._prefixes if item != prefix)
            self._slots = {
                key: record for key, record in self._slots.items() if key[0] != prefix
            }
            self._channels = {
                key: record
                for key, record in self._channels.items()
                if key[0] != prefix
            }
            self._reasons = {
                key: reason
                for key, reason in self._reasons.items()
                if key[0] != prefix
            }
            self._samples = {
                key: record
                for key, record in self._samples.items()
                if key[0] != prefix
            }

    def restore_slot(
        self,
        prefix: str,
        slot: int,
        state: str,
        kind: str | None,
        address: int | None,
        type_id: int | None,
        reason: str | None,
        received_at: datetime | None,
    ) -> None:
        """Load one persisted slot line.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot, 1..4.
            state: Stored slot state.
            kind: Stored module kind.
            address: Stored I2C address.
            type_id: Stored unsupported type.
            reason: Stored fault reason.
            received_at: When the line was handled. None if the row is empty.
        """
        with self._lock:
            if (prefix, slot) not in self._slots:
                return
            self._slots[(prefix, slot)] = _SlotRecord(
                state=state,
                kind=kind,
                address=address,
                type_id=type_id,
                reason=reason,
                received_at=received_at,
            )

    def restore_channel(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        payload: str,
        received_at: datetime,
        fault_reason: str | None = None,
    ) -> None:
        """Load one persisted channel payload.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None for a pump.
            payload: Canonical payload text.
            received_at: When the payload was handled.
            fault_reason: Stored reason word. None when the row has none.
                ``none`` is not a stored reason.
        """
        with self._lock:
            key = (prefix, slot, kind, channel)
            self._channels[key] = _ChannelRecord(
                kind=kind,
                channel=channel,
                payload=payload,
                received_at=received_at,
            )
            if fault_reason:
                self._reasons[key] = fault_reason
            else:
                self._reasons.pop(key, None)

    def restore_pump_sample(
        self,
        prefix: str,
        slot: int,
        now_payload: str | None,
        now_at: datetime | None,
        cycle_payload: str | None,
        cycle_at: datetime | None,
        totals_payload: str | None,
        totals_at: datetime | None,
    ) -> None:
        """Load the latest pump sample for one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            now_payload: Stored now text. None when that part is absent.
            now_at: When the now text was handled.
            cycle_payload: Stored cycle text. None when that part is absent.
            cycle_at: When the cycle text was handled.
            totals_payload: Stored totals text. None when that part is absent.
            totals_at: When the totals text was handled.
        """
        record = _PumpSample()
        if now_payload is not None and now_at is not None:
            parsed = parse_pump_now(now_payload)
            if parsed is not None:
                record.now = parsed
                record.now_at = now_at
        if cycle_payload is not None and cycle_at is not None:
            parsed_cycle = parse_pump_cycle(cycle_payload)
            if parsed_cycle is not None:
                record.cycle = parsed_cycle
                record.cycle_at = cycle_at
        if totals_payload is not None and totals_at is not None:
            parsed_totals = parse_pump_totals(totals_payload)
            if parsed_totals is not None:
                record.totals = parsed_totals
                record.totals_at = totals_at
        if not record.present():
            return
        with self._lock:
            if (prefix, slot) not in self._slots:
                return
            self._samples[(prefix, slot)] = record

    def restore_solenoid_sample(
        self,
        prefix: str,
        slot: int,
        channel: int,
        cycle_payload: str | None,
        cycle_at: datetime | None,
        totals_payload: str | None,
        totals_at: datetime | None,
    ) -> None:
        """Load the latest cycle and totals for one solenoid output.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index.
            cycle_payload: Stored cycle text. None when that part is absent.
            cycle_at: When the cycle text was handled.
            totals_payload: Stored totals text. None when that part is absent.
            totals_at: When the totals text was handled.
        """
        record = _SolenoidSample()
        if cycle_payload is not None and cycle_at is not None:
            parsed = parse_solenoid_cycle(cycle_payload)
            if parsed is not None:
                record.cycle = parsed
                record.cycle_at = cycle_at
        if totals_payload is not None and totals_at is not None:
            parsed_totals = parse_solenoid_totals(totals_payload)
            if parsed_totals is not None:
                record.totals = parsed_totals
                record.totals_at = totals_at
        if not record.present():
            return
        with self._lock:
            if (prefix, slot) not in self._slots:
                return
            self._solenoid_samples[(prefix, slot, channel)] = record

    def fault_reason(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
    ) -> str | None:
        """Return the stored fault reason for one channel.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None for a pump.

        Returns:
            The firmware reason word, or None when that channel has no
            reason. ``none`` is stored as None.
        """
        with self._lock:
            return self._reasons.get((prefix, slot, kind, channel))

    def _apply_slot(
        self,
        prefix: str,
        device: DeviceTopic,
        payload: str,
        received_at: datetime,
    ) -> bool:
        """Store a slot line.

        Args:
            prefix: Matched controller prefix.
            device: Parsed slot topic.
            payload: Raw slot text.
            received_at: When this process handled the message.

        Returns:
            True. Unrecognised text is stored as ``unknown`` rather than dropped.
        """
        parsed: SlotSnapshot = parse_slot_line(payload)
        self._slots[(prefix, device.slot)] = _SlotRecord(
            state=parsed.state,
            kind=parsed.kind,
            address=parsed.address,
            type_id=parsed.type_id,
            reason=parsed.reason,
            board=parsed.board,
            firmware=parsed.firmware,
            received_at=received_at,
        )
        if parsed.state == "empty":
            self._drop_all_unlocked(prefix, device.slot)
            return True
        keep = online_channel_kind(parsed.state, parsed.kind)
        if keep is not None:
            self._drop_other_unlocked(prefix, device.slot, keep)
        return True

    def _apply_controller(self, prefix: str, payload: str) -> bool:
        """Store one controller identity line.

        Args:
            prefix: Matched controller prefix.
            payload: Raw ``board N firmware N`` text.

        Returns:
            True when the stored revisions change. A malformed payload
            leaves the previous revisions in place.
        """
        parsed = parse_controller_identity(payload)
        if parsed is None:
            return False
        if self._revisions.get(prefix) == parsed:
            return False
        self._revisions[prefix] = parsed
        return True

    def _apply_channel(
        self,
        prefix: str,
        device: DeviceTopic,
        payload: str,
        received_at: datetime,
    ) -> bool:
        """Store a sensor, solenoid, or pump payload.

        Args:
            prefix: Matched controller prefix.
            device: Parsed channel topic.
            payload: Raw channel text.
            received_at: When this process handled the message.

        Returns:
            True when the payload was stored, or when a channel of the
            wrong module was removed. Malformed text returns False and
            leaves the previous record in place. A channel whose kind is
            not the online module is not stored. An empty slot stores
            nothing and drops a replay of that channel.
        """
        text = _channel_text(device.kind, payload)
        if text is None:
            return False
        key = (prefix, device.slot, device.kind, device.channel)
        if self._is_empty(prefix, device.slot) or (
            self._keep_kind(prefix, device.slot) not in (None, device.kind)
        ):
            if device.kind == "pump":
                self._drop_sample_unlocked(prefix, device.slot)
            if device.kind == "solenoid":
                self._drop_solenoid_samples_unlocked(prefix, device.slot, None)
            return self._forget_channel(key)
        self._channels[key] = _ChannelRecord(
            kind=device.kind,
            channel=device.channel,
            payload=text,
            received_at=received_at,
        )
        if text != "fault":
            self._reasons.pop(key, None)
        return True

    def _apply_pump_fault(self, prefix: str, device: DeviceTopic, payload: str) -> bool:
        """Store or clear one pump's fault reason.

        Args:
            prefix: Matched controller prefix.
            device: Parsed pump-fault topic.
            payload: Raw fault text.

        Returns:
            True when the stored reason changed. Malformed text returns
            False. A reason for an empty slot, or for a slot that is
            online as another module, is dropped and not stored.
        """
        reason = parse_pump_fault(payload)
        if reason is None:
            return False
        key = (prefix, device.slot, "pump", None)
        if reason == "none" or not self._accepts(prefix, device.slot, "pump"):
            return self._set_reason(key, None)
        return self._set_reason(key, reason)

    def _apply_sensor_fault(self, prefix: str, device: DeviceTopic, payload: str) -> bool:
        """Store or clear the fault reason of each input on one slot.

        Args:
            prefix: Matched controller prefix.
            device: Parsed sensor-fault topic.
            payload: Raw fault-list text.

        Returns:
            True when any stored reason changed. Malformed text returns
            False and leaves the previous list. ``unavailable``, a count
            of 0, and a list for a slot that is not a sensor clear the
            stored sensor reasons.
        """
        report = parse_sensor_fault_list(payload)
        if report is None:
            return False
        if (
            report.clear
            or not report.reasons
            or not self._accepts(prefix, device.slot, "sensor")
        ):
            return self._clear_reasons(prefix, device.slot, "sensor")
        changed = False
        for offset, word in enumerate(report.reasons):
            stored = None if word == "none" else word
            key = (prefix, device.slot, "sensor", offset + 1)
            changed = self._set_reason(key, stored) or changed
        return self._clear_reasons_above(
            prefix, device.slot, "sensor", len(report.reasons)
        ) or changed

    def _apply_solenoid_fault(self, prefix: str, device: DeviceTopic, payload: str) -> bool:
        """Store or clear the fault reason of each output on one slot.

        Args:
            prefix: Matched controller prefix.
            device: Parsed solenoid-fault topic.
            payload: Raw fault-list text.

        Returns:
            True when any stored reason changed. Malformed text returns
            False and leaves the previous list. A count of 0, and a list
            for a slot that is not a solenoid, clear the stored solenoid
            reasons.
        """
        report = parse_solenoid_fault_list(payload)
        if report is None:
            return False
        if not report.reasons or not self._accepts(prefix, device.slot, "solenoid"):
            return self._clear_reasons(prefix, device.slot, "solenoid")
        changed = False
        for offset, word in enumerate(report.reasons):
            stored = None if word == "none" else word
            key = (prefix, device.slot, "solenoid", offset + 1)
            changed = self._set_reason(key, stored) or changed
        return self._clear_reasons_above(
            prefix, device.slot, "solenoid", len(report.reasons)
        ) or changed

    def online_modules(self) -> list[tuple[str, int, str]]:
        """List slots that are online as a known module.

        Returns:
            ``(prefix, slot, channel kind)`` for each online Sensor,
            Solenoid, or Pump. Empty and faulted slots are absent.
        """
        with self._lock:
            found: list[tuple[str, int, str]] = []
            for (prefix, slot), record in self._slots.items():
                keep = online_channel_kind(record.state, record.kind)
                if keep is not None:
                    found.append((prefix, slot, keep))
            return sorted(found)

    def empty_slots(self) -> list[tuple[str, int]]:
        """List slots whose latest line is empty.

        Returns:
            ``(prefix, slot)`` pairs in prefix then slot order.
        """
        with self._lock:
            return sorted(
                (prefix, slot)
                for (prefix, slot), record in self._slots.items()
                if record.state == "empty"
            )

    def drop_all_channels(self, prefix: str, slot: int) -> None:
        """Remove every cached channel on one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        with self._lock:
            self._drop_all_unlocked(prefix, slot)

    def drop_other_channels(self, prefix: str, slot: int, keep: str) -> None:
        """Remove cached channels that belong to a different module.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            keep: ``sensor``, ``solenoid``, or ``pump``.
        """
        with self._lock:
            self._drop_other_unlocked(prefix, slot, keep)

    def keeps_channel(self, prefix: str, slot: int, kind: str) -> bool:
        """Report whether a channel kind still belongs in this slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.

        Returns:
            False when the slot is empty, or online as a different
            module. True when the kinds match, or when the slot is not
            online as a known module and is not empty.
        """
        with self._lock:
            if self._is_empty(prefix, slot):
                return False
            keep = self._keep_kind(prefix, slot)
            return keep is None or keep == kind

    def _is_empty(self, prefix: str, slot: int) -> bool:
        """Report whether this slot's latest line is empty.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.

        Returns:
            True when the stored state is ``empty``. The caller holds
            the lock.
        """
        record = self._slots.get((prefix, slot))
        return record is not None and record.state == "empty"

    def _drop_all_unlocked(self, prefix: str, slot: int) -> None:
        """Remove every channel on one slot. The caller holds the lock.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        self._channels = {
            key: record
            for key, record in self._channels.items()
            if key[0] != prefix or key[1] != slot
        }
        self._drop_sample_unlocked(prefix, slot)
        self._drop_solenoid_samples_unlocked(prefix, slot, None)
        self._clear_reasons(prefix, slot, None)

    def _keep_kind(self, prefix: str, slot: int) -> str | None:
        """Return the channel kind this slot accepts, if it is online.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.

        Returns:
            The channel kind, or None when the slot does not name a module.
        """
        record = self._slots.get((prefix, slot))
        if record is None:
            return None
        return online_channel_kind(record.state, record.kind)

    def _drop_other_unlocked(self, prefix: str, slot: int, keep: str) -> None:
        """Remove other kinds. The caller holds the lock.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            keep: Channel kind that stays.
        """
        self._channels = {
            key: record
            for key, record in self._channels.items()
            if key[0] != prefix or key[1] != slot or key[2] == keep
        }
        self._reasons = {
            key: reason
            for key, reason in self._reasons.items()
            if key[0] != prefix or key[1] != slot or key[2] == keep
        }
        if keep != "pump":
            self._drop_sample_unlocked(prefix, slot)
        if keep != "solenoid":
            self._drop_solenoid_samples_unlocked(prefix, slot, None)

    def _accepts(self, prefix: str, slot: int, kind: str) -> bool:
        """Report whether this slot can keep a reason for that kind.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.

        Returns:
            False when the slot is empty, or online as a different
            module. True when the kinds match, or when the slot is not
            online as a known module and is not empty. The caller holds
            the lock.
        """
        if self._is_empty(prefix, slot):
            return False
        keep = self._keep_kind(prefix, slot)
        return keep is None or keep == kind

    def _forget_channel(self, key: tuple[str, int, str, int | None]) -> bool:
        """Drop one channel and its reason.

        Args:
            key: Prefix, slot, kind, and channel index.

        Returns:
            True when a channel or a reason was stored. The caller holds
            the lock.
        """
        removed = self._channels.pop(key, None) is not None
        cleared = self._reasons.pop(key, None) is not None
        return removed or cleared

    def _set_reason(self, key: tuple[str, int, str, int | None], reason: str | None) -> bool:
        """Store or clear one reason.

        Args:
            key: Prefix, slot, kind, and channel index.
            reason: Firmware word. None clears it.

        Returns:
            True when the stored word changed. The caller holds the lock.
        """
        if reason is None:
            return self._reasons.pop(key, None) is not None
        if self._reasons.get(key) == reason:
            return False
        self._reasons[key] = reason
        return True

    def _clear_reasons(self, prefix: str, slot: int, kind: str | None) -> bool:
        """Drop reasons on one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Channel kind. None drops every kind on the slot.

        Returns:
            True when at least one reason was stored. The caller holds
            the lock.
        """
        keys = [
            key
            for key in self._reasons
            if _channel_key_matches(key, prefix, slot, kind)
        ]
        for key in keys:
            del self._reasons[key]
        return bool(keys)

    def _clear_reasons_above(self, prefix: str, slot: int, kind: str, count: int) -> bool:
        """Drop reasons whose channel index is above a count.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Channel kind.
            count: Highest channel index that stays. 0 drops every index.

        Returns:
            True when at least one reason was stored. The caller holds
            the lock.
        """
        keys = [
            key
            for key in self._reasons
            if _channel_key_matches(key, prefix, slot, kind)
            and isinstance(key[3], int)
            and key[3] > count
        ]
        for key in keys:
            del self._reasons[key]
        return bool(keys)

    def _slot_view(self, prefix: str, slot: int, record: _SlotRecord) -> dict:
        """Shape one slot for the JSON snapshot.

        Args:
            prefix: Controller prefix.
            slot: Motherboard slot.
            record: Cached slot line.

        Returns:
            A slot object. ``address_warning`` is true when an online or
            unsupported line names an address other than ``0x10 + slot - 1``.
        """
        warning = (
            record.address is not None and record.address != expected_address(slot)
        )
        return {
            "prefix": prefix,
            "slot": slot,
            "state": record.state,
            "kind": record.kind,
            "address": None if record.address is None else f"0x{record.address:02x}",
            "type_id": None if record.type_id is None else f"0x{record.type_id:04x}",
            "reason": record.reason,
            "board": record.board,
            "firmware": record.firmware,
            "received_at": _millis(record.received_at),
            "address_warning": warning,
        }

    def _channel_view(
        self,
        key: tuple[str, int, str, int | None],
        record: _ChannelRecord,
        now: datetime,
    ) -> dict:
        """Shape one channel for the JSON snapshot.

        Args:
            key: Prefix, slot, kind, and channel index.
            record: Cached payload.
            now: Instant used for the stale predicate.

        Returns:
            A reported-channel object.
        """
        prefix, slot, kind, channel = key
        view = {
            "prefix": prefix,
            "slot": slot,
            "kind": kind,
            "channel": channel,
            "payload": record.payload,
            "received_at": _millis(record.received_at),
            "stale": is_stale(record.received_at, now),
            "fault_reason": self._reasons.get(key),
        }
        if kind == "pump":
            stats = self._stats_view(prefix, slot, now)
            if stats is not None:
                view["stats"] = stats
        elif kind == "solenoid" and channel is not None:
            stats = self._solenoid_stats_view(prefix, slot, channel, now)
            if stats is not None:
                view["stats"] = stats
        return view

    def _apply_pump_info(
        self,
        prefix: str,
        device: DeviceTopic,
        payload: str,
        received_at: datetime,
    ) -> bool:
        """Store one pump now, cycle, or totals record.

        Args:
            prefix: Matched controller prefix.
            device: Parsed pump-sample topic.
            payload: Raw sample text.
            received_at: When this process handled the message.

        Returns:
            True when the sample was stored or an old sample was dropped.
            Malformed text returns False. A sample for an empty slot, or
            for a slot online as another module, is dropped. The caller
            holds the lock. This is not a status change.
        """
        parsed = _pump_info(device.kind, payload)
        if parsed is None:
            return False
        if not self._accepts(prefix, device.slot, "pump"):
            return self._drop_sample_unlocked(prefix, device.slot)
        record = self._samples.get((prefix, device.slot))
        if record is None:
            record = _PumpSample()
            self._samples[(prefix, device.slot)] = record
        if isinstance(parsed, PumpNow):
            record.now = parsed
            record.now_at = received_at
        elif isinstance(parsed, PumpCycle):
            record.cycle = parsed
            record.cycle_at = received_at
        else:
            record.totals = parsed
            record.totals_at = received_at
        return True

    def _drop_sample_unlocked(self, prefix: str, slot: int) -> bool:
        """Drop the pump sample on one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.

        Returns:
            True when a sample was stored. The caller holds the lock.
        """
        return self._samples.pop((prefix, slot), None) is not None

    def _apply_solenoid_info(
        self,
        prefix: str,
        device: DeviceTopic,
        payload: str,
        received_at: datetime,
    ) -> bool:
        """Store one solenoid cycle or totals record.

        Args:
            prefix: Matched controller prefix.
            device: Parsed solenoid-sample topic.
            payload: Raw sample text.
            received_at: When this process handled the message.

        Returns:
            True when the sample was stored or an old sample was dropped.
            Malformed text returns False. A sample for an empty slot, or
            for a slot online as another module, is dropped. The caller
            holds the lock. This is not a status change.
        """
        if device.channel is None:
            return False
        parsed = _solenoid_info(device.kind, payload)
        if parsed is None:
            return False
        if not self._accepts(prefix, device.slot, "solenoid"):
            return self._drop_solenoid_samples_unlocked(prefix, device.slot, None)
        key = (prefix, device.slot, device.channel)
        record = self._solenoid_samples.get(key)
        if record is None:
            record = _SolenoidSample()
            self._solenoid_samples[key] = record
        if isinstance(parsed, SolenoidCycle):
            record.cycle = parsed
            record.cycle_at = received_at
        else:
            record.totals = parsed
            record.totals_at = received_at
        return True

    def _drop_solenoid_samples_unlocked(
        self,
        prefix: str,
        slot: int,
        channel: int | None,
    ) -> bool:
        """Drop solenoid samples on one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: One output, or None for every output on the slot.

        Returns:
            True when a sample was stored. The caller holds the lock.
        """
        if channel is not None:
            return self._solenoid_samples.pop((prefix, slot, channel), None) is not None
        keys = [
            key
            for key in self._solenoid_samples
            if key[0] == prefix and key[1] == slot
        ]
        for key in keys:
            del self._solenoid_samples[key]
        return bool(keys)

    def _solenoid_stats_view(
        self,
        prefix: str,
        slot: int,
        channel: int,
        now: datetime,
    ) -> dict | None:
        """Shape one solenoid sample for the JSON snapshot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index.
            now: Instant used for the stale predicate.

        Returns:
            The sample, or None when this output has none. A missing part
            is omitted. ``stale`` follows the newest part and the same
            180 second window as a channel. The caller holds the lock.
        """
        record = self._solenoid_samples.get((prefix, slot, channel))
        if record is None or not record.present():
            return None
        body: dict[str, object] = {}
        times: list[datetime] = []
        if record.cycle is not None and record.cycle_at is not None:
            body["cycle"] = {
                "phase": record.cycle.phase,
                "average_hold_milliamps": record.cycle.average_hold_milliamps,
                "average_ripple_milliamps": record.cycle.average_ripple_milliamps,
                "falls": record.cycle.falls,
                "minimum_milliamps": record.cycle.minimum_milliamps,
                "maximum_milliamps": record.cycle.maximum_milliamps,
                "average_drop_milliamps": record.cycle.average_drop_milliamps,
                "seconds": record.cycle.seconds,
                "received_at": _millis(record.cycle_at),
            }
            times.append(record.cycle_at)
        if record.totals is not None and record.totals_at is not None:
            body["totals"] = {
                "holds": record.totals.holds,
                "seconds": record.totals.seconds,
                "falls": record.totals.falls,
                "average_drop_milliamps": record.totals.average_drop_milliamps,
                "average_hold_milliamps": record.totals.average_hold_milliamps,
                "received_at": _millis(record.totals_at),
            }
            times.append(record.totals_at)
        body["stale"] = is_stale(max(times), now) if times else False
        return body

    def _stats_view(self, prefix: str, slot: int, now: datetime) -> dict | None:
        """Shape one pump sample for the JSON snapshot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            now: Instant used for the stale predicate.

        Returns:
            The sample, or None when this slot has none. A missing part
            is omitted. ``stale`` follows the newest part and the same
            180 second window as a channel. The caller holds the lock.
        """
        record = self._samples.get((prefix, slot))
        if record is None or not record.present():
            return None
        body: dict[str, object] = {}
        times: list[datetime] = []
        if record.now is not None and record.now_at is not None:
            body["now"] = {
                "phase": record.now.phase,
                "power_good": record.now.power_good,
                "enabled": record.now.enabled,
                "cycled": record.now.cycled,
                "millivolts": record.now.millivolts,
                "milliamps": record.now.milliamps,
                "run_seconds": record.now.run_seconds,
                "received_at": _millis(record.now_at),
            }
            times.append(record.now_at)
        if record.cycle is not None and record.cycle_at is not None:
            body["cycle"] = {
                "peak_millivolts": record.cycle.peak_millivolts,
                "minimum_millivolts": record.cycle.minimum_millivolts,
                "peak_milliamps": record.cycle.peak_milliamps,
                "average_millivolts": record.cycle.average_millivolts,
                "average_milliamps": record.cycle.average_milliamps,
                "soft_start_ms": record.cycle.soft_start_ms,
                "power_good_ms": record.cycle.power_good_ms,
                "run_seconds": record.cycle.run_seconds,
                "received_at": _millis(record.cycle_at),
            }
            times.append(record.cycle_at)
        if record.totals is not None and record.totals_at is not None:
            body["totals"] = {
                "cycles": record.totals.cycles,
                "seconds": record.totals.seconds,
                "peak_millivolts": record.totals.peak_millivolts,
                "peak_milliamps": record.totals.peak_milliamps,
                "failed_starts": record.totals.failed_starts,
                "last_run_seconds": record.totals.last_run_seconds,
                "received_at": _millis(record.totals_at),
            }
            times.append(record.totals_at)
        body["stale"] = is_stale(max(times), now) if times else False
        return body


def _channel_key_matches(
    key: tuple[str, int, str, int | None],
    prefix: str,
    slot: int,
    kind: str | None,
) -> bool:
    """Report whether a reason key belongs to one slot and kind.

    Args:
        key: Prefix, slot, kind, and channel index.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        kind: Channel kind to match. None matches every kind on the slot.

    Returns:
        True when the key is on that slot and, when given, that kind.
    """
    if key[0] != prefix or key[1] != slot:
        return False
    return kind is None or key[2] == kind


def _solenoid_info(kind: str, payload: str) -> SolenoidCycle | SolenoidTotals | None:
    """Parse one solenoid sample payload.

    Args:
        kind: ``solenoid_cycle`` or ``solenoid_totals``.
        payload: Raw MQTT text.

    Returns:
        The sample, or None when the text is not that record.
    """
    if kind == "solenoid_cycle":
        return parse_solenoid_cycle(payload)
    if kind == "solenoid_totals":
        return parse_solenoid_totals(payload)
    return None


def _pump_info(kind: str, payload: str) -> PumpNow | PumpCycle | PumpTotals | None:
    """Parse one pump sample payload.

    Args:
        kind: ``pump_now``, ``pump_cycle``, or ``pump_totals``.
        payload: Raw MQTT text.

    Returns:
        The sample, or None when the text is not that record.
    """
    if kind == "pump_now":
        return parse_pump_now(payload)
    if kind == "pump_cycle":
        return parse_pump_cycle(payload)
    if kind == "pump_totals":
        return parse_pump_totals(payload)
    return None


def _channel_text(kind: str, payload: str) -> str | None:
    """Parse a channel payload into the text the page shows.

    Args:
        kind: ``sensor``, ``solenoid``, or ``pump``.
        payload: Raw MQTT text.

    Returns:
        Canonical payload text, or None when the firmware would ignore it.
        A connected sensor is ``connected <value>``.
    """
    if kind == "sensor":
        sample = parse_sensor_payload(payload)
        if sample is None:
            return None
        if sample.status == "connected":
            return f"connected {sample.value}"
        return sample.status
    if kind == "solenoid":
        return parse_solenoid_payload(payload)
    if kind == "pump":
        return parse_pump_payload(payload)
    return None


def _millis(instant: datetime | None) -> int | None:
    """Convert an instant to unix milliseconds.

    Args:
        instant: Aware or naive datetime. None stays None.

    Returns:
        Whole milliseconds since the unix epoch, or None.
    """
    if instant is None:
        return None
    return int(instant.timestamp() * 1000)
