"""SQLite rows for commands and the yard.

Version 1 is the operator, sessions, controllers, the hardware cache, and
desired bits. Version 2 adds the layout and the binding set. Version 3
adds the site, the schedules, and the schedule runtime. Version 4 adds
history series and samples. Version 5 adds a schedule colour. Version 6
adds a controller display name and the MQTT message log. Version 7 adds
``desired_sensor``, one row per input held off. Version 8 adds
``channel_cache.fault_reason``. Version 9 adds the command repeat and
the override limit on ``site``. Version 10 adds the weather switches
on ``site`` and the forecast row.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timezone

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.history import SamplePoint, should_store_sample
from watering_dashboard.domain.schedule import (
    Schedule,
    ScheduleRuntime,
    Site,
    days_to_mask,
    mask_to_days,
)
from watering_dashboard.domain.mqtt_log import LOG_RETENTION
from watering_dashboard.domain.weather import (
    StoredWeather,
    forecast_document,
    forecast_from_document,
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
        slot: Motherboard slot.
        direction: ``in`` or ``out``.
        topic: Full topic.
        payload: Payload text.
        object_id: Yard object linked to the channel then, or None.
        received_at: When the message was handled.
    """

    prefix: str
    slot: int
    direction: str
    topic: str
    payload: str
    object_id: str | None
    received_at: datetime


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

    def migrate(self) -> None:
        """Create version 1, then advance through history.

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
        if version > 11:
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
        slot: int,
        direction: str,
        topic: str,
        payload: str,
        object_id: str | None,
        received_at: datetime,
    ) -> None:
        """Store one MQTT line and drop lines older than the log window.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            direction: ``in`` or ``out``.
            topic: Full topic.
            payload: Payload text.
            object_id: Yard object linked to the channel then, or None.
            received_at: When the message was handled. Lines received more
                than fourteen days before this instant are deleted.
                History samples are left in place.
        """
        cutoff = _millis(received_at - LOG_RETENTION)
        self._connection.execute("DELETE FROM mqtt_log WHERE received_at < ?", (cutoff,))
        self._connection.execute(
            """
            INSERT INTO mqtt_log (
                prefix, slot, direction, topic, payload, object_id, received_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (prefix, slot, direction, topic, payload, object_id, _millis(received_at)),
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
            slot: Motherboard slot, or None for every bay on the prefix.
            limit: Maximum rows. The newest stay.

        Returns:
            Rows newest first. A slot narrows the same store the bay log
            uses. It is not a filter of a shorter mixed list.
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
            FROM mqtt_log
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
            FROM mqtt_log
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
            kind: ``sensor`` or ``pump``.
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
                   weather_interval_hours, weather_rain_mm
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
                weather_interval_hours, weather_rain_mm
            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                weather_rain_mm = excluded.weather_rain_mm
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
            ),
        )
        self._connection.commit()

    def load_weather(self) -> StoredWeather | None:
        """Return the stored forecast.

        Returns:
            The last accepted forecast, or None when no reading has been
            stored. A document this process cannot read is None.
        """
        row = self._connection.execute(
            """
            SELECT fetched_at, latitude, longitude, timezone, document
            FROM weather WHERE id = 1
            """
        ).fetchone()
        if row is None:
            return None
        try:
            forecast = forecast_from_document(json.loads(str(row["document"])))
        except (ValueError, json.JSONDecodeError):
            return None
        return StoredWeather(
            _from_millis(int(row["fetched_at"])),
            float(row["latitude"]),
            float(row["longitude"]),
            str(row["timezone"]),
            forecast,
        )

    def save_weather(self, stored: StoredWeather) -> None:
        """Replace the stored forecast.

        Args:
            stored: The forecast to keep. Its time is the moment the
                readings were accepted.
        """
        self._connection.execute(
            """
            INSERT INTO weather (
                id, fetched_at, latitude, longitude, timezone, document
            ) VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET
                fetched_at = excluded.fetched_at,
                latitude = excluded.latitude,
                longitude = excluded.longitude,
                timezone = excluded.timezone,
                document = excluded.document
            """,
            (
                _millis(stored.fetched_at),
                stored.latitude,
                stored.longitude,
                stored.timezone,
                json.dumps(forecast_document(stored.forecast)),
            ),
        )
        self._connection.commit()

    def list_schedules(self) -> list[Schedule]:
        """Return every schedule, ordered by name then id.

        Returns:
            Stored schedules.
        """
        rows = self._connection.execute(
            """
            SELECT id, name, enabled, days_mask, start_minute, duration_seconds,
                   zone_ids, pump_object_id, colour
            FROM schedule
            ORDER BY name, id
            """
        ).fetchall()
        return [
            Schedule(
                id=str(row["id"]),
                name=str(row["name"]),
                enabled=bool(row["enabled"]),
                days=mask_to_days(int(row["days_mask"])),
                start_minute=int(row["start_minute"]),
                duration_seconds=int(row["duration_seconds"]),
                zone_ids=tuple(json.loads(str(row["zone_ids"]))),
                pump_id=str(row["pump_object_id"]),
                colour=str(row["colour"]),
            )
            for row in rows
        ]

    def insert_schedule(self, schedule: Schedule) -> None:
        """Insert one schedule.

        Args:
            schedule: Schedule to store. The id is new.
        """
        self._connection.execute(
            """
            INSERT INTO schedule (
                id, name, enabled, days_mask, start_minute, duration_seconds,
                zone_ids, pump_object_id, colour
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            _schedule_values(schedule),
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
                duration_seconds = ?, zone_ids = ?, pump_object_id = ?, colour = ?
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
                schedule.id,
            ),
        )
        self._connection.commit()
        return cursor.rowcount > 0

    def delete_schedule(self, schedule_id: str) -> bool:
        """Delete one schedule and its runtime.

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
            "DELETE FROM schedule WHERE id = ?",
            (schedule_id,),
        )
        self._connection.commit()
        return cursor.rowcount > 0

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
                   occurrence_start, pump_started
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
                occurrence_start, pump_started
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (schedule_id) DO UPDATE SET
                phase = excluded.phase,
                phase_deadline = excluded.phase_deadline,
                suppressed_occurrence_start = excluded.suppressed_occurrence_start,
                occurrence_start = excluded.occurrence_start,
                pump_started = excluded.pump_started
            """,
            (
                schedule_id,
                runtime.phase,
                _optional_millis(runtime.phase_deadline),
                _optional_millis(runtime.suppressed_occurrence_start),
                _optional_millis(runtime.occurrence_start),
                int(runtime.pump_started),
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
    ) -> bool:
        """Store one report when the sampling rule says to.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: ``slot``, ``sensor``, ``solenoid``, or ``pump``.
            channel: Channel index. None for a slot line or a pump.
            payload: Canonical MQTT text.
            received_at: When this process handled the message.

        Returns:
            True when a row was inserted.
        """
        series_id = self._series_id(prefix, slot, kind, channel)
        row = self._connection.execute(
            """
            SELECT payload, received_at FROM sample
            WHERE series_id = ?
            ORDER BY received_at DESC, id DESC
            LIMIT 1
            """,
            (series_id,),
        ).fetchone()
        previous_payload = None if row is None else str(row["payload"])
        previous_at = None if row is None else _from_millis(int(row["received_at"]))
        if not should_store_sample(previous_payload, previous_at, payload, received_at):
            return False
        self._connection.execute(
            "INSERT INTO sample (series_id, payload, received_at) VALUES (?, ?, ?)",
            (series_id, payload, _millis(received_at)),
        )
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
        """Return stored samples in ``[range_start, range_end)``.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Series kind.
            channel: Channel index. None for a pump.
            range_start: Inclusive start.
            range_end: Exclusive end.

        Returns:
            Points in time order. An unknown series is an empty list.
        """
        series_id = self._find_series_id(prefix, slot, kind, channel)
        if series_id is None:
            return []
        rows = self._connection.execute(
            """
            SELECT payload, received_at FROM sample
            WHERE series_id = ? AND received_at >= ? AND received_at < ?
            ORDER BY received_at, id
            """,
            (series_id, _millis(range_start), _millis(range_end)),
        ).fetchall()
        return [
            SamplePoint(_from_millis(int(row["received_at"])), str(row["payload"]))
            for row in rows
        ]

    def sample_before(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
        range_start: datetime,
    ) -> SamplePoint | None:
        """Return the last sample strictly before a range.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Series kind.
            channel: Channel index. None for a pump.
            range_start: Exclusive upper bound.

        Returns:
            The previous point, or None.
        """
        series_id = self._find_series_id(prefix, slot, kind, channel)
        if series_id is None:
            return None
        row = self._connection.execute(
            """
            SELECT payload, received_at FROM sample
            WHERE series_id = ? AND received_at < ?
            ORDER BY received_at DESC, id DESC
            LIMIT 1
            """,
            (series_id, _millis(range_start)),
        ).fetchone()
        if row is None:
            return None
        return SamplePoint(_from_millis(int(row["received_at"])), str(row["payload"]))

    def delete_samples_before(self, cutoff: datetime, limit: int = 5000) -> int:
        """Delete one batch of samples older than ``cutoff``.

        Args:
            cutoff: Exclusive upper bound. Rows at this instant stay.
            limit: Maximum rows in this transaction.

        Returns:
            How many rows were deleted. Fewer than ``limit`` means the
            caller can stop.
        """
        cursor = self._connection.execute(
            """
            DELETE FROM sample WHERE id IN (
                SELECT id FROM sample
                WHERE received_at < ?
                ORDER BY received_at, id
                LIMIT ?
            )
            """,
            (_millis(cutoff), limit),
        )
        self._connection.commit()
        return int(cursor.rowcount)

    def _series_id(self, prefix: str, slot: int, kind: str, channel: int | None) -> int:
        """Return the series id, creating it when this is the first report.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Series kind.
            channel: Channel index. None for a slot line or a pump.

        Returns:
            The series primary key.
        """
        found = self._find_series_id(prefix, slot, kind, channel)
        if found is not None:
            return found
        cursor = self._connection.execute(
            "INSERT INTO series (prefix, slot, kind, channel) VALUES (?, ?, ?, ?)",
            (prefix, slot, kind, channel),
        )
        return int(cursor.lastrowid)

    def _find_series_id(
        self,
        prefix: str,
        slot: int,
        kind: str,
        channel: int | None,
    ) -> int | None:
        """Find a series without creating one.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            kind: Series kind.
            channel: Channel index. None matches a null channel.

        Returns:
            The series id, or None.
        """
        row = self._connection.execute(
            """
            SELECT id FROM series
            WHERE prefix = ? AND slot = ? AND kind = ?
              AND IFNULL(channel, -1) = IFNULL(?, -1)
            """,
            (prefix, slot, kind, channel),
        ).fetchone()
        if row is None:
            return None
        return int(row["id"])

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
    )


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
        row: A ``mqtt_log`` row.

    Returns:
        The stored line.
    """
    object_id = row["object_id"]
    return MqttLogRow(
        prefix=str(row["prefix"]),
        slot=int(row["slot"]),
        direction=str(row["direction"]),
        topic=str(row["topic"]),
        payload=str(row["payload"]),
        object_id=None if object_id is None else str(object_id),
        received_at=_from_millis(int(row["received_at"])),
    )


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
