"""Plain HTML pages that show the SQLite tables.

The React app does not link here. A browser opens ``/db`` on its own.
"""

from __future__ import annotations

import html
from collections.abc import Callable
from datetime import datetime

from fastapi import FastAPI, Request, Response
from fastapi.responses import HTMLResponse, PlainTextResponse

from watering_dashboard.auth import Accounts
from watering_dashboard.persistence.browser import DatabaseBrowser, TablePage, TableSummary

_SIGNED_OUT = "Sign in, then open this page again."


def install_database_routes(
    app: FastAPI,
    accounts: Accounts,
    browser: DatabaseBrowser,
    clock_now: Callable[[], datetime],
) -> None:
    """Attach the read-only table pages.

    Args:
        app: FastAPI application.
        accounts: Session check. The same cookie as a command.
        browser: Reader for the open database.
        clock_now: UTC clock used to test the session expiry.
    """
    if getattr(app.state, "database_page_installed", False):
        return
    app.state.database_page_installed = True

    def _signed_in(request: Request) -> bool:
        """Return whether the session cookie is live.

        Args:
            request: Current request.

        Returns:
            True when ``wd_session`` matches an unexpired row.
        """
        return accounts.authenticated(request.cookies.get("wd_session"), clock_now())

    @app.get("/db")
    async def list_tables(request: Request) -> Response:
        """List the user tables.

        Args:
            request: Current request.

        Returns:
            An HTML list, or 401 when the session is missing.
        """
        if not _signed_in(request):
            return PlainTextResponse(_SIGNED_OUT, status_code=401)
        return HTMLResponse(_index_html(browser.tables()))

    @app.get("/db/{table}")
    async def show_table(
        request: Request,
        table: str,
        offset: int = 0,
        limit: int = 100,
    ) -> Response:
        """Show one window of a table.

        Args:
            request: Current request.
            table: Table name from the path.
            offset: Rows to skip.
            limit: Page size. The reader clamps it.

        Returns:
            An HTML table, 401 when the session is missing, or 404 when
            the name is not a user table.
        """
        if not _signed_in(request):
            return PlainTextResponse(_SIGNED_OUT, status_code=401)
        shown = browser.page(table, offset, limit)
        if shown is None:
            return PlainTextResponse("No such table.", status_code=404)
        return HTMLResponse(_table_html(shown))


def _index_html(tables: list[TableSummary]) -> str:
    """Render the table list.

    Args:
        tables: Names and counts from the reader.

    Returns:
        A complete HTML document.
    """
    rows = "".join(
        "<tr>"
        f'<td><a href="/db/{html.escape(item.name)}">{html.escape(item.name)}</a></td>'
        f"<td>{item.row_count}</td>"
        "</tr>"
        for item in tables
    )
    return (
        '<!DOCTYPE html><html><head><meta charset="utf-8">'
        "<title>Database</title></head><body>"
        "<h1>Tables</h1>"
        '<table border="1"><tr><th>table</th><th>rows</th></tr>'
        f"{rows}</table></body></html>"
    )


def _table_html(shown: TablePage) -> str:
    """Render one table window.

    Args:
        shown: Columns, rows, and the clamped window.

    Returns:
        A complete HTML document.
    """
    head = "".join(f"<th>{html.escape(name)}</th>" for name in shown.columns)
    body = "".join(
        "<tr>" + "".join(_cell(value) for value in row) + "</tr>" for row in shown.rows
    )
    title = html.escape(shown.name)
    return (
        '<!DOCTYPE html><html><head><meta charset="utf-8">'
        f"<title>{title}</title></head><body>"
        '<p><a href="/db">Tables</a></p>'
        f"<h1>{title}</h1>"
        f"<p>{html.escape(_summary(shown))}</p>"
        f'<table border="1"><tr>{head}</tr>{body}</table>'
        f"{_links(shown)}</body></html>"
    )


def _summary(shown: TablePage) -> str:
    """Describe which rows this window holds.

    Args:
        shown: The window being rendered.

    Returns:
        A single line. An empty window says there are no rows.
    """
    if not shown.rows:
        return f"{shown.total} rows. No rows."
    start = shown.offset + 1
    end = shown.offset + len(shown.rows)
    return f"{shown.total} rows. Showing {start}-{end}."


def _links(shown: TablePage) -> str:
    """Return previous and next links for the rows outside this window.

    Args:
        shown: The window being rendered.

    Returns:
        A paragraph of links, or an empty string on a single window.
    """
    parts: list[str] = []
    if shown.offset > 0:
        previous = max(0, shown.offset - shown.limit)
        parts.append(_href(shown, previous, "previous"))
    if shown.offset + len(shown.rows) < shown.total:
        parts.append(_href(shown, shown.offset + shown.limit, "next"))
    if not parts:
        return ""
    return "<p>" + " ".join(parts) + "</p>"


def _href(shown: TablePage, offset: int, label: str) -> str:
    """Return one page link.

    Args:
        shown: Table and clamped page size.
        offset: Row offset for the link.
        label: Link text.

    Returns:
        An anchor element.
    """
    target = html.escape(f"/db/{shown.name}?offset={offset}&limit={shown.limit}")
    return f'<a href="{target}">{label}</a>'


def _cell(value: object) -> str:
    """Return one HTML cell.

    Args:
        value: SQLite value.

    Returns:
        A ``td`` element. None is the word null. Bytes are a length.
    """
    if value is None:
        return "<td><em>null</em></td>"
    if isinstance(value, (bytes, memoryview)):
        return f"<td><em>blob ({len(value)} bytes)</em></td>"
    return f"<td>{html.escape(str(value))}</td>"
