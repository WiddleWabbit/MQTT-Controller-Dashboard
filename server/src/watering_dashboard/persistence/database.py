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


def database_files(path: str) -> tuple[str, str, str]:
    """Return the database file and its WAL sidecars.

    Args:
        path: ``sqlite_path`` from the config. A leading ``/`` counts as
            absolute so the Pi path can be checked on any machine.

    Returns:
        The main file, the ``-wal`` file, and the ``-shm`` file, in the
        form the config wrote them.

    Raises:
        ValueError: ``path`` is empty, relative, or not a ``.sqlite`` file.
    """
    if not _absolute_sqlite(path):
        raise ValueError("sqlite_path must be an absolute .sqlite file")
    return (path, path + "-wal", path + "-shm")


def remove_database(path: str) -> None:
    """Delete the database file and its WAL sidecars.

    Args:
        path: ``sqlite_path`` from the config.

    Raises:
        ValueError: ``path`` is not one absolute ``.sqlite`` file, or one
            of those paths is a directory.
    """
    files = tuple(Path(name) for name in database_files(path))
    for file in files:
        if file.is_dir():
            raise ValueError(f"{file} is a directory")
    for file in files:
        if file.is_file():
            file.unlink()


def _absolute_sqlite(path: str) -> bool:
    """Return whether ``path`` is one absolute SQLite file.

    Args:
        path: Candidate ``sqlite_path``.

    Returns:
        True when the text ends in ``.sqlite`` and is absolute.
    """
    if path == "" or "\n" in path or not path.endswith(".sqlite"):
        return False
    if path.startswith("/"):
        return True
    return Path(path).is_absolute()
