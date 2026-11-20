"""Read-only listing of the dashboard tables.

The page uses this. The repository stays the place that knows each table.
"""

from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass


_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_PAGE_LIMIT = 500


@dataclass(frozen=True)
class TableSummary:
    """One user table and how many rows it holds.

    Args:
        name: Table name.
        row_count: Number of rows.
    """

    name: str
    row_count: int


@dataclass(frozen=True)
class TablePage:
    """One window of a table, newest ``rowid`` first.

    Args:
        name: Table name.
        columns: Column names in table order.
        rows: Cell values for this window. None is SQL null.
        total: Number of rows in the table.
        offset: First row of this window, after clamping.
        limit: Page size, after clamping.
    """

    name: str
    columns: tuple[str, ...]
    rows: tuple[tuple[object, ...], ...]
    total: int
    offset: int
    limit: int


class DatabaseBrowser:
    """SELECT-only view of the user tables on one connection."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        """Store the open connection.

        Args:
            connection: Dashboard database. The caller closes it.
        """
        self._connection = connection

    def tables(self) -> list[TableSummary]:
        """List user tables and a row count for each.

        Returns:
            Tables in name order. ``sqlite_%`` tables are left out.
        """
        self._release()
        try:
            summaries = []
            for name in self._names():
                row = self._connection.execute(
                    f"SELECT COUNT(*) AS n FROM {_quote(name)}"
                ).fetchone()
                count = 0 if row is None else int(row["n"])
                summaries.append(TableSummary(name, count))
            return summaries
        finally:
            self._release()

    def page(self, name: str, offset: int, limit: int) -> TablePage | None:
        """Return one window of a user table.

        Args:
            name: Table name. Anything that is not a listed identifier
                is refused before it is sent to SQLite.
            offset: Rows to skip. Below 0 starts at the first row.
            limit: Page size. Kept between 1 and 500.

        Returns:
            The window, or None when ``name`` is not a user table.
        """
        self._release()
        try:
            if name not in self._names():
                return None
            bounded_offset = max(0, offset)
            bounded_limit = min(_PAGE_LIMIT, max(1, limit))
            quoted = _quote(name)
            total_row = self._connection.execute(
                f"SELECT COUNT(*) AS n FROM {quoted}"
            ).fetchone()
            total = 0 if total_row is None else int(total_row["n"])
            cursor = self._connection.execute(
                f"SELECT * FROM {quoted} ORDER BY rowid DESC LIMIT ? OFFSET ?",
                (bounded_limit, bounded_offset),
            )
            columns = tuple(str(column[0]) for column in cursor.description or ())
            rows = tuple(tuple(row) for row in cursor.fetchall())
            return TablePage(
                name,
                columns,
                rows,
                total,
                bounded_offset,
                bounded_limit,
            )
        finally:
            self._release()

    def _names(self) -> list[str]:
        """Return user table names that are safe to quote.

        Returns:
            Names from ``sqlite_master``, in name order.
        """
        rows = self._connection.execute(
            """
            SELECT name FROM sqlite_master
            WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
            ORDER BY name
            """
        ).fetchall()
        return [str(row["name"]) for row in rows if _IDENT.fullmatch(str(row["name"]))]

    def _release(self) -> None:
        """End a leftover read so the next statement sees the latest commit.

        This connection is shared with the repository. A select starts a
        deferred transaction, and Python leaves it open. Rows committed
        after that stay invisible until the transaction ends.
        """
        self._connection.rollback()


def _quote(name: str) -> str:
    """Quote a table name that has already matched the identifier pattern.

    Args:
        name: Table name. It contains no quotes.

    Returns:
        The name wrapped in double quotes.
    """
    return '"' + name + '"'
