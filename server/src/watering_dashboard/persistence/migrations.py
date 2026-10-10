"""Forward schema changes after version 1.

Version 1 is created by the repository. Version 2 adds the yard tables.
Version 3 adds the site, schedules, and schedule runtime. Version 4 adds
the history series and samples.
"""

from __future__ import annotations

import json
import sqlite3

from watering_dashboard.domain.yard import layout_document, starter_layout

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
        document = layout_document(layout)
        connection.execute(
            "INSERT INTO layout (id, revision, document) VALUES (1, ?, ?)",
            (layout.revision, json.dumps(document["objects"])),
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
