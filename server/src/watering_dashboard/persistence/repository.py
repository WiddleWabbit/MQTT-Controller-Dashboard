"""SQLite rows for commands and the yard.

Version 1 is the operator, sessions, controllers, the hardware cache, and
desired bits. Version 2 adds the layout and the binding set. Version 3
adds the site, the schedules, and the schedule runtime. Version 4 adds
history series and samples. Version 5 adds a schedule colour. Version 6
adds a controller display name and the MQTT message log. Version 7 adds
``desired_sensor``, one row per input held off. Version 8 adds
``channel_cache.fault_reason``. Version 9 adds the command repeat and
the override limit on ``site``. Version 10 adds the weather switches
on ``site`` and the forecast row. Version 11 adds the yard rain
minimum. Version 12 stores every sensor, pump, and solenoid report,
finished runs, and the history and MQTT retention settings.
Version 13 stores a controller identity line with no slot.
Version 14 stores the latest pump now, cycle, and totals sample.
Version 15 stores each accepted forecast. Version 16 stores
``schedule.rain_window``. Version 17 stores ``schedule.anchor`` and
``schedule.sun_offset_minutes``. Version 18 stores the latest solenoid
cycle and totals sample, and solenoid state id 5 ``fault``.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timezone

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.device_state import (
    pump_state,
    pump_text,
    sensor_state,
    sensor_text,
    solenoid_state,
    solenoid_text,
)
from watering_dashboard.domain.history import SamplePoint
from watering_dashboard.domain.retention import mqtt_cutoff
from watering_dashboard.domain.runs import FinishedRun, outcome_code, outcome_name
from watering_dashboard.domain.schedule import (
    Schedule,
    ScheduleRuntime,
    Site,
    days_to_mask,
    mask_to_days,
)
from watering_dashboard.domain.weather import (
    DayPoint,
    Forecast,
    HourPoint,
    StoredWeather,
)
from watering_dashboard.domain.yard import YardLayout, layout_blob, layout_from_blob
from watering_dashboard.persistence.migrations import (
    migrate_to_2,
    migrate_to_3,
    migrate_to_4,
    migrate_to_5,
    migrate_to_6,
    migrate_to_7,
    migrate_to_8,
    migrate_to_9,
    migrate_to_10,
    migrate_to_11,
    migrate_to_12,
    migrate_to_13,
    migrate_to_14,
    migrate_to_15,
    migrate_to_16,
    migrate_to_17,
    migrate_to_18,
)

_SCHEMA = """
CREATE TABLE schema_version (
    version INTEGER NOT NULL
);
CREATE TABLE operator (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE session (
    token_hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE TABLE controller (
    prefix TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
);
CREATE TABLE slot_cache (
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    state TEXT NOT NULL,
    kind TEXT,
    address INTEGER,
    type_id INTEGER,
    reason TEXT,
    received_at INTEGER,
    PRIMARY KEY (prefix, slot)
);
CREATE TABLE channel_cache (
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    kind TEXT NOT NULL,
    channel INTEGER NOT NULL,
    payload TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (prefix, slot, kind, channel)
);
CREATE TABLE desired_solenoid (
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    channel INTEGER NOT NULL,
    "on" INTEGER NOT NULL,
    manual_hold INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (prefix, slot, channel)
);
CREATE TABLE desired_pump (
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    "on" INTEGER NOT NULL,
    manual_hold INTEGER NOT NULL,
    suppress_auto_on INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (prefix, slot)
);
"""


@dataclass(frozen=True)
class SlotRow:
    """One stored slot line.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        state: Slot state word.
        kind: Module kind, or None.
        address: I2C address, or None.
        type_id: Unsupported type, or None.
        reason: Fault reason, or None.
        received_at: When the line was handled, or None.
    """

    prefix: str
    slot: int
    state: str
    kind: str | None
    address: int | None
    type_id: int | None
    reason: str | None
    received_at: datetime | None


@dataclass(frozen=True)
class ChannelRow:
    """One stored channel payload.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        kind: ``sensor``, ``solenoid``, or ``pump``.
        channel: Channel index. None for a pump.
        payload: Canonical text.
        received_at: When the payload was handled.
        fault_reason: Firmware reason word, or None.
    """

    prefix: str
    slot: int
    kind: str
    channel: int | None
    payload: str
    received_at: datetime
    fault_reason: str | None = None


@dataclass(frozen=True)
class PumpSampleRow:
    """Latest pump now, cycle, and totals for one slot.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        now_payload: Stored now text, or None.
        now_at: When that text was handled, or None.
        cycle_payload: Stored cycle text, or None.
        cycle_at: When that text was handled, or None.
        totals_payload: Stored totals text, or None.
        totals_at: When that text was handled, or None.
    """

    prefix: str
    slot: int
    now_payload: str | None
    now_at: datetime | None
    cycle_payload: str | None
    cycle_at: datetime | None
    totals_payload: str | None
    totals_at: datetime | None


@dataclass(frozen=True)
class SolenoidSampleRow:
    """Latest cycle and totals for one solenoid output.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Solenoid index.
        cycle_payload: Stored cycle text, or None.
        cycle_at: When that text was handled, or None.
        totals_payload: Stored totals text, or None.
        totals_at: When that text was handled, or None.
    """

    prefix: str
    slot: int
    channel: int
    cycle_payload: str | None
    cycle_at: datetime | None
    totals_payload: str | None
    totals_at: datetime | None


@dataclass(frozen=True)
class SolenoidDesiredRow:
    """One stored solenoid bit.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Solenoid index.
        on: Stored bit.
        manual_hold: Whether a hold is set.
        updated_at: When the row was written.
    """

    prefix: str
    slot: int
    channel: int
    on: bool
    manual_hold: bool
    updated_at: datetime


@dataclass(frozen=True)
class SensorDesiredRow:
    """One sensor input held off.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Sensor index.
        updated_at: When the operator turned it off.
    """

    prefix: str
    slot: int
    channel: int
    updated_at: datetime


@dataclass(frozen=True)
class PumpDesiredRow:
    """One stored pump bit.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        on: Stored bit.
        manual_hold: Whether a hold is set.
        suppress_auto_on: Post-reset latch.
        updated_at: When the row was written.
    """

    prefix: str
    slot: int
    on: bool
    manual_hold: bool
    suppress_auto_on: bool
    updated_at: datetime


@dataclass(frozen=True)
class MqttLogRow:
    """One stored MQTT line.

    Args:
        prefix: Controller topic prefix.
        slot: Motherboard slot, or None for the controller identity line.
        direction: ``in`` or ``out``.
        topic: Full topic.
        payload: Payload text.
        object_id: Yard object linked to the channel then, or None.
        received_at: When the message was handled.
    """

    prefix: str
    slot: int | None
    direction: str
    topic: str
    payload: str
    object_id: str | None
    received_at: datetime


_SAMPLE_COLUMNS = {
    "now": ("now_payload", "now_at"),
    "cycle": ("cycle_payload", "cycle_at"),
    "totals": ("totals_payload", "totals_at"),
}
_SOLENOID_SAMPLE_COLUMNS = {
    "cycle": ("cycle_payload", "cycle_at"),
    "totals": ("totals_payload", "totals_at"),
}


class Repository:
    """Synchronous reads and writes on one connection.

    Callers stay on the asyncio thread and do not await while a write is
    in progress. The connection is not used from a worker thread.
    """

    def __init__(self, connection: sqlite3.Connection) -> None:
        """Store the open connection.

        Args:
            connection: Dashboard database. The caller closes it.
        """
        self._connection = connection

    def migrate(self) -> int:
        """Create version 1, then advance through history.

        Returns:
            The schema version stored after this call.

        Raises:
            RuntimeError: The file is newer than this process understands.
        """
        row = self._connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'"
        ).fetchone()
        if row is None:
            self._connection.executescript(_SCHEMA)
            self._connection.execute("INSERT INTO schema_version (version) VALUES (1)")
            self._connection.commit()
        version_row = self._connection.execute("SELECT version FROM schema_version").fetchone()
        if version_row is None:
            raise RuntimeError("unsupported schema version: None")
        version = int(version_row["version"])
        if version > 18:
            raise RuntimeError(f"unsupported schema version: {version}")
        if version < 2:
            migrate_to_2(self._connection)
        if version < 3:
            migrate_to_3(self._connection)
        if version < 4:
            migrate_to_4(self._connection)
        if version < 5:
            migrate_to_5(self._connection)
        if version < 6:
            migrate_to_6(self._connection)
        if version < 7:
            migrate_to_7(self._connection)
        if version < 8:
            migrate_to_8(self._connection)
        if version < 9:
            migrate_to_9(self._connection)
        if version < 10:
            migrate_to_10(self._connection)
        if version < 11:
            migrate_to_11(self._connection)
        if version < 12:
            migrate_to_12(self._connection)
        if version < 13:
            migrate_to_13(self._connection)
        if version < 14:
            migrate_to_14(self._connection)
        if version < 15:
            migrate_to_15(self._connection)
        if version < 16:
            migrate_to_16(self._connection)
        if version < 17:
            migrate_to_17(self._connection)
        if version < 18:
            migrate_to_18(self._connection)
        stored = self._connection.execute("SELECT version FROM schema_version").fetchone()
        if stored is None:
            raise RuntimeError("unsupported schema version: None")
        return int(stored["version"])

    def seed_controllers_if_empty(self, prefixes: tuple[str, ...] | list[str], now: datetime) -> None:
        """Copy config prefixes into an empty controller table.

        Args:
            prefixes: Prefixes from the config file.
            now: Creation time.
        """
        existing = self.controllers()
        if existing:
            return
        for prefix in prefixes:
            self._connection.execute(
                "INSERT INTO controller (prefix, created_at, name) VALUES (?, ?, ?)",
                (prefix, _millis(now), prefix),
            )
        self._connection.commit()

    def controllers(self) -> list[str]:
        """Return registered prefixes in insertion order.

        Returns:
            Prefix strings.
        """
        rows = self._connection.execute(
            "SELECT prefix FROM controller ORDER BY created_at, prefix"
        ).fetchall()
        return [str(row["prefix"]) for row in rows]

    def add_controller(self, prefix: str, now: datetime, name: str | None = None) -> bool:
        """Insert a prefix.

        Args:
            prefix: Controller topic prefix.
            now: Creation time.
            name: Display name. The prefix is used when this is omitted.

        Returns:
            False when the prefix is already registered. True when inserted.
        """
        label = prefix if name is None else name
        try:
            self._connection.execute(
                "INSERT INTO controller (prefix, created_at, name) VALUES (?, ?, ?)",
                (prefix, _millis(now), label),
            )
        except sqlite3.IntegrityError:
            self._connection.rollback()
            return False
        self._connection.commit()
        return True

    def controller_records(self) -> list[tuple[str, str]]:
        """Return registered prefixes and display names in insertion order.

        Returns:
            Pairs of prefix and name.
        """
        rows = self._connection.execute(
            "SELECT prefix, name FROM controller ORDER BY created_at, prefix"
        ).fetchall()
        return [(str(row["prefix"]), str(row["name"])) for row in rows]

    def rename_controller(self, prefix: str, name: str) -> bool:
        """Replace the display name. The prefix stays.

        Args:
            prefix: Controller topic prefix.
            name: New display name.

        Returns:
            False when the prefix is not registered.
        """
        cursor = self._connection.execute(
            "UPDATE controller SET name = ? WHERE prefix = ?",
            (name, prefix),
        )
        self._connection.commit()
        return cursor.rowcount > 0

    def delete_controller(self, prefix: str) -> bool:
        """Delete a prefix and the rows that belong to it.

        Args:
            prefix: Controller topic prefix.

        Returns:
            False when the prefix was not registered.
        """
        cursor = self._connection.execute(
            "DELETE FROM controller WHERE prefix = ?",
            (prefix,),
        )
        self._connection.commit()
        return cursor.rowcount > 0

    def append_mqtt_log(
        self,
        prefix: str,
        slot: int | None,
        direction: str,
        topic: str,
        payload: str,
        object_id: str | None,
        received_at: datetime,
    ) -> None:
        """Store one MQTT line and drop lines older than the log window.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot, or None for the controller identity line.
            direction: ``in`` or ``out``.
            topic: Full topic.
            payload: Payload text.
            object_id: Yard object linked to the channel then, or None.
            received_at: When the message was handled. Lines older than the
                site's message window before this instant are deleted.
                Readings and runs are left in place.
        """
        weeks = self.load_site().mqtt_retention_weeks
        cutoff = _millis(mqtt_cutoff(received_at, weeks))
        self._connection.execute(
            "DELETE FROM mqtt_message WHERE received_at < ?",
            (cutoff,),
        )
        self._connection.execute(
            """
            INSERT INTO mqtt_message (
                prefix, slot, direction, topic, payload, object_id, received_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                prefix,
                slot,
                _direction_code(direction),
                topic,
                payload,
                object_id,
                _millis(received_at),
            ),
        )
        self._connection.commit()

    def mqtt_log(self, prefix: str, slot: int, limit: int = 200) -> list[MqttLogRow]:
        """Return one slot's newest messages.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            limit: Maximum rows. The newest stay.

        Returns:
            Rows newest first.
        """
        return self.mqtt_log_for_prefix(prefix, slot, limit)

    def mqtt_log_for_prefix(
        self,
        prefix: str,
        slot: int | None = None,
        limit: int = 200,
    ) -> list[MqttLogRow]:
        """Return one controller's newest messages.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot, or None for every bay plus the
                controller identity line.
            limit: Maximum rows. The newest stay.

        Returns:
            Rows newest first. A slot narrows the same store the bay log
            uses and leaves out the controller line. It is not a filter
            of a shorter mixed list.
        """
        where = "prefix = ?"
        parameters: list[object] = [prefix]
        if slot is not None:
            where += " AND slot = ?"
            parameters.append(slot)
        parameters.append(limit)
        rows = self._connection.execute(
            f"""
            SELECT prefix, slot, direction, topic, payload, object_id, received_at
            FROM mqtt_message
            WHERE {where}
            ORDER BY received_at DESC, id DESC
            LIMIT ?
            """,
            parameters,
        ).fetchall()
        return [_log_row(row) for row in rows]

    def mqtt_log_for_object(self, object_id: str, limit: int = 200) -> list[MqttLogRow]:
        """Return messages that named one yard object, across slots.

        Args:
            object_id: Yard object id stored on the line.
            limit: Maximum rows. The newest stay.

        Returns:
            Rows newest first. A pump that moved from one slot to another
            keeps both, because each line stored the object id then.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, direction, topic, payload, object_id, received_at
            FROM mqtt_message
            WHERE object_id = ?
            ORDER BY received_at DESC, id DESC
            LIMIT ?
            """,
            (object_id, limit),
        ).fetchall()
        return [_log_row(row) for row in rows]

    def operator_hash(self) -> str | None:
        """Return the operator password hash.

        Returns:
            The hash, or None when setup has not been completed.
        """
        row = self._connection.execute("SELECT password_hash FROM operator WHERE id = 1").fetchone()
        if row is None:
            return None
        return str(row["password_hash"])

    def insert_operator(self, password_hash: str, now: datetime) -> None:
        """Insert the single operator row.

        Args:
            password_hash: argon2id hash.
            now: Creation time.

        Raises:
            sqlite3.IntegrityError: An operator row already exists.
        """
        self._connection.execute(
            "INSERT INTO operator (id, password_hash, created_at) VALUES (1, ?, ?)",
            (password_hash, _millis(now)),
        )
        self._connection.commit()

    def delete_operator(self) -> None:
        """Delete the operator and every session."""
        self._connection.execute("DELETE FROM session")
        self._connection.execute("DELETE FROM operator")
        self._connection.commit()

    def insert_session(self, token_hash: str, created_at: datetime, expires_at: datetime) -> None:
        """Store a session token hash.

        Args:
            token_hash: SHA-256 hex of the cookie value.
            created_at: When the session started.
            expires_at: When the cookie stops being accepted.
        """
        self._connection.execute(
            "INSERT INTO session (token_hash, created_at, expires_at) VALUES (?, ?, ?)",
            (token_hash, _millis(created_at), _millis(expires_at)),
        )
        self._connection.commit()

    def delete_session(self, token_hash: str) -> None:
        """Delete one session.

        Args:
            token_hash: SHA-256 hex of the cookie value.
        """
        self._connection.execute("DELETE FROM session WHERE token_hash = ?", (token_hash,))
        self._connection.commit()

    def session_expires_at(self, token_hash: str) -> datetime | None:
        """Return when a session expires.

        Args:
            token_hash: SHA-256 hex of the cookie value.

        Returns:
            The expiry, or None when the row is absent.
        """
        row = self._connection.execute(
            "SELECT expires_at FROM session WHERE token_hash = ?",
            (token_hash,),
        ).fetchone()
        if row is None:
            return None
        return _from_millis(int(row["expires_at"]))

    def save_slot(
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
        """Overwrite one slot cache row.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            state: Slot state.
            kind: Module kind.
            address: I2C address.
            type_id: Unsupported type.
            reason: Fault reason.
            received_at: When the line was handled.
        """
        self._connection.execute(
            """
            INSERT INTO slot_cache (
                prefix, slot, state, kind, address, type_id, reason, received_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (prefix, slot) DO UPDATE SET
                state = excluded.state,
                kind = excluded.kind,
                address = excluded.address,
                type_id = excluded.type_id,
                reason = excluded.reason,
                received_at = excluded.received_at
            """,
            (
                prefix,
                slot,
                state,
                kind,
                address,
                type_id,
                reason,
                None if received_at is None else _millis(received_at),
            ),
        )
        self._connection.commit()

    def save_channel(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        payload: str,
        received_at: datetime,
        fault_reason: str | None = None,
    ) -> None:
        """Overwrite one channel cache row.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Channel kind.
            channel: Channel index. None is stored as 0 for a pump.
            payload: Canonical text.
            received_at: When the payload was handled.
            fault_reason: Firmware reason word. None clears it. A payload
                other than ``fault`` is stored with no reason.
        """
        stored_channel = 0 if channel is None else channel
        stored_reason = fault_reason if payload == "fault" else None
        self._connection.execute(
            """
            INSERT INTO channel_cache (
                prefix, slot, kind, channel, payload, received_at, fault_reason
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (prefix, slot, kind, channel) DO UPDATE SET
                payload = excluded.payload,
                received_at = excluded.received_at,
                fault_reason = excluded.fault_reason
            """,
            (
                prefix,
                slot,
                kind,
                stored_channel,
                payload,
                _millis(received_at),
                stored_reason,
            ),
        )
        self._connection.commit()

    def set_fault_reasons(
        self,
        prefix: str,
        slot: int,
        kind: str,
        reasons: Sequence[tuple[int | None, str | None]],
    ) -> None:
        """Set the fault reason on existing channel rows.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            reasons: Channel index and the reason word. None clears it.
                A channel with no row is left absent. The payload and
                its time are not changed.
        """
        for channel, reason in reasons:
            stored_channel = 0 if channel is None else channel
            self._connection.execute(
                """
                UPDATE channel_cache
                SET fault_reason = ?
                WHERE prefix = ? AND slot = ? AND kind = ? AND channel = ?
                """,
                (reason, prefix, slot, kind, stored_channel),
            )
        self._connection.commit()

    def delete_channel(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
    ) -> None:
        """Delete one cached channel payload.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None is the pump row stored as 0.
        """
        stored_channel = 0 if channel is None else channel
        self._connection.execute(
            """
            DELETE FROM channel_cache
            WHERE prefix = ? AND slot = ? AND kind = ? AND channel = ?
            """,
            (prefix, slot, kind, stored_channel),
        )
        self._connection.commit()

    def save_pump_sample(
        self,
        prefix: str,
        slot: int,
        part: str,
        payload: str,
        received_at: datetime,
    ) -> None:
        """Store one part of the latest pump sample.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            part: ``now``, ``cycle``, or ``totals``.
            payload: Canonical payload text.
            received_at: When the message was handled.

        Raises:
            ValueError: ``part`` is not one of those three words.
        """
        columns = _SAMPLE_COLUMNS.get(part)
        if columns is None:
            raise ValueError(f"unknown pump sample part: {part}")
        payload_column, at_column = columns
        self._connection.execute(
            f"""
            INSERT INTO pump_sample (prefix, slot, {payload_column}, {at_column})
            VALUES (?, ?, ?, ?)
            ON CONFLICT (prefix, slot) DO UPDATE SET
                {payload_column} = excluded.{payload_column},
                {at_column} = excluded.{at_column}
            """,
            (prefix, slot, payload, _millis(received_at)),
        )
        self._connection.commit()

    def delete_pump_sample(self, prefix: str, slot: int) -> None:
        """Delete the pump sample for one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        self._connection.execute(
            "DELETE FROM pump_sample WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.commit()

    def load_pump_samples(self) -> list[PumpSampleRow]:
        """Return every stored pump sample.

        Returns:
            One row per slot that has a sample. Empty parts stay None.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, now_payload, now_at, cycle_payload, cycle_at,
                   totals_payload, totals_at
            FROM pump_sample
            ORDER BY prefix, slot
            """
        ).fetchall()
        return [
            PumpSampleRow(
                prefix=str(row["prefix"]),
                slot=int(row["slot"]),
                now_payload=None if row["now_payload"] is None else str(row["now_payload"]),
                now_at=None if row["now_at"] is None else _from_millis(int(row["now_at"])),
                cycle_payload=None if row["cycle_payload"] is None else str(row["cycle_payload"]),
                cycle_at=None if row["cycle_at"] is None else _from_millis(int(row["cycle_at"])),
                totals_payload=(
                    None if row["totals_payload"] is None else str(row["totals_payload"])
                ),
                totals_at=None if row["totals_at"] is None else _from_millis(int(row["totals_at"])),
            )
            for row in rows
        ]

    def save_solenoid_sample(
        self,
        prefix: str,
        slot: int,
        channel: int,
        part: str,
        payload: str,
        received_at: datetime,
    ) -> None:
        """Store one part of the latest solenoid sample.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index, 1..16.
            part: ``cycle`` or ``totals``.
            payload: Canonical payload text.
            received_at: When the message was handled.

        Raises:
            ValueError: ``part`` is not one of those two words.
        """
        columns = _SOLENOID_SAMPLE_COLUMNS.get(part)
        if columns is None:
            raise ValueError(f"unknown solenoid sample part: {part}")
        payload_column, at_column = columns
        self._connection.execute(
            f"""
            INSERT INTO solenoid_sample (
                prefix, slot, channel, {payload_column}, {at_column}
            )
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (prefix, slot, channel) DO UPDATE SET
                {payload_column} = excluded.{payload_column},
                {at_column} = excluded.{at_column}
            """,
            (prefix, slot, channel, payload, _millis(received_at)),
        )
        self._connection.commit()

    def delete_solenoid_samples(self, prefix: str, slot: int) -> None:
        """Delete every solenoid sample on one slot.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        self._connection.execute(
            "DELETE FROM solenoid_sample WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.commit()

    def load_solenoid_samples(self) -> list[SolenoidSampleRow]:
        """Return every stored solenoid sample.

        Returns:
            One row per output that has a sample. Empty parts stay None.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, channel, cycle_payload, cycle_at,
                   totals_payload, totals_at
            FROM solenoid_sample
            ORDER BY prefix, slot, channel
            """
        ).fetchall()
        return [
            SolenoidSampleRow(
                prefix=str(row["prefix"]),
                slot=int(row["slot"]),
                channel=int(row["channel"]),
                cycle_payload=None if row["cycle_payload"] is None else str(row["cycle_payload"]),
                cycle_at=None if row["cycle_at"] is None else _from_millis(int(row["cycle_at"])),
                totals_payload=(
                    None if row["totals_payload"] is None else str(row["totals_payload"])
                ),
                totals_at=None if row["totals_at"] is None else _from_millis(int(row["totals_at"])),
            )
            for row in rows
        ]

    def forget_slot(self, prefix: str, slot: int) -> None:
        """Delete cache and desired rows for a slot that is empty.

        History samples are left in place. A controller link is not a
        channel row and is not touched here.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
        """
        self._connection.execute(
            "DELETE FROM channel_cache WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.execute(
            "DELETE FROM pump_sample WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.execute(
            "DELETE FROM solenoid_sample WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.execute(
            "DELETE FROM desired_solenoid WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.execute(
            "DELETE FROM desired_pump WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.execute(
            "DELETE FROM desired_sensor WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        self._connection.commit()

    def unlink_slot(self, prefix: str, slot: int) -> int:
        """Remove yard links that name this slot.

        A controller link has no slot and stays. The binding revision
        increments only when a row is deleted.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.

        Returns:
            How many binding rows were deleted.
        """
        cursor = self._connection.execute(
            "DELETE FROM binding WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        )
        removed = cursor.rowcount
        if removed:
            self._connection.execute(
                "UPDATE binding_set SET revision = revision + 1 WHERE id = 1"
            )
        self._connection.commit()
        return removed

    def forget_other_module(self, prefix: str, slot: int, keep: str) -> None:
        """Delete cache and desired rows for kinds this slot is not.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            keep: ``sensor``, ``solenoid``, or ``pump``. The matching
                channel rows stay. A sensor drops solenoid and pump desired
                rows. History samples are left in place.
        """
        self._connection.execute(
            """
            DELETE FROM channel_cache
            WHERE prefix = ? AND slot = ? AND kind != ?
            """,
            (prefix, slot, keep),
        )
        if keep != "solenoid":
            self._connection.execute(
                "DELETE FROM desired_solenoid WHERE prefix = ? AND slot = ?",
                (prefix, slot),
            )
        if keep != "pump":
            self._connection.execute(
                "DELETE FROM desired_pump WHERE prefix = ? AND slot = ?",
                (prefix, slot),
            )
            self._connection.execute(
                "DELETE FROM pump_sample WHERE prefix = ? AND slot = ?",
                (prefix, slot),
            )
        if keep != "solenoid":
            self._connection.execute(
                "DELETE FROM solenoid_sample WHERE prefix = ? AND slot = ?",
                (prefix, slot),
            )
        if keep != "sensor":
            self._connection.execute(
                "DELETE FROM desired_sensor WHERE prefix = ? AND slot = ?",
                (prefix, slot),
            )
        self._connection.commit()

    def load_slots(self) -> list[SlotRow]:
        """Return every cached slot line.

        Returns:
            Slot rows.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, state, kind, address, type_id, reason, received_at
            FROM slot_cache
            """
        ).fetchall()
        return [
            SlotRow(
                prefix=str(row["prefix"]),
                slot=int(row["slot"]),
                state=str(row["state"]),
                kind=None if row["kind"] is None else str(row["kind"]),
                address=None if row["address"] is None else int(row["address"]),
                type_id=None if row["type_id"] is None else int(row["type_id"]),
                reason=None if row["reason"] is None else str(row["reason"]),
                received_at=None if row["received_at"] is None else _from_millis(int(row["received_at"])),
            )
            for row in rows
        ]

    def load_channels(self) -> list[ChannelRow]:
        """Return every cached channel payload.

        Returns:
            Channel rows. A pump uses channel None.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, kind, channel, payload, received_at, fault_reason
            FROM channel_cache
            """
        ).fetchall()
        loaded: list[ChannelRow] = []
        for row in rows:
            kind = str(row["kind"])
            channel = int(row["channel"])
            loaded.append(
                ChannelRow(
                    prefix=str(row["prefix"]),
                    slot=int(row["slot"]),
                    kind=kind,
                    channel=None if kind == "pump" else channel,
                    payload=str(row["payload"]),
                    received_at=_from_millis(int(row["received_at"])),
                    fault_reason=(
                        None if row["fault_reason"] is None else str(row["fault_reason"])
                    ),
                )
            )
        return loaded

    def save_solenoid(
        self,
        prefix: str,
        slot: int,
        channel: int,
        on: bool,
        manual_hold: bool,
        updated_at: datetime,
    ) -> None:
        """Overwrite one solenoid desired row.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index.
            on: Stored bit.
            manual_hold: Whether a hold is set.
            updated_at: When the row was written.
        """
        self._connection.execute(
            """
            INSERT INTO desired_solenoid (
                prefix, slot, channel, "on", manual_hold, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (prefix, slot, channel) DO UPDATE SET
                "on" = excluded."on",
                manual_hold = excluded.manual_hold,
                updated_at = excluded.updated_at
            """,
            (prefix, slot, channel, int(on), int(manual_hold), _millis(updated_at)),
        )
        self._connection.commit()

    def save_pump(
        self,
        prefix: str,
        slot: int,
        on: bool,
        manual_hold: bool,
        suppress_auto_on: bool,
        updated_at: datetime,
    ) -> None:
        """Overwrite one pump desired row.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            on: Stored bit.
            manual_hold: Whether a hold is set.
            suppress_auto_on: Post-reset latch.
            updated_at: When the row was written.
        """
        self._connection.execute(
            """
            INSERT INTO desired_pump (
                prefix, slot, "on", manual_hold, suppress_auto_on, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (prefix, slot) DO UPDATE SET
                "on" = excluded."on",
                manual_hold = excluded.manual_hold,
                suppress_auto_on = excluded.suppress_auto_on,
                updated_at = excluded.updated_at
            """,
            (prefix, slot, int(on), int(manual_hold), int(suppress_auto_on), _millis(updated_at)),
        )
        self._connection.commit()

    def load_solenoids(self) -> list[SolenoidDesiredRow]:
        """Return every solenoid desired row.

        Returns:
            Desired rows.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, channel, "on", manual_hold, updated_at
            FROM desired_solenoid
            """
        ).fetchall()
        return [
            SolenoidDesiredRow(
                prefix=str(row["prefix"]),
                slot=int(row["slot"]),
                channel=int(row["channel"]),
                on=bool(row["on"]),
                manual_hold=bool(row["manual_hold"]),
                updated_at=_from_millis(int(row["updated_at"])),
            )
            for row in rows
        ]

    def save_sensor_override(
        self,
        prefix: str,
        slot: int,
        channel: int,
        updated_at: datetime,
    ) -> None:
        """Store one sensor input as held off.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index.
            updated_at: When the operator turned it off.
        """
        self._connection.execute(
            """
            INSERT INTO desired_sensor (prefix, slot, channel, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (prefix, slot, channel) DO UPDATE SET
                updated_at = excluded.updated_at
            """,
            (prefix, slot, channel, _millis(updated_at)),
        )
        self._connection.commit()

    def delete_sensor_override(self, prefix: str, slot: int, channel: int) -> None:
        """Remove one sensor override so the input returns to default on.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index.
        """
        self._connection.execute(
            "DELETE FROM desired_sensor WHERE prefix = ? AND slot = ? AND channel = ?",
            (prefix, slot, channel),
        )
        self._connection.commit()

    def load_sensors(self) -> list[SensorDesiredRow]:
        """Return every sensor input held off.

        Returns:
            Override rows. A missing input is default on.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, channel, updated_at
            FROM desired_sensor
            """
        ).fetchall()
        return [
            SensorDesiredRow(
                prefix=str(row["prefix"]),
                slot=int(row["slot"]),
                channel=int(row["channel"]),
                updated_at=_from_millis(int(row["updated_at"])),
            )
            for row in rows
        ]

    def load_pumps(self) -> list[PumpDesiredRow]:
        """Return every pump desired row.

        Returns:
            Desired rows.
        """
        rows = self._connection.execute(
            """
            SELECT prefix, slot, "on", manual_hold, suppress_auto_on, updated_at
            FROM desired_pump
            """
        ).fetchall()
        return [
            PumpDesiredRow(
                prefix=str(row["prefix"]),
                slot=int(row["slot"]),
                on=bool(row["on"]),
                manual_hold=bool(row["manual_hold"]),
                suppress_auto_on=bool(row["suppress_auto_on"]),
                updated_at=_from_millis(int(row["updated_at"])),
            )
            for row in rows
        ]

    def load_layout(self) -> YardLayout:
        """Return the stored yard.

        Returns:
            The layout. The revision column is authoritative.

        Raises:
            RuntimeError: The yard row is missing.
        """
        row = self._connection.execute(
            "SELECT revision, document FROM layout WHERE id = 1"
        ).fetchone()
        if row is None:
            raise RuntimeError("layout is missing")
        return layout_from_blob(int(row["revision"]), json.loads(str(row["document"])))

    def load_bindings(self) -> tuple[int, list[Binding]]:
        """Return the binding revision and every row.

        Returns:
            The shared revision and the rows in object-id order.
        """
        revision_row = self._connection.execute(
            "SELECT revision FROM binding_set WHERE id = 1"
        ).fetchone()
        if revision_row is None:
            raise RuntimeError("binding set is missing")
        rows = self._connection.execute(
            """
            SELECT object_id, prefix, slot, channel, kind
            FROM binding
            ORDER BY object_id
            """
        ).fetchall()
        items = [
            Binding(
                object_id=str(row["object_id"]),
                prefix=str(row["prefix"]),
                slot=None if row["slot"] is None else int(row["slot"]),
                channel=None if row["channel"] is None else int(row["channel"]),
                kind=str(row["kind"]),
            )
            for row in rows
        ]
        return int(revision_row["revision"]), items

    def prefix_is_bound(self, prefix: str) -> bool:
        """Report whether any binding still names a prefix.

        Args:
            prefix: Controller topic prefix.

        Returns:
            True when a row remains.
        """
        row = self._connection.execute(
            "SELECT 1 FROM binding WHERE prefix = ? LIMIT 1",
            (prefix,),
        ).fetchone()
        return row is not None

    def replace_bindings(
        self,
        expected_revision: int,
        items: Sequence[Binding],
        solenoids: Sequence[SolenoidDesiredRow],
        pumps: Sequence[PumpDesiredRow],
    ) -> bool:
        """Store a binding set and the channels it turned off.

        Args:
            expected_revision: Revision the client loaded.
            items: The whole proposed set.
            solenoids: Solenoid rows to upsert in the same transaction.
            pumps: Pump rows to upsert in the same transaction.

        Returns:
            False when ``expected_revision`` is stale. True after the
            commit. The stored revision becomes ``expected_revision + 1``.
        """
        current = self._connection.execute(
            "SELECT revision FROM binding_set WHERE id = 1"
        ).fetchone()
        if current is None or int(current["revision"]) != expected_revision:
            return False
        self._connection.execute("DELETE FROM binding")
        self._connection.executemany(
            """
            INSERT INTO binding (object_id, prefix, slot, channel, kind)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (item.object_id, item.prefix, item.slot, item.channel, item.kind)
                for item in items
            ],
        )
        self._write_desired(solenoids, pumps)
        self._connection.execute(
            "UPDATE binding_set SET revision = ? WHERE id = 1",
            (expected_revision + 1,),
        )
        self._connection.commit()
        return True

    def replace_layout(
        self,
        expected_revision: int,
        layout: YardLayout,
        drop_object_ids: Sequence[str],
        solenoids: Sequence[SolenoidDesiredRow],
        pumps: Sequence[PumpDesiredRow],
    ) -> bool:
        """Store a yard and drop the binding rows it names.

        Args:
            expected_revision: Layout revision the client loaded.
            layout: Snapped document. Its revision is the next integer.
            drop_object_ids: Object ids whose binding rows to delete.
                The layout route passes removed ids and ids whose new
                type cannot keep the stored row.
            solenoids: Solenoid rows to upsert when a binding is dropped.
            pumps: Pump rows to upsert when a binding is dropped.

        Returns:
            False when ``expected_revision`` is stale. True after the
            commit. A dropped binding increments the binding revision in
            the same transaction. An unbound delete does not.
        """
        current = self._connection.execute(
            "SELECT revision FROM layout WHERE id = 1"
        ).fetchone()
        if current is None or int(current["revision"]) != expected_revision:
            return False
        self._connection.execute(
            "UPDATE layout SET revision = ?, document = ? WHERE id = 1",
            (layout.revision, json.dumps(layout_blob(layout))),
        )
        dropped = False
        for object_id in drop_object_ids:
            row = self._connection.execute(
                "SELECT 1 FROM binding WHERE object_id = ?",
                (object_id,),
            ).fetchone()
            if row is None:
                continue
            self._connection.execute(
                "DELETE FROM binding WHERE object_id = ?",
                (object_id,),
            )
            dropped = True
        if dropped:
            self._write_desired(solenoids, pumps)
            self._connection.execute(
                "UPDATE binding_set SET revision = revision + 1 WHERE id = 1"
            )
        self._connection.commit()
        return True

    def load_site(self) -> Site:
        """Return the stored site.

        Returns:
            Timezone, coordinates, and command settings. A missing row is
            the household default.
        """
        row = self._connection.execute(
            """
            SELECT timezone, latitude, longitude,
                   pump_repeat_seconds, pump_repeat_off,
                   solenoid_repeat_seconds, solenoid_repeat_off,
                   override_seconds, weather_shown, weather_fetch,
                   weather_interval_hours, weather_rain_mm,
                   history_years, mqtt_retention_weeks
            FROM site WHERE id = 1
            """
        ).fetchone()
        if row is None:
            return Site()
        latitude = None if row["latitude"] is None else float(row["latitude"])
        longitude = None if row["longitude"] is None else float(row["longitude"])
        override = row["override_seconds"]
        return Site(
            str(row["timezone"]),
            latitude,
            longitude,
            int(row["pump_repeat_seconds"]),
            bool(row["pump_repeat_off"]),
            int(row["solenoid_repeat_seconds"]),
            bool(row["solenoid_repeat_off"]),
            None if override is None else int(override),
            bool(row["weather_shown"]),
            bool(row["weather_fetch"]),
            int(row["weather_interval_hours"]),
            float(row["weather_rain_mm"]),
            int(row["history_years"]),
            int(row["mqtt_retention_weeks"]),
        )

    def save_site(self, site: Site) -> None:
        """Replace the site row.

        Args:
            site: Timezone, coordinates, and command settings.
        """
        self._connection.execute(
            """
            INSERT INTO site (
                id, timezone, latitude, longitude,
                pump_repeat_seconds, pump_repeat_off,
                solenoid_repeat_seconds, solenoid_repeat_off,
                override_seconds, weather_shown, weather_fetch,
                weather_interval_hours, weather_rain_mm,
                history_years, mqtt_retention_weeks
            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET
                timezone = excluded.timezone,
                latitude = excluded.latitude,
                longitude = excluded.longitude,
                pump_repeat_seconds = excluded.pump_repeat_seconds,
                pump_repeat_off = excluded.pump_repeat_off,
                solenoid_repeat_seconds = excluded.solenoid_repeat_seconds,
                solenoid_repeat_off = excluded.solenoid_repeat_off,
                override_seconds = excluded.override_seconds,
                weather_shown = excluded.weather_shown,
                weather_fetch = excluded.weather_fetch,
                weather_interval_hours = excluded.weather_interval_hours,
                weather_rain_mm = excluded.weather_rain_mm,
                history_years = excluded.history_years,
                mqtt_retention_weeks = excluded.mqtt_retention_weeks
            """,
            (
                site.timezone,
                site.latitude,
                site.longitude,
                site.pump_repeat_seconds,
                site.pump_repeat_off,
                site.solenoid_repeat_seconds,
                site.solenoid_repeat_off,
                site.override_seconds,
                site.weather_shown,
                site.weather_fetch,
                site.weather_interval_hours,
                site.weather_rain_mm,
                site.history_years,
                site.mqtt_retention_weeks,
            ),
        )
        self._connection.commit()

    def load_weather(self) -> StoredWeather | None:
        """Return the newest accepted forecast.

        Returns:
            The latest forecast by fetch time, or None when none has
            been stored. An older forecast stays in the tables.
        """
        row = self._connection.execute(
            """
            SELECT id, fetched_at, latitude, longitude, timezone
            FROM forecast
            ORDER BY fetched_at DESC, id DESC
            LIMIT 1
            """
        ).fetchone()
        if row is None:
            return None
        return _stored_weather(self._connection, row)

    def save_weather(self, stored: StoredWeather) -> None:
        """Append one accepted forecast.

        Args:
            stored: The forecast to keep. Its time is the moment the
                readings were accepted. An older row is left as it was.
        """
        cursor = self._connection.execute(
            """
            INSERT INTO forecast (fetched_at, latitude, longitude, timezone)
            VALUES (?, ?, ?, ?)
            """,
            (
                _millis(stored.fetched_at),
                stored.latitude,
                stored.longitude,
                stored.timezone,
            ),
        )
        forecast_id = int(cursor.lastrowid)
        _insert_forecast_parts(self._connection, forecast_id, stored.forecast)
        self._connection.commit()

    def precipitation_on(
        self,
        latitude: float,
        longitude: float,
        timezone_name: str,
        day: str,
    ) -> float | None:
        """Return the newest stored rainfall for one local date.

        Args:
            latitude: Site latitude. Matched to four decimal places.
            longitude: Site longitude. Matched to four decimal places.
            timezone_name: Site time zone. The name must be equal.
            day: Local date, ``YYYY-MM-DD``.

        Returns:
            Millimetres from the newest forecast for this place that
            still contains the date. None when no such row stored a
            total, or when the place does not match.
        """
        rows = self._connection.execute(
            """
            SELECT f.latitude, f.longitude, f.timezone, d.precipitation_mm
            FROM forecast_day d
            JOIN forecast f ON f.id = d.forecast_id
            WHERE d.date = ?
            ORDER BY f.fetched_at DESC, f.id DESC
            """,
            (day,),
        ).fetchall()
        for row in rows:
            if str(row["timezone"]) != timezone_name:
                continue
            if round(float(row["latitude"]), 4) != round(latitude, 4):
                continue
            if round(float(row["longitude"]), 4) != round(longitude, 4):
                continue
            value = row["precipitation_mm"]
            return None if value is None else float(value)
        return None

    def delete_forecasts_before(self, cutoff: datetime) -> int:
        """Delete forecasts accepted before ``cutoff``.

        Args:
            cutoff: Exclusive upper bound. A forecast accepted at this
                instant stays. Its day and hour rows go with it.

        Returns:
            How many forecast rows were deleted.
        """
        cursor = self._connection.execute(
            "DELETE FROM forecast WHERE fetched_at < ?",
            (_millis(cutoff),),
        )
        self._connection.commit()
        return int(cursor.rowcount)

    def list_schedules(self) -> list[Schedule]:
        """Return the schedules the editor and the tick still use.

        Returns:
            Live definitions, plus a superseded definition whose phase
            is not idle. Ordered by name then id.
        """
        rows = self._connection.execute(
            """
            SELECT schedule.id, schedule.name, schedule.enabled, schedule.days_mask,
                   schedule.start_minute, schedule.duration_seconds,
                   schedule.zone_ids, schedule.pump_object_id, schedule.colour,
                   schedule.rain_window, schedule.anchor, schedule.sun_offset_minutes
            FROM schedule
            LEFT JOIN schedule_runtime
                ON schedule_runtime.schedule_id = schedule.id
            WHERE schedule.superseded_at IS NULL
               OR COALESCE(schedule_runtime.phase, 'idle') != 'idle'
            ORDER BY schedule.name, schedule.id
            """
        ).fetchall()
        return [_schedule_from_row(row) for row in rows]

    def insert_schedule(self, schedule: Schedule, supersedes: str | None = None) -> None:
        """Insert one schedule.

        Args:
            schedule: Schedule to store. The id is new.
            supersedes: Earlier schedule id this definition replaces.
                None when the schedule is new.
        """
        values = _schedule_values(schedule)
        self._connection.execute(
            """
            INSERT INTO schedule (
                id, name, enabled, days_mask, start_minute, duration_seconds,
                zone_ids, pump_object_id, colour, rain_window, anchor,
                sun_offset_minutes, supersedes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (*values, supersedes),
        )
        self._connection.commit()

    def update_schedule(self, schedule: Schedule) -> bool:
        """Replace one schedule.

        Args:
            schedule: Schedule to store.

        Returns:
            False when the id is unknown.
        """
        cursor = self._connection.execute(
            """
            UPDATE schedule SET
                name = ?, enabled = ?, days_mask = ?, start_minute = ?,
                duration_seconds = ?, zone_ids = ?, pump_object_id = ?,
                colour = ?, rain_window = ?, anchor = ?, sun_offset_minutes = ?
            WHERE id = ?
            """,
            (
                schedule.name,
                int(schedule.enabled),
                days_to_mask(schedule.days),
                schedule.start_minute,
                schedule.duration_seconds,
                json.dumps(list(schedule.zone_ids)),
                schedule.pump_id,
                schedule.colour,
                schedule.rain_window,
                schedule.anchor,
                schedule.sun_offset_minutes,
                schedule.id,
            ),
        )
        self._connection.commit()
        return cursor.rowcount > 0

    def delete_schedule(self, schedule_id: str) -> bool:
        """Retire one schedule and drop its runtime.

        The row stays so finished runs can still name it. A second call
        keeps the original ``superseded_at``.

        Args:
            schedule_id: Schedule id.

        Returns:
            False when the id is unknown.
        """
        self._connection.execute(
            "DELETE FROM schedule_runtime WHERE schedule_id = ?",
            (schedule_id,),
        )
        cursor = self._connection.execute(
            """
            UPDATE schedule
            SET superseded_at = COALESCE(superseded_at, ?)
            WHERE id = ?
            """,
            (_millis(datetime.now(timezone.utc)), schedule_id),
        )
        self._connection.commit()
        return cursor.rowcount > 0

    def supersede_schedule(self, schedule_id: str, at: datetime) -> bool:
        """Mark one schedule as replaced without removing it.

        Args:
            schedule_id: Schedule id.
            at: When the replacement was saved.

        Returns:
            False when the id is unknown.
        """
        cursor = self._connection.execute(
            """
            UPDATE schedule
            SET superseded_at = COALESCE(superseded_at, ?)
            WHERE id = ?
            """,
            (_millis(at), schedule_id),
        )
        self._connection.commit()
        return cursor.rowcount > 0

    def schedule_by_id(self, schedule_id: str) -> Schedule | None:
        """Return one schedule, including a superseded definition.

        Args:
            schedule_id: Schedule id.

        Returns:
            The stored schedule, or None when the id is unknown.
        """
        row = self._connection.execute(
            """
            SELECT id, name, enabled, days_mask, start_minute, duration_seconds,
                   zone_ids, pump_object_id, colour, rain_window, anchor,
                   sun_offset_minutes
            FROM schedule WHERE id = ?
            """,
            (schedule_id,),
        ).fetchone()
        if row is None:
            return None
        return _schedule_from_row(row)

    def schedule_ids(self) -> set[str]:
        """Return every schedule id, including a superseded definition.

        Returns:
            The stored ids.
        """
        rows = self._connection.execute("SELECT id FROM schedule").fetchall()
        return {str(row["id"]) for row in rows}

    def schedule_refs(self) -> dict[str, list[str]]:
        """Map a yard object id to the schedules that name it.

        Returns:
            Object id to schedule ids. A zone and the pump are both included.
        """
        refs: dict[str, list[str]] = {}
        for schedule in self.list_schedules():
            for object_id in (*schedule.zone_ids, schedule.pump_id):
                refs.setdefault(object_id, []).append(schedule.id)
        return refs

    def load_runtime(self) -> dict[str, ScheduleRuntime]:
        """Return the stored phase of every schedule.

        Returns:
            Schedule id to phase. Resolved channels are empty until the
            next tick. A schedule with no row is absent.
        """
        rows = self._connection.execute(
            """
            SELECT schedule_id, phase, phase_deadline, suppressed_occurrence_start,
                   occurrence_start, pump_started, running_since
            FROM schedule_runtime
            """
        ).fetchall()
        return {
            str(row["schedule_id"]): ScheduleRuntime(
                phase=str(row["phase"]),
                phase_deadline=_optional_instant(row["phase_deadline"]),
                suppressed_occurrence_start=_optional_instant(row["suppressed_occurrence_start"]),
                occurrence_start=_optional_instant(row["occurrence_start"]),
                pump_started=bool(row["pump_started"]),
                running_since=_optional_instant(row["running_since"]),
            )
            for row in rows
        }

    def save_runtime(self, schedule_id: str, runtime: ScheduleRuntime) -> None:
        """Store the phase fields that survive a restart.

        Args:
            schedule_id: Schedule id.
            runtime: Phase after a tick. Resolved channels are not stored.
        """
        self._connection.execute(
            """
            INSERT INTO schedule_runtime (
                schedule_id, phase, phase_deadline, suppressed_occurrence_start,
                occurrence_start, pump_started, running_since
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (schedule_id) DO UPDATE SET
                phase = excluded.phase,
                phase_deadline = excluded.phase_deadline,
                suppressed_occurrence_start = excluded.suppressed_occurrence_start,
                occurrence_start = excluded.occurrence_start,
                pump_started = excluded.pump_started,
                running_since = excluded.running_since
            """,
            (
                schedule_id,
                runtime.phase,
                _optional_millis(runtime.phase_deadline),
                _optional_millis(runtime.suppressed_occurrence_start),
                _optional_millis(runtime.occurrence_start),
                int(runtime.pump_started),
                _optional_millis(runtime.running_since),
            ),
        )
        self._connection.commit()

    def remember_sample(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        payload: str,
        received_at: datetime,
        object_id: str | None = None,
    ) -> bool:
        """Store one accepted sensor, solenoid, or pump report.

        Every accepted report is stored, including a repeat of the same
        text. A slot line has no history table. Text that is not a
        report for that kind is not stored.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``slot``, ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None for a pump. A sensor or solenoid
                without a channel is not stored.
            payload: Canonical MQTT text.
            received_at: When this process handled the message.
            object_id: Yard object linked to the channel then, or None.

        Returns:
            True when a row was inserted.
        """
        if kind == "sensor":
            parsed = sensor_state(payload)
            if parsed is None or channel is None:
                return False
            state_id, value = parsed
            device = self._ensure_device("sensor", prefix, slot, channel)
            self._connection.execute(
                """
                INSERT INTO reading (sensor_id, received_at, state_id, value, object_id)
                VALUES (?, ?, ?, ?, ?)
                """,
                (device, _millis(received_at), state_id, value, object_id),
            )
        elif kind == "solenoid":
            state_id = solenoid_state(payload)
            if state_id is None or channel is None:
                return False
            device = self._ensure_device("solenoid", prefix, slot, channel)
            self._connection.execute(
                """
                INSERT INTO solenoid_report (solenoid_id, received_at, state_id, object_id)
                VALUES (?, ?, ?, ?)
                """,
                (device, _millis(received_at), state_id, object_id),
            )
        elif kind == "pump":
            state_id = pump_state(payload)
            if state_id is None:
                return False
            device = self._ensure_device("pump", prefix, slot, None)
            self._connection.execute(
                """
                INSERT INTO pump_report (pump_id, received_at, state_id, object_id)
                VALUES (?, ?, ?, ?)
                """,
                (device, _millis(received_at), state_id, object_id),
            )
        else:
            return False
        self._connection.commit()
        return True

    def samples_between(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        range_start: datetime,
        range_end: datetime,
    ) -> list[SamplePoint]:
        """Return stored reports for one device in ``[range_start, range_end)``.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None for a pump.
            range_start: Inclusive start.
            range_end: Exclusive end.

        Returns:
            Points in time order, with the canonical payload text rebuilt.
            An unknown device is an empty list.
        """
        if kind not in ("sensor", "solenoid", "pump"):
            return []
        device = self.device_id(kind, prefix, slot, channel)
        if device is None:
            return []
        rows = self._connection.execute(
            _history_sql(kind, "{device} = ? AND received_at >= ? AND received_at < ?"),
            (device, _millis(range_start), _millis(range_end)),
        ).fetchall()
        return _points(kind, rows)

    def sample_before(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        range_start: datetime,
    ) -> SamplePoint | None:
        """Return the last report for one device strictly before a range.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None for a pump.
            range_start: Exclusive upper bound.

        Returns:
            The previous point, or None.
        """
        if kind not in ("sensor", "solenoid", "pump"):
            return None
        device = self.device_id(kind, prefix, slot, channel)
        if device is None:
            return None
        row = self._connection.execute(
            _history_sql(
                kind,
                "{device} = ? AND received_at < ?",
                order="ORDER BY received_at DESC, id DESC LIMIT 1",
            ),
            (device, _millis(range_start)),
        ).fetchone()
        if row is None:
            return None
        return _points(kind, [row])[0]

    def samples_for_object(
        self,
        object_id: str,
        kind: str,
        prefix: str | None,
        slot: int | None,
        channel: int | None,
        range_start: datetime,
        range_end: datetime,
    ) -> list[SamplePoint]:
        """Return reports for one yard object in ``[range_start, range_end)``.

        A row stored with this object id is included. A row stored with
        no object id is included when it is on the hardware linked now,
        so samples copied from the older table still chart.

        Args:
            object_id: Yard object id.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            prefix: Current controller prefix, or None when unbound.
            slot: Current slot, or None when unbound.
            channel: Current channel. None for a pump or an unbound object.
            range_start: Inclusive start.
            range_end: Exclusive end.

        Returns:
            Points in time order.
        """
        if kind not in ("sensor", "solenoid", "pump"):
            return []
        device = None
        if prefix is not None and slot is not None:
            device = self.device_id(kind, prefix, slot, channel)
        rows = self._connection.execute(
            _history_sql(
                kind,
                "received_at >= ? AND received_at < ? AND (object_id = ? OR (? IS NOT NULL AND object_id IS NULL AND {device} = ?))",
            ),
            (_millis(range_start), _millis(range_end), object_id, device, device),
        ).fetchall()
        return _points(kind, rows)

    def sample_before_object(
        self,
        object_id: str,
        kind: str,
        prefix: str | None,
        slot: int | None,
        channel: int | None,
        range_start: datetime,
    ) -> SamplePoint | None:
        """Return the last object report strictly before a range.

        Args:
            object_id: Yard object id.
            kind: ``sensor``, ``solenoid``, or ``pump``.
            prefix: Current controller prefix, or None when unbound.
            slot: Current slot, or None when unbound.
            channel: Current channel. None for a pump or an unbound object.
            range_start: Exclusive upper bound.

        Returns:
            The previous point, or None.
        """
        if kind not in ("sensor", "solenoid", "pump"):
            return None
        device = None
        if prefix is not None and slot is not None:
            device = self.device_id(kind, prefix, slot, channel)
        row = self._connection.execute(
            _history_sql(
                kind,
                "received_at < ? AND (object_id = ? OR (? IS NOT NULL AND object_id IS NULL AND {device} = ?))",
                order="ORDER BY received_at DESC, id DESC LIMIT 1",
            ),
            (_millis(range_start), object_id, device, device),
        ).fetchone()
        if row is None:
            return None
        return _points(kind, [row])[0]

    def delete_samples_before(self, cutoff: datetime, limit: int = 5000) -> int:
        """Delete one batch of readings and reports older than ``cutoff``.

        Readings are deleted first, then pump reports, then solenoid
        reports. The limit is shared across the three tables.

        Args:
            cutoff: Exclusive upper bound. Rows at this instant stay.
            limit: Maximum rows in this transaction.

        Returns:
            How many rows were deleted. Fewer than ``limit`` means the
            caller can stop.
        """
        remaining = limit
        deleted = 0
        for table in ("reading", "pump_report", "solenoid_report"):
            if remaining <= 0:
                break
            cursor = self._connection.execute(
                f"""
                DELETE FROM {table} WHERE id IN (
                    SELECT id FROM {table}
                    WHERE received_at < ?
                    ORDER BY received_at, id
                    LIMIT ?
                )
                """,
                (_millis(cutoff), remaining),
            )
            count = int(cursor.rowcount)
            deleted += count
            remaining -= count
        self._connection.commit()
        return deleted

    def delete_runs_before(self, cutoff: datetime) -> int:
        """Delete runs whose occurrence started before ``cutoff``.

        Args:
            cutoff: Exclusive upper bound. A run that starts at this
                instant stays. Zone rows follow the run.

        Returns:
            How many run rows were deleted.
        """
        cursor = self._connection.execute(
            "DELETE FROM run WHERE occurrence_start < ?",
            (_millis(cutoff),),
        )
        self._connection.commit()
        return int(cursor.rowcount)

    def delete_superseded_without_runs(self) -> int:
        """Delete a superseded schedule that no retained run still names.

        A definition whose phase is not idle stays, so a run that is
        still finishing can be recorded on it.

        Returns:
            How many schedule rows were deleted.
        """
        cursor = self._connection.execute(
            """
            DELETE FROM schedule
            WHERE superseded_at IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM run WHERE run.schedule_id = schedule.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM schedule_runtime
                  WHERE schedule_runtime.schedule_id = schedule.id
                    AND schedule_runtime.phase != 'idle'
              )
            """
        )
        self._connection.commit()
        return int(cursor.rowcount)

    def insert_run(self, run: FinishedRun) -> int:
        """Store one finished occurrence and the zones it named.

        A second call for the same schedule and occurrence start returns
        the row already stored.

        Args:
            run: The occurrence, including its measured water.

        Returns:
            The run id.

        Raises:
            ValueError: ``outcome`` is neither ``ran`` nor ``skipped``.
        """
        start = _millis(run.occurrence_start)
        existing = self._connection.execute(
            "SELECT id FROM run WHERE schedule_id = ? AND occurrence_start = ?",
            (run.schedule_id, start),
        ).fetchone()
        if existing is not None:
            return int(existing["id"])
        cursor = self._connection.execute(
            """
            INSERT INTO run (
                schedule_id, occurrence_start, started_at, ended_at,
                duration_seconds, pump_object_id, pump_id, pump_started,
                outcome, water_l, cycles, on_seconds
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run.schedule_id,
                start,
                _optional_millis(run.started_at),
                _millis(run.ended_at),
                run.duration_seconds,
                run.pump_object_id,
                run.pump_device_id,
                int(run.pump_started),
                outcome_code(run.outcome),
                run.water_l,
                run.cycles,
                run.on_seconds,
            ),
        )
        run_id = int(cursor.lastrowid)
        for object_id, solenoid_id in run.zones:
            self._connection.execute(
                """
                INSERT INTO run_solenoid (run_id, object_id, solenoid_id)
                VALUES (?, ?, ?)
                """,
                (run_id, object_id, solenoid_id),
            )
        self._connection.commit()
        return run_id

    def runs_starting_between(self, range_start: datetime, range_end: datetime) -> list[FinishedRun]:
        """Return runs whose occurrence start is inside the window.

        Args:
            range_start: Inclusive start.
            range_end: Exclusive end.

        Returns:
            Runs oldest first, with the zones each one named.
        """
        rows = self._connection.execute(
            """
            SELECT id, schedule_id, occurrence_start, started_at, ended_at,
                   duration_seconds, pump_object_id, pump_id, pump_started,
                   outcome, water_l, cycles, on_seconds
            FROM run
            WHERE occurrence_start >= ? AND occurrence_start < ?
            ORDER BY occurrence_start, id
            """,
            (_millis(range_start), _millis(range_end)),
        ).fetchall()
        return self._finished_runs(rows)

    def runs_overlapping(self, range_start: datetime, range_end: datetime) -> list[FinishedRun]:
        """Return runs whose planned window overlaps ``[range_start, range_end)``.

        Args:
            range_start: Inclusive start.
            range_end: Exclusive end.

        Returns:
            Runs oldest first. The planned window is the occurrence start
            plus the duration stored on the run.
        """
        start = _millis(range_start)
        end = _millis(range_end)
        rows = self._connection.execute(
            """
            SELECT id, schedule_id, occurrence_start, started_at, ended_at,
                   duration_seconds, pump_object_id, pump_id, pump_started,
                   outcome, water_l, cycles, on_seconds
            FROM run
            WHERE occurrence_start < ?
              AND occurrence_start + duration_seconds * 1000 > ?
            ORDER BY occurrence_start, id
            """,
            (end, start),
        ).fetchall()
        return self._finished_runs(rows)

    def device_id(self, kind: str, prefix: str, slot: int, channel: int | None) -> int | None:
        """Return the hardware row for one channel, without creating it.

        Args:
            kind: ``sensor``, ``solenoid``, or ``pump``.
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Channel index. Ignored for a pump.

        Returns:
            The device id, or None when that hardware has never reported.
        """
        if kind == "pump":
            row = self._connection.execute(
                "SELECT id FROM pump WHERE prefix = ? AND slot = ?",
                (prefix, slot),
            ).fetchone()
        elif kind in ("sensor", "solenoid"):
            row = self._connection.execute(
                f"SELECT id FROM {kind} WHERE prefix = ? AND slot = ? AND channel = ?",
                (prefix, slot, channel),
            ).fetchone()
        else:
            return None
        if row is None:
            return None
        return int(row["id"])

    def _ensure_device(self, kind: str, prefix: str, slot: int, channel: int | None) -> int:
        """Return the hardware row, inserting it on the first report.

        Args:
            kind: ``sensor``, ``solenoid``, or ``pump``.
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Channel index. None for a pump.

        Returns:
            The device id.
        """
        found = self.device_id(kind, prefix, slot, channel)
        if found is not None:
            return found
        if kind == "pump":
            cursor = self._connection.execute(
                "INSERT INTO pump (prefix, slot) VALUES (?, ?)",
                (prefix, slot),
            )
        else:
            cursor = self._connection.execute(
                f"INSERT INTO {kind} (prefix, slot, channel) VALUES (?, ?, ?)",
                (prefix, slot, channel),
            )
        return int(cursor.lastrowid)

    def _finished_runs(self, rows: list[sqlite3.Row]) -> list[FinishedRun]:
        """Attach zone rows to a run selection.

        Args:
            rows: Selected ``run`` rows.

        Returns:
            The ledger rows in the same order.
        """
        zones: dict[int, list[tuple[str, int | None]]] = {}
        ids = [int(row["id"]) for row in rows]
        if ids:
            marks = ",".join("?" for _ in ids)
            linked = self._connection.execute(
                f"""
                SELECT run_id, object_id, solenoid_id FROM run_solenoid
                WHERE run_id IN ({marks})
                ORDER BY object_id
                """,
                ids,
            ).fetchall()
            for link in linked:
                solenoid = link["solenoid_id"]
                zones.setdefault(int(link["run_id"]), []).append(
                    (str(link["object_id"]), None if solenoid is None else int(solenoid))
                )
        return [
            FinishedRun(
                schedule_id=str(row["schedule_id"]),
                occurrence_start=_from_millis(int(row["occurrence_start"])),
                started_at=_optional_instant(row["started_at"]),
                ended_at=_from_millis(int(row["ended_at"])),
                duration_seconds=int(row["duration_seconds"]),
                pump_object_id=str(row["pump_object_id"]),
                pump_device_id=None if row["pump_id"] is None else int(row["pump_id"]),
                pump_started=bool(row["pump_started"]),
                outcome=outcome_name(int(row["outcome"])),
                water_l=float(row["water_l"]),
                cycles=int(row["cycles"]),
                on_seconds=int(row["on_seconds"]),
                zones=tuple(zones.get(int(row["id"]), ())),
            )
            for row in rows
        ]

    def _write_desired(
        self,
        solenoids: Sequence[SolenoidDesiredRow],
        pumps: Sequence[PumpDesiredRow],
    ) -> None:
        """Upsert desired rows inside the open transaction.

        Args:
            solenoids: Solenoid rows to store.
            pumps: Pump rows to store.

        Returns:
            None. The caller commits.
        """
        for row in solenoids:
            self._connection.execute(
                """
                INSERT INTO desired_solenoid (
                    prefix, slot, channel, "on", manual_hold, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (prefix, slot, channel) DO UPDATE SET
                    "on" = excluded."on",
                    manual_hold = excluded.manual_hold,
                    updated_at = excluded.updated_at
                """,
                (
                    row.prefix,
                    row.slot,
                    row.channel,
                    int(row.on),
                    int(row.manual_hold),
                    _millis(row.updated_at),
                ),
            )
        for row in pumps:
            self._connection.execute(
                """
                INSERT INTO desired_pump (
                    prefix, slot, "on", manual_hold, suppress_auto_on, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (prefix, slot) DO UPDATE SET
                    "on" = excluded."on",
                    manual_hold = excluded.manual_hold,
                    suppress_auto_on = excluded.suppress_auto_on,
                    updated_at = excluded.updated_at
                """,
                (
                    row.prefix,
                    row.slot,
                    int(row.on),
                    int(row.manual_hold),
                    int(row.suppress_auto_on),
                    _millis(row.updated_at),
                ),
            )


def _schedule_values(schedule: Schedule) -> tuple:
    """Pack one schedule for an insert.

    Args:
        schedule: Schedule to store.

    Returns:
        Column values in insert order.
    """
    return (
        schedule.id,
        schedule.name,
        int(schedule.enabled),
        days_to_mask(schedule.days),
        schedule.start_minute,
        schedule.duration_seconds,
        json.dumps(list(schedule.zone_ids)),
        schedule.pump_id,
        schedule.colour,
        schedule.rain_window,
        schedule.anchor,
        schedule.sun_offset_minutes,
    )


def _schedule_from_row(row: sqlite3.Row) -> Schedule:
    """Build a schedule from one stored row.

    Args:
        row: A ``schedule`` row that includes ``rain_window``, ``anchor``,
            and ``sun_offset_minutes``.

    Returns:
        The domain schedule.
    """
    return Schedule(
        id=str(row["id"]),
        name=str(row["name"]),
        enabled=bool(row["enabled"]),
        days=mask_to_days(int(row["days_mask"])),
        start_minute=int(row["start_minute"]),
        duration_seconds=int(row["duration_seconds"]),
        zone_ids=tuple(json.loads(str(row["zone_ids"]))),
        pump_id=str(row["pump_object_id"]),
        colour=str(row["colour"]),
        rain_window=str(row["rain_window"]),
        anchor=str(row["anchor"]),
        sun_offset_minutes=int(row["sun_offset_minutes"]),
    )


def _stored_weather(connection: sqlite3.Connection, row: sqlite3.Row) -> StoredWeather:
    """Load the hours and days of one forecast row.

    Args:
        connection: Open database.
        row: A ``forecast`` header.

    Returns:
        The forecast as the yard and the reports page already read it.
    """
    forecast_id = int(row["id"])
    days = connection.execute(
        """
        SELECT date, temperature_max_c, temperature_min_c, weather_code, precipitation_mm
        FROM forecast_day WHERE forecast_id = ?
        ORDER BY date
        """,
        (forecast_id,),
    ).fetchall()
    hours = connection.execute(
        """
        SELECT time, temperature_c, precipitation_mm, weather_code, cloud_cover
        FROM forecast_hour WHERE forecast_id = ?
        ORDER BY time
        """,
        (forecast_id,),
    ).fetchall()
    return StoredWeather(
        _from_millis(int(row["fetched_at"])),
        float(row["latitude"]),
        float(row["longitude"]),
        str(row["timezone"]),
        Forecast(
            tuple(_hour_point(item) for item in hours),
            tuple(_day_point(item) for item in days),
        ),
    )


def _insert_forecast_parts(connection: sqlite3.Connection, forecast_id: int, forecast: Forecast) -> None:
    """Insert the days and hours of one forecast.

    Args:
        connection: Open database. The caller commits.
        forecast_id: Header row.
        forecast: Accepted hours and days.
    """
    for day in forecast.daily:
        connection.execute(
            """
            INSERT INTO forecast_day (
                forecast_id, date, temperature_max_c, temperature_min_c,
                weather_code, precipitation_mm
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                forecast_id,
                day.date,
                day.temperature_max_c,
                day.temperature_min_c,
                day.weather_code,
                day.precipitation_mm,
            ),
        )
    for hour in forecast.hourly:
        connection.execute(
            """
            INSERT INTO forecast_hour (
                forecast_id, time, temperature_c, precipitation_mm,
                weather_code, cloud_cover
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                forecast_id,
                hour.time,
                hour.temperature_c,
                hour.precipitation_mm,
                hour.weather_code,
                hour.cloud_cover,
            ),
        )


def _day_point(row: sqlite3.Row) -> DayPoint:
    """Build one daily point.

    Args:
        row: A ``forecast_day`` row.

    Returns:
        The domain point. A null reading stays missing.
    """
    return DayPoint(
        str(row["date"]),
        _optional_float(row["temperature_max_c"]),
        _optional_float(row["temperature_min_c"]),
        _optional_int(row["weather_code"]),
        _optional_float(row["precipitation_mm"]),
    )


def _hour_point(row: sqlite3.Row) -> HourPoint:
    """Build one hourly point.

    Args:
        row: A ``forecast_hour`` row.

    Returns:
        The domain point. A null reading stays missing.
    """
    return HourPoint(
        str(row["time"]),
        _optional_float(row["temperature_c"]),
        _optional_float(row["precipitation_mm"]),
        _optional_int(row["weather_code"]),
        _optional_float(row["cloud_cover"]),
    )


def _optional_float(value: object) -> float | None:
    """Return a stored number, or None when the cell is null.

    Args:
        value: A SQLite real, or None.

    Returns:
        The float, or None.
    """
    if value is None:
        return None
    return float(value)  # type: ignore[arg-type]


def _optional_int(value: object) -> int | None:
    """Return a stored integer, or None when the cell is null.

    Args:
        value: A SQLite integer, or None.

    Returns:
        The int, or None.
    """
    if value is None:
        return None
    return int(value)  # type: ignore[arg-type]


def _optional_millis(instant: datetime | None) -> int | None:
    """Convert an optional instant to unix milliseconds.

    Args:
        instant: Aware datetime, or None.

    Returns:
        Whole milliseconds, or None.
    """
    if instant is None:
        return None
    return _millis(instant)


def _optional_instant(value: object) -> datetime | None:
    """Convert a nullable millisecond column to UTC.

    Args:
        value: Stored integer, or None.

    Returns:
        An aware UTC datetime, or None.
    """
    if value is None:
        return None
    return _from_millis(int(value))  # type: ignore[arg-type]


def _log_row(row: sqlite3.Row) -> MqttLogRow:
    """Build one log row from a selected line.

    Args:
        row: A ``mqtt_message`` row. Direction is stored as 0 or 1.

    Returns:
        The stored line. Direction is ``in`` or ``out``.
    """
    object_id = row["object_id"]
    stored_slot = row["slot"]
    return MqttLogRow(
        prefix=str(row["prefix"]),
        slot=None if stored_slot is None else int(stored_slot),
        direction=_direction_name(row["direction"]),
        topic=str(row["topic"]),
        payload=str(row["payload"]),
        object_id=None if object_id is None else str(object_id),
        received_at=_from_millis(int(row["received_at"])),
    )


_DEVICE_COLUMN = {
    "sensor": ("reading", "sensor_id", True),
    "solenoid": ("solenoid_report", "solenoid_id", False),
    "pump": ("pump_report", "pump_id", False),
}


def _history_sql(kind: str, where: str, order: str = "ORDER BY received_at, id") -> str:
    """Build a reading query for one device kind.

    Args:
        kind: ``sensor``, ``solenoid``, or ``pump``.
        where: Filter. ``{device}`` is the device column.
        order: Trailing order clause.

    Returns:
        The SQL text. A sensor selection includes the raw count.
    """
    table, column, has_value = _DEVICE_COLUMN[kind]
    value = ", value" if has_value else ""
    clause = where.format(device=column)
    return f"SELECT state_id, received_at{value} FROM {table} WHERE {clause} {order}"


def _points(kind: str, rows: Sequence[sqlite3.Row]) -> list[SamplePoint]:
    """Rebuild canonical payload text from stored state ids.

    Args:
        kind: ``sensor``, ``solenoid``, or ``pump``.
        rows: Selected history rows.

    Returns:
        Points in the row order.
    """
    points: list[SamplePoint] = []
    for row in rows:
        state_id = int(row["state_id"])
        if kind == "sensor":
            raw = row["value"]
            text = sensor_text(state_id, None if raw is None else int(raw))
        elif kind == "solenoid":
            text = solenoid_text(state_id)
        else:
            text = pump_text(state_id)
        points.append(SamplePoint(_from_millis(int(row["received_at"])), text))
    return points


def _direction_code(direction: str) -> int:
    """Store ``in`` as 0 and ``out`` as 1.

    Args:
        direction: Wire direction.

    Returns:
        The integer stored on ``mqtt_message``.
    """
    return 0 if direction == "in" else 1


def _direction_name(value: object) -> str:
    """Return the wire direction for a stored integer.

    Args:
        value: ``0`` or ``1``.

    Returns:
        ``in`` or ``out``.
    """
    return "in" if int(value) == 0 else "out"  # type: ignore[arg-type]


def _millis(instant: datetime) -> int:
    """Convert an instant to unix milliseconds.

    Args:
        instant: Aware datetime.

    Returns:
        Whole milliseconds since the epoch.
    """
    return int(instant.timestamp() * 1000)


def _from_millis(value: int) -> datetime:
    """Convert unix milliseconds to an aware UTC instant.

    Args:
        value: Whole milliseconds since the epoch.

    Returns:
        An aware UTC datetime.
    """
    return datetime.fromtimestamp(value / 1000, tz=timezone.utc)
