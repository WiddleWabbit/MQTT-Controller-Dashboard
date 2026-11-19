"""Forward schema changes after version 1.

Version 1 is created by the repository. Version 2 adds the yard tables.
Version 3 adds the site, schedules, and schedule runtime. Version 4 adds
the history series and samples. Version 5 adds ``schedule.colour``.
Version 6 adds the controller name and the MQTT log. Version 7 adds
``desired_sensor``. Version 8 adds ``channel_cache.fault_reason``.
Version 9 adds the command repeat and the override limit on ``site``.
Version 10 adds the weather switches on ``site`` and the forecast row.
Version 11 adds ``site.weather_rain_mm``.
"""

from __future__ import annotations

import json
import sqlite3

from watering_dashboard.domain.schedule import SCHEDULE_COLOURS
from watering_dashboard.domain.yard import layout_blob, starter_layout

_YARD = """
CREATE TABLE layout (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    document TEXT NOT NULL
);
CREATE TABLE binding_set (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL
);
CREATE TABLE binding (
    object_id TEXT PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER,
    channel INTEGER,
    kind TEXT NOT NULL
);
"""


def migrate_to_2(connection: sqlite3.Connection) -> None:
    """Add the yard tables and seed an empty binding set.

    Args:
        connection: Open dashboard database on version 1. The caller has
            not committed this step. A layout row that already exists is
            left alone.
    """
    connection.executescript(_YARD)
    connection.execute("UPDATE schema_version SET version = 2")
    existing = connection.execute("SELECT id FROM layout WHERE id = 1").fetchone()
    if existing is None:
        layout = starter_layout()
        connection.execute(
            "INSERT INTO layout (id, revision, document) VALUES (1, ?, ?)",
            (layout.revision, json.dumps(layout_blob(layout))),
        )
        connection.execute("INSERT INTO binding_set (id, revision) VALUES (1, 1)")
    connection.commit()


_SCHEDULES = """
CREATE TABLE site (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    timezone TEXT NOT NULL,
    latitude REAL,
    longitude REAL
);
CREATE TABLE schedule (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    days_mask INTEGER NOT NULL,
    start_minute INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    zone_ids TEXT NOT NULL,
    pump_object_id TEXT NOT NULL
);
CREATE TABLE schedule_runtime (
    schedule_id TEXT PRIMARY KEY,
    phase TEXT NOT NULL,
    phase_deadline INTEGER,
    suppressed_occurrence_start INTEGER,
    occurrence_start INTEGER,
    pump_started INTEGER NOT NULL
);
"""


def migrate_to_3(connection: sqlite3.Connection) -> None:
    """Add the site and schedule tables.

    Args:
        connection: Open dashboard database on version 2. The caller has
            not committed this step.
    """
    connection.executescript(_SCHEDULES)
    connection.execute(
        "INSERT INTO site (id, timezone, latitude, longitude) VALUES (1, 'UTC', NULL, NULL)"
    )
    connection.execute("UPDATE schema_version SET version = 3")
    connection.commit()


_HISTORY = """
CREATE TABLE series (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER NOT NULL,
    kind TEXT NOT NULL,
    channel INTEGER
);
CREATE UNIQUE INDEX series_identity ON series (prefix, slot, kind, IFNULL(channel, -1));
CREATE TABLE sample (
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES series(id),
    payload TEXT NOT NULL,
    received_at INTEGER NOT NULL
);
CREATE INDEX sample_series_time ON sample (series_id, received_at);
"""


def migrate_to_4(connection: sqlite3.Connection) -> None:
    """Add the history tables.

    Args:
        connection: Open dashboard database on version 3. The caller has
            not committed this step.
    """
    connection.executescript(_HISTORY)
    connection.execute("UPDATE schema_version SET version = 4")
    connection.commit()


def migrate_to_5(connection: sqlite3.Connection) -> None:
    """Add a schedule colour and spread existing rows across the palette.

    Args:
        connection: Open dashboard database on version 4. The caller has
            not committed this step. Rows already stored keep a token from
            ``SCHEDULE_COLOURS``, cycling in row order so they are not all
            the same colour.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(schedule)")}
    if "colour" not in columns:
        connection.execute("ALTER TABLE schedule ADD COLUMN colour TEXT NOT NULL DEFAULT 'royal'")
    rows = connection.execute("SELECT id FROM schedule ORDER BY rowid").fetchall()
    for index, row in enumerate(rows):
        connection.execute(
            "UPDATE schedule SET colour = ? WHERE id = ?",
            (SCHEDULE_COLOURS[index % len(SCHEDULE_COLOURS)], row["id"]),
        )
    connection.execute("UPDATE schema_version SET version = 5")
    connection.commit()


_MQTT_LOG = """
CREATE TABLE IF NOT EXISTS mqtt_log (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    topic TEXT NOT NULL,
    payload TEXT NOT NULL,
    object_id TEXT,
    received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mqtt_log_slot_time ON mqtt_log (prefix, slot, received_at);
CREATE INDEX IF NOT EXISTS mqtt_log_object_time ON mqtt_log (object_id, received_at);
"""


def migrate_to_6(connection: sqlite3.Connection) -> None:
    """Add a controller display name and the MQTT message log.

    Args:
        connection: Open dashboard database on version 5. The caller has
            not committed this step. A controller that has no name yet
            keeps its prefix as the display name until it is renamed.
            History samples are not touched.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(controller)")}
    if "name" not in columns:
        connection.execute("ALTER TABLE controller ADD COLUMN name TEXT NOT NULL DEFAULT ''")
    connection.execute("UPDATE controller SET name = prefix WHERE name = ''")
    connection.executescript(_MQTT_LOG)
    connection.execute("UPDATE schema_version SET version = 6")
    connection.commit()


_DESIRED_SENSOR = """
CREATE TABLE IF NOT EXISTS desired_sensor (
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    channel INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (prefix, slot, channel)
);
"""


def migrate_to_7(connection: sqlite3.Connection) -> None:
    """Add the sensor override table.

    Args:
        connection: Open dashboard database on version 6. A row means
            that input is held off. A missing row means default on.
            History samples are not touched.
    """
    connection.executescript(_DESIRED_SENSOR)
    connection.execute("UPDATE schema_version SET version = 7")
    connection.commit()


def migrate_to_8(connection: sqlite3.Connection) -> None:
    """Add the fault reason stored with a channel.

    Args:
        connection: Open dashboard database on version 7. Existing rows
            keep a null reason. A file that has no channel cache still
            advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(channel_cache)")}
    if columns and "fault_reason" not in columns:
        connection.execute("ALTER TABLE channel_cache ADD COLUMN fault_reason TEXT")
    connection.execute("UPDATE schema_version SET version = 8")
    connection.commit()


def migrate_to_9(connection: sqlite3.Connection) -> None:
    """Add command repeat and override columns to the site row.

    Args:
        connection: Open dashboard database on version 8. Existing rows
            gain the household defaults: repeat every 60 seconds, keep
            repeating offs, and clear overrides after two hours. A file
            that has no site table still advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
    additions = (
        ("pump_repeat_seconds", "INTEGER NOT NULL DEFAULT 60"),
        ("pump_repeat_off", "INTEGER NOT NULL DEFAULT 1"),
        ("solenoid_repeat_seconds", "INTEGER NOT NULL DEFAULT 60"),
        ("solenoid_repeat_off", "INTEGER NOT NULL DEFAULT 1"),
        ("override_seconds", "INTEGER DEFAULT 7200"),
    )
    for name, declaration in additions:
        if columns and name not in columns:
            connection.execute(f"ALTER TABLE site ADD COLUMN {name} {declaration}")
    connection.execute("UPDATE schema_version SET version = 9")
    connection.commit()


_WEATHER = """
CREATE TABLE IF NOT EXISTS weather (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    fetched_at INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    timezone TEXT NOT NULL,
    document TEXT NOT NULL
);
"""


def migrate_to_10(connection: sqlite3.Connection) -> None:
    """Add the weather switches and the forecast row.

    Args:
        connection: Open dashboard database on version 9. Existing site
            rows show the forecast and fetch it every 6 hours. A file
            that has no site table still advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
    additions = (
        ("weather_shown", "INTEGER NOT NULL DEFAULT 1"),
        ("weather_fetch", "INTEGER NOT NULL DEFAULT 1"),
        ("weather_interval_hours", "INTEGER NOT NULL DEFAULT 6"),
    )
    for name, declaration in additions:
        if columns and name not in columns:
            connection.execute(f"ALTER TABLE site ADD COLUMN {name} {declaration}")
    connection.executescript(_WEATHER)
    connection.execute("UPDATE schema_version SET version = 10")
    connection.commit()


def migrate_to_11(connection: sqlite3.Connection) -> None:
    """Add the yard rain minimum.

    Args:
        connection: Open dashboard database on version 10. Existing site
            rows need 0.5 mm before the yard draws rain. A file that has
            no site table still advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
    if columns and "weather_rain_mm" not in columns:
        connection.execute(
            "ALTER TABLE site ADD COLUMN weather_rain_mm REAL NOT NULL DEFAULT 0.5"
        )
    connection.execute("UPDATE schema_version SET version = 11")
    connection.commit()
