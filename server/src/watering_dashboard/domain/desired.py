"""Desired pump and solenoid bits.

A channel is on while a manual hold says so, or while a schedule that has
already been advanced wants it. A pump fault or a post-reset latch forces
that pump off. Callers pass the time in. ``schedule_tick`` advances the
phase before ``resolve_desired`` reads it.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from watering_dashboard.domain.subscriptions import valid_prefix

_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


@dataclass(frozen=True)
class ChannelId:
    """One solenoid output or one pump slot.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot, 1..4.
        kind: ``solenoid`` or ``pump``.
        channel: Solenoid index, 1..16. None for a pump.
    """

    prefix: str
    slot: int
    kind: str
    channel: int | None = None


@dataclass(frozen=True)
class ManualHold:
    """A manual on or off that sticks until a schedule edge clears it.

    Args:
        on: The held bit. False is a manual off.
    """

    on: bool


@dataclass
class _SolenoidRow:
    """Stored desired bit for one solenoid output."""

    on: bool
    manual_hold: bool
    updated_at: datetime


@dataclass
class _PumpRow:
    """Stored desired bit for one pump slot."""

    on: bool
    manual_hold: bool
    suppress_auto_on: bool
    updated_at: datetime


class DesiredState:
    """Stored on/off bits for solenoids and pumps.

    A manual command sets a hold. A schedule writes the bit without a hold.
    The repeater publishes ``on`` whether or not a hold is set.
    """

    def __init__(self) -> None:
        """Start with no stored bits."""
        self._solenoids: dict[tuple[str, int, int], _SolenoidRow] = {}
        self._pumps: dict[tuple[str, int], _PumpRow] = {}
        self._sensors: dict[tuple[str, int, int], datetime] = {}

    def set_solenoid_hold(
        self,
        prefix: str,
        slot: int,
        channel: int,
        on: bool,
        at: datetime,
    ) -> None:
        """Hold one solenoid on or off.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index, 1..16.
            on: Held bit.
            at: When the operator commanded it.
        """
        self._solenoids[(prefix, slot, channel)] = _SolenoidRow(
            on=on,
            manual_hold=True,
            updated_at=at,
        )

    def set_pump_hold(self, prefix: str, slot: int, on: bool, at: datetime) -> None:
        """Hold one pump on or off.

        An on command clears the post-reset latch. An off command does not.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            on: Held bit.
            at: When the operator commanded it.
        """
        previous = self._pumps.get((prefix, slot))
        suppress = False if on else (previous.suppress_auto_on if previous else False)
        self._pumps[(prefix, slot)] = _PumpRow(
            on=on,
            manual_hold=True,
            suppress_auto_on=suppress,
            updated_at=at,
        )

    def override_sensor_off(self, prefix: str, slot: int, channel: int, at: datetime) -> None:
        """Hold one sensor input off until the operator turns it on.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index, 1..16.
            at: When the operator commanded off.
        """
        self._sensors[(prefix, slot, channel)] = at

    def clear_sensor_override(self, prefix: str, slot: int, channel: int) -> None:
        """Forget a manual off so the input returns to default on.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index.
        """
        self._sensors.pop((prefix, slot, channel), None)

    def sensor_override_at(self, prefix: str, slot: int, channel: int) -> datetime | None:
        """Return when a sensor override was stored.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index.

        Returns:
            The command time, or None when that input is not held off.
        """
        return self._sensors.get((prefix, slot, channel))

    def sensor_overrides(self) -> set[tuple[str, int, int]]:
        """Return inputs held off.

        Returns:
            ``(prefix, slot, channel)`` triples. A missing input is
            default on and is not included.
        """
        return set(self._sensors)

    def hold_started(self, channel: ChannelId) -> datetime | None:
        """Return when a manual hold was commanded.

        The time stays at the command. A later tick that leaves the bit
        and the hold unchanged does not move it.

        Args:
            channel: Zone solenoid or pump.

        Returns:
            The stored command time, or None when that channel is not held.
        """
        if channel.kind == "solenoid" and channel.channel is not None:
            row = self._solenoids.get((channel.prefix, channel.slot, channel.channel))
            if row is None or not row.manual_hold:
                return None
            return row.updated_at
        if channel.kind == "pump":
            row = self._pumps.get((channel.prefix, channel.slot))
            if row is None or not row.manual_hold:
                return None
            return row.updated_at
        return None

    def clear_expired_sensors(
        self,
        at: datetime,
        seconds: int | None,
    ) -> tuple[tuple[str, int, int], ...]:
        """Drop sensor overrides that have reached the time limit.

        Args:
            at: Timezone-aware UTC instant.
            seconds: How long a held-off input lasts. None clears nothing.

        Returns:
            The inputs that were dropped, in stored order. The caller
            commands one on when its report is ``off``.
        """
        if seconds is None:
            return ()
        limit = timedelta(seconds=seconds)
        expired = [
            key
            for key, started in self._sensors.items()
            if at - started >= limit
        ]
        for key in expired:
            del self._sensors[key]
        return tuple(expired)

    def restore_sensor(
        self,
        prefix: str,
        slot: int,
        channel: int,
        updated_at: datetime,
    ) -> None:
        """Load one overridden-off sensor from the database.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index.
            updated_at: When the operator turned it off.
        """
        self._sensors[(prefix, slot, channel)] = updated_at

    def apply_reset(self, prefix: str, slot: int, at: datetime) -> None:
        """Latch a pump off after a fault reset.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            at: When the operator confirmed the reset.
        """
        self._pumps[(prefix, slot)] = _PumpRow(
            on=False,
            manual_hold=False,
            suppress_auto_on=True,
            updated_at=at,
        )

    def copy(self) -> DesiredState:
        """Return a detached copy of the stored bits.

        Returns:
            A new object. Later edits to either object stay separate.
        """
        other = DesiredState()
        other._solenoids = {
            key: _SolenoidRow(row.on, row.manual_hold, row.updated_at)
            for key, row in self._solenoids.items()
        }
        other._pumps = {
            key: _PumpRow(row.on, row.manual_hold, row.suppress_auto_on, row.updated_at)
            for key, row in self._pumps.items()
        }
        other._sensors = dict(self._sensors)
        return other

    def adopt(self, other: DesiredState) -> None:
        """Replace these bits with a copy of another object.

        Args:
            other: Desired bits to copy in.
        """
        copied = other.copy()
        self._solenoids = copied._solenoids
        self._pumps = copied._pumps
        self._sensors = copied._sensors

    def clear_solenoid(self, prefix: str, slot: int, channel: int) -> None:
        """Store one solenoid off with no manual hold.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index.
        """
        previous = self._solenoids.get((prefix, slot, channel))
        when = previous.updated_at if previous is not None else _EPOCH
        self._solenoids[(prefix, slot, channel)] = _SolenoidRow(
            on=False,
            manual_hold=False,
            updated_at=when,
        )

    def clear_pump(self, prefix: str, slot: int) -> None:
        """Store one pump off with no manual hold.

        The post-reset latch is left as it was.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        previous = self._pumps.get((prefix, slot))
        when = previous.updated_at if previous is not None else _EPOCH
        suppress = previous.suppress_auto_on if previous is not None else False
        self._pumps[(prefix, slot)] = _PumpRow(
            on=False,
            manual_hold=False,
            suppress_auto_on=suppress,
            updated_at=when,
        )

    def restore_solenoid(
        self,
        prefix: str,
        slot: int,
        channel: int,
        on: bool,
        manual_hold: bool,
        updated_at: datetime,
    ) -> None:
        """Load one solenoid row from the database.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index.
            on: Stored bit.
            manual_hold: Whether a manual hold is in force.
            updated_at: When the row was written.
        """
        self._solenoids[(prefix, slot, channel)] = _SolenoidRow(
            on=on,
            manual_hold=manual_hold,
            updated_at=updated_at,
        )

    def restore_pump(
        self,
        prefix: str,
        slot: int,
        on: bool,
        manual_hold: bool,
        suppress_auto_on: bool,
        updated_at: datetime,
    ) -> None:
        """Load one pump row from the database.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            on: Stored bit.
            manual_hold: Whether a manual hold is in force.
            suppress_auto_on: Post-reset latch.
            updated_at: When the row was written.
        """
        self._pumps[(prefix, slot)] = _PumpRow(
            on=on,
            manual_hold=manual_hold,
            suppress_auto_on=suppress_auto_on,
            updated_at=updated_at,
        )

    def forget_slot(self, prefix: str, slot: int) -> None:
        """Remove every desired row for a slot that is empty.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        self._solenoids = {
            key: row
            for key, row in self._solenoids.items()
            if key[0] != prefix or key[1] != slot
        }
        self._pumps.pop((prefix, slot), None)
        self._sensors = {
            key: when
            for key, when in self._sensors.items()
            if key[0] != prefix or key[1] != slot
        }

    def forget_other_kinds(self, prefix: str, slot: int, keep: str) -> None:
        """Remove desired rows for module kinds this slot is not.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            keep: ``sensor``, ``solenoid``, or ``pump``. A sensor drops
                both a solenoid hold and a pump hold. The matching kind
                stays, including a manual hold.
        """
        if keep != "solenoid":
            self._solenoids = {
                key: row
                for key, row in self._solenoids.items()
                if key[0] != prefix or key[1] != slot
            }
        if keep != "pump":
            self._pumps.pop((prefix, slot), None)
        if keep != "sensor":
            self._sensors = {
                key: when
                for key, when in self._sensors.items()
                if key[0] != prefix or key[1] != slot
            }

    def drop_prefix(self, prefix: str) -> None:
        """Forget desired bits for one controller.

        Args:
            prefix: Controller topic prefix.
        """
        self._solenoids = {
            key: row for key, row in self._solenoids.items() if key[0] != prefix
        }
        self._pumps = {
            key: row for key, row in self._pumps.items() if key[0] != prefix
        }
        self._sensors = {
            key: when for key, when in self._sensors.items() if key[0] != prefix
        }

    def solenoid_bits(self) -> dict[tuple[str, int, int], bool]:
        """Return solenoid bits that are on.

        Returns:
            Map of ``(prefix, slot, channel)`` to True. An off row is
            omitted so the repeater treats a missing output as off. A
            schedule-on row is included without a manual hold.
        """
        return {key: True for key, row in self._solenoids.items() if row.on}

    def pump_bits(self) -> dict[tuple[str, int], bool]:
        """Return pump bits that are on, before the fault and latch checks.

        Returns:
            Map of ``(prefix, slot)`` to True. The repeater still forces
            off on fault or when the latch is set. A schedule-on row is
            included without a manual hold.
        """
        return {key: True for key, row in self._pumps.items() if row.on}

    def manual_holds(self) -> dict[ChannelId, ManualHold]:
        """Return the manual holds still in force.

        Returns:
            Channel to the held bit. A schedule-on row without a hold is
            omitted.
        """
        found: dict[ChannelId, ManualHold] = {}
        for (prefix, slot, channel), row in self._solenoids.items():
            if row.manual_hold:
                found[ChannelId(prefix, slot, "solenoid", channel)] = ManualHold(row.on)
        for (prefix, slot), row in self._pumps.items():
            if row.manual_hold:
                found[ChannelId(prefix, slot, "pump")] = ManualHold(row.on)
        return found

    def suppress_auto_on(self) -> set[tuple[str, int]]:
        """Return pump slots latched off after reset.

        Returns:
            ``(prefix, slot)`` pairs whose heartbeats stay ``off``.
        """
        return {
            key for key, row in self._pumps.items() if row.suppress_auto_on
        }

    def solenoid_row(self, prefix: str, slot: int, channel: int) -> _SolenoidRow | None:
        """Return the stored solenoid row.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index.

        Returns:
            The row, or None when that output has never been stored.
        """
        return self._solenoids.get((prefix, slot, channel))

    def pump_row(self, prefix: str, slot: int) -> _PumpRow | None:
        """Return the stored pump row.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.

        Returns:
            The row, or None when the pump has never been commanded.
        """
        return self._pumps.get((prefix, slot))

    def snapshot_rows(self) -> list[dict]:
        """Return desired rows for the live document.

        Returns:
            Solenoid and pump rows sorted by prefix, slot, kind, and channel.
            ``on`` is the stored bit. ``manual_hold`` is whether a hold is set.
        """
        rows: list[dict] = []
        for (prefix, slot, channel), row in self._solenoids.items():
            rows.append(
                {
                    "prefix": prefix,
                    "slot": slot,
                    "kind": "solenoid",
                    "channel": channel,
                    "on": row.on,
                    "manual_hold": row.manual_hold,
                }
            )
        for (prefix, slot), row in self._pumps.items():
            rows.append(
                {
                    "prefix": prefix,
                    "slot": slot,
                    "kind": "pump",
                    "channel": None,
                    "on": row.on,
                    "manual_hold": row.manual_hold,
                }
            )
        for (prefix, slot, channel) in self._sensors:
            rows.append(
                {
                    "prefix": prefix,
                    "slot": slot,
                    "kind": "sensor",
                    "channel": channel,
                    "on": False,
                    "manual_hold": True,
                }
            )
        rows.sort(key=lambda item: (item["prefix"], item["slot"], item["kind"], item["channel"] or 0))
        return rows


def parse_zone_id(value: str) -> tuple[str, int, int] | None:
    """Parse a status-page zone id into a solenoid channel.

    Args:
        value: ``prefix:slot:channel``. The prefix cannot contain a colon.

    Returns:
        The prefix, slot, and channel, or None when the id is not that shape.
        Yard object ids arrive with the yard slice and are not accepted here.
    """
    parts = value.split(":")
    if len(parts) != 3:
        return None
    prefix, slot_text, channel_text = parts
    if not valid_prefix(prefix):
        return None
    if not slot_text.isdigit() or not channel_text.isdigit():
        return None
    slot = int(slot_text)
    channel = int(channel_text)
    if slot < 1 or slot > 4 or channel < 1 or channel > 16:
        return None
    return prefix, slot, channel


def parse_pump_id(value: str) -> tuple[str, int] | None:
    """Parse a status-page pump id into a pump slot.

    Args:
        value: ``prefix:slot``.

    Returns:
        The prefix and slot, or None when the id is not that shape.
    """
    parts = value.split(":")
    if len(parts) != 2:
        return None
    prefix, slot_text = parts
    if not valid_prefix(prefix) or not slot_text.isdigit():
        return None
    slot = int(slot_text)
    if slot < 1 or slot > 4:
        return None
    return prefix, slot


def resolve_desired(
    channels: list[ChannelId],
    schedules: list[object],
    holds: dict[ChannelId, ManualHold],
    reported: dict[ChannelId, str],
    suppress_auto_on: set[ChannelId],
    at: datetime,
    runtime: dict | None = None,
    tz: object | None = None,
) -> dict[ChannelId, bool]:
    """Resolve the desired bit for each channel at one instant.

    Args:
        channels: Solenoid and pump channels under consideration.
        schedules: Stored schedules. An empty list leaves only holds.
        holds: Manual holds still in force.
        reported: Latest payloads. Fault forces a pump bit off.
        suppress_auto_on: Post-reset latches.
        at: Timezone-aware UTC instant.
        runtime: Phase already advanced by ``schedule_tick``. None is idle.
        tz: Site timezone. The phase is already known.

    Returns:
        Desired on/off per channel. Does not publish.
    """
    from watering_dashboard.domain.schedule import resolve_desired as _resolve

    return _resolve(channels, schedules, holds, reported, suppress_auto_on, at, runtime, tz)
