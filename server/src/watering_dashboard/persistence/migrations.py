"""Forward schema changes after version 1.

Version 1 is created by the repository. This module adds the yard tables.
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
