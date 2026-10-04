"""Open the dashboard database."""

from __future__ import annotations

import sqlite3
from pathlib import Path


def connect(path: str) -> sqlite3.Connection:
    """Open SQLite with the dashboard pragmas.

    Args:
        path: File path. An empty string uses a private in-memory database.

    Returns:
        A connection with WAL, normal synchronous, foreign keys, and a
        five-second busy timeout. The caller closes it.
    """
    if path == "":
        connection = sqlite3.connect(":memory:")
    else:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA synchronous=NORMAL")
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA busy_timeout=5000")
    return connection
