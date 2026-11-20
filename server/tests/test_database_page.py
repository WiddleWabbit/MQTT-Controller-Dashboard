"""Plain HTML view of the SQLite tables."""

import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient
from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig
from watering_dashboard.persistence.browser import DatabaseBrowser
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository


class _FastHasher:
    """Stand-in hasher so these tests do not run argon2."""

    def hash(self, password: str) -> str:
        """Store the password with a prefix.

        Args:
            password: Operator password.

        Returns:
            A reversible stand-in hash.
        """
        return f"fast:{password}"

    def verify(self, stored: str, password: str) -> bool:
        """Compare a stand-in hash.

        Args:
            stored: Value from ``hash``.
            password: Presented password.

        Returns:
            True when the password matches.
        """
        return stored == f"fast:{password}"


def _app(sqlite_path: str = ""):
    """Build an app that does not open MQTT.

    Args:
        sqlite_path: Database file. Empty uses a private memory database.

    Returns:
        The application.
    """
    config = AppConfig(
        bind="127.0.0.1",
        port=8080,
        cookie_secure=False,
        mqtt_host="127.0.0.1",
        mqtt_port=1883,
        mqtt_username="dashboard",
        mqtt_password="replace-me",
        prefixes=("watering",),
        sqlite_path=sqlite_path,
    )
    return create_app(
        config,
        start_mqtt=False,
        hasher=_FastHasher(),
        login_delay=_no_delay,
    )


async def _no_delay(_seconds: float) -> None:
    """Skip the login wait.

    Args:
        _seconds: The delay the production path would sleep.
    """


def _login(client: TestClient) -> None:
    """Create the operator from loopback so later requests are signed in.

    Args:
        client: Open test client.
    """
    client._transport.client = ("127.0.0.1", 50000)  # type: ignore[attr-defined]
    response = client.post("/api/setup", json={"password": "correct-horse"})
    assert response.status_code == 201, response.text


def _browser() -> tuple[sqlite3.Connection, DatabaseBrowser]:
    """Open a migrated in-memory database.

    Returns:
        The connection and a browser on it. The test process discards both.
    """
    connection = connect("")
    Repository(connection).migrate()
    return connection, DatabaseBrowser(connection)


def test_browser_lists_user_tables_and_reads_one_page() -> None:
    """The reader counts user tables and returns one site row."""
    _connection, browser = _browser()
    counts = {item.name: item.row_count for item in browser.tables()}
    assert counts["site"] == 1
    assert counts["schema_version"] == 1
    assert "sqlite_master" not in counts
    assert "sqlite_sequence" not in counts
    shown = browser.page("site", 0, 100)
    assert shown is not None
    timezone = shown.rows[0][shown.columns.index("timezone")]
    assert timezone == "UTC"
    empty = browser.page("reading", 0, 100)
    assert empty is not None
    assert empty.total == 0
    assert empty.rows == ()
    assert "sensor_id" in empty.columns
    assert "value" in empty.columns


def test_browser_rejects_names_that_are_not_tables() -> None:
    """A name that is not a listed identifier does not run as SQL."""
    _connection, browser = _browser()
    assert browser.page("nope", 0, 10) is None
    assert browser.page("site;drop", 0, 10) is None
    assert browser.page("1bad", 0, 10) is None
    shown = browser.page("site", 0, 10)
    assert shown is not None
    assert shown.rows[0][shown.columns.index("timezone")] == "UTC"


def test_browser_keeps_null_distinct_from_an_empty_string() -> None:
    """A missing cell and a blank string stay different values."""
    connection, browser = _browser()
    connection.execute(
        "INSERT INTO controller (prefix, created_at, name) VALUES ('watering', 0, 'watering')"
    )
    connection.execute(
        """
        INSERT INTO mqtt_message (
            received_at, prefix, slot, direction, topic, payload, object_id
        ) VALUES (1, 'watering', 1, 0, 't', 'plain', NULL)
        """
    )
    connection.execute(
        """
        INSERT INTO mqtt_message (
            received_at, prefix, slot, direction, topic, payload, object_id
        ) VALUES (2, 'watering', 1, 0, 't', '<script>', '')
        """
    )
    connection.commit()
    shown = browser.page("mqtt_message", 0, 10)
    assert shown is not None
    payload = shown.columns.index("payload")
    object_id = shown.columns.index("object_id")
    assert shown.rows[0][payload] == "<script>"
    assert shown.rows[0][object_id] == ""
    assert shown.rows[1][payload] == "plain"
    assert shown.rows[1][object_id] is None


def test_browser_clamps_the_page_and_returns_newest_rowid_first() -> None:
    """A request for more than 500 rows is clamped, newest rowid first."""
    connection, browser = _browser()
    connection.execute("CREATE TABLE page_probe (label TEXT NOT NULL)")
    for index in range(501):
        connection.execute(
            "INSERT INTO page_probe (label) VALUES (?)",
            (f"s{index:03d}",),
        )
    connection.commit()
    shown = browser.page("page_probe", 0, 9999)
    assert shown is not None
    assert shown.limit == 500
    assert shown.offset == 0
    assert shown.total == 501
    assert len(shown.rows) == 500
    label = shown.columns.index("label")
    assert shown.rows[0][label] == "s500"
    assert shown.rows[-1][label] == "s001"
    middle = browser.page("page_probe", 1, 1)
    assert middle is not None
    assert middle.rows[0][middle.columns.index("label")] == "s499"
    clamped = browser.page("page_probe", -4, 0)
    assert clamped is not None
    assert clamped.offset == 0
    assert clamped.limit == 1


def test_index_lists_tables_and_counts_after_login() -> None:
    """The index names user tables and their counts, and skips SQLite internals."""
    app = _app()
    with TestClient(app) as client:
        _login(client)
        page = client.get("/db")
        assert page.status_code == 200
        assert "text/html" in page.headers["content-type"]
        assert "styles.css" not in page.text
        assert "sqlite_master" not in page.text
        assert "sqlite_sequence" not in page.text
        site = next(part for part in page.text.split("<tr>") if 'href="/db/site"' in part)
        version = next(
            part for part in page.text.split("<tr>") if 'href="/db/schema_version"' in part
        )
        assert "<td>1</td>" in site
        assert "<td>1</td>" in version


def test_table_page_escapes_text_and_distinguishes_null(tmp_path: Path) -> None:
    """A script tag is escaped, and null is not the same cell as an empty string."""
    path = tmp_path / "dashboard.sqlite"
    app = _app(str(path))
    with TestClient(app) as client:
        _login(client)
        _insert_cells(path)
        page = client.get("/db/mqtt_message")
        assert page.status_code == 200
        assert "<script>" not in page.text
        assert "&lt;script&gt;" in page.text
        script_row = next(part for part in page.text.split("<tr>") if "&lt;script&gt;" in part)
        plain_row = next(part for part in page.text.split("<tr>") if "<td>plain</td>" in part)
        assert "<td></td>" in script_row
        assert "<em>null</em>" not in script_row
        assert "<em>null</em>" in plain_row
        blob = client.get("/db/blob_probe")
        assert blob.status_code == 200
        assert "<em>blob (2 bytes)</em>" in blob.text


def test_empty_table_still_shows_its_columns() -> None:
    """A table with no rows still names its columns."""
    app = _app()
    with TestClient(app) as client:
        _login(client)
        page = client.get("/db/reading")
        assert page.status_code == 200
        assert "<th>sensor_id</th>" in page.text
        assert "<th>value</th>" in page.text
        assert "0 rows." in page.text
        assert "No rows." in page.text
        assert "<td>" not in page.text


def test_offset_limit_and_clamp_are_links(tmp_path: Path) -> None:
    """The next link uses the clamped page, and one offset returns that row."""
    path = tmp_path / "dashboard.sqlite"
    app = _app(str(path))
    with TestClient(app) as client:
        _login(client)
        _insert_states(path)
        first = client.get("/db/sensor_state", params={"limit": 1})
        assert "<td>s500</td>" in first.text
        assert "<td>s499</td>" not in first.text
        assert 'href="/db/sensor_state?offset=1&amp;limit=1"' in first.text
        assert "previous" not in first.text
        second = client.get("/db/sensor_state", params={"offset": 1, "limit": 1})
        assert "<td>s499</td>" in second.text
        assert "<td>s500</td>" not in second.text
        assert 'href="/db/sensor_state?offset=0&amp;limit=1"' in second.text
        assert 'href="/db/sensor_state?offset=2&amp;limit=1"' in second.text
        wide = client.get("/db/sensor_state", params={"limit": 9999})
        assert "limit=9999" not in wide.text
        assert 'href="/db/sensor_state?offset=500&amp;limit=500"' in wide.text
        assert "<td>s500</td>" in wide.text
        assert "<td>s000</td>" not in wide.text
        assert "Showing 1-500." in wide.text


def test_unknown_names_are_not_found_and_leave_the_site_row() -> None:
    """A bad table name is 404 and the site row is still there."""
    app = _app()
    with TestClient(app) as client:
        _login(client)
        assert client.get("/db/nope").status_code == 404
        assert client.get("/db/site;drop").status_code == 404
        assert client.get("/db/1bad").status_code == 404
        site = client.get("/db/site")
        assert site.status_code == 200
        assert "<td>UTC</td>" in site.text
        assert client.post("/db/site").status_code == 405


def test_signed_out_page_does_not_name_a_table() -> None:
    """Without a session the viewer answers 401 and lists nothing."""
    app = _app()
    with TestClient(app) as client:
        listing = client.get("/db")
        table = client.get("/db/site")
        assert listing.status_code == 401
        assert table.status_code == 401
        assert "schema_version" not in listing.text
        assert "<table" not in listing.text
        assert "UTC" not in table.text
        assert "schema_version" not in table.text


def _insert_cells(path: Path) -> None:
    """Insert a null, an empty string, a script payload, and a blob.

    Args:
        path: Database file the running app already migrated.
    """
    connection = connect(str(path))
    try:
        connection.execute(
            """
            INSERT INTO mqtt_message (
                received_at, prefix, slot, direction, topic, payload, object_id
            ) VALUES (1, 'watering', 1, 0, 't', 'plain', NULL)
            """
        )
        connection.execute(
            """
            INSERT INTO mqtt_message (
                received_at, prefix, slot, direction, topic, payload, object_id
            ) VALUES (2, 'watering', 1, 0, 't', '<script>', '')
            """
        )
        connection.execute("CREATE TABLE blob_probe (payload BLOB)")
        connection.execute(
            "INSERT INTO blob_probe (payload) VALUES (?)",
            (b"\xab\xcd",),
        )
        connection.commit()
    finally:
        connection.close()


def _insert_states(path: Path) -> None:
    """Insert 501 sensor-state names, ``s000`` first.

    Args:
        path: Database file the running app already migrated.
    """
    connection = connect(str(path))
    try:
        for index in range(501):
            connection.execute(
                "INSERT INTO sensor_state (name) VALUES (?)",
                (f"s{index:03d}",),
            )
        connection.commit()
    finally:
        connection.close()
