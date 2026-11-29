"""The process serves the built page without hiding the API."""

import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig
from watering_dashboard.page import default_page_dist, resolve_page_file


def _config() -> AppConfig:
    """Return settings that do not open a broker.

    Returns:
        A memory-database config.
    """
    return AppConfig(
        bind="127.0.0.1",
        port=8080,
        cookie_secure=False,
        mqtt_host="127.0.0.1",
        mqtt_port=1883,
        mqtt_username="dashboard",
        mqtt_password="replace-me",
        prefixes=("watering",),
        sqlite_path="",
    )


def _dist(tmp_path: Path) -> Path:
    """Write a tiny built page.

    Args:
        tmp_path: Directory owned by the test.

    Returns:
        The dist directory.
    """
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_bytes(b"<div id=\"root\">built-marker</div>")
    (dist / "assets" / "app.js").write_bytes(b"console.log(1)\n")
    (dist / "ok.txt").write_bytes(b"plain")
    return dist


def test_built_page_serves_the_index_assets_and_client_paths(tmp_path: Path) -> None:
    """A built dist is the page. A path with no file returns that same index."""
    app = create_app(_config(), start_mqtt=False, page_dist=_dist(tmp_path))
    with TestClient(app) as client:
        index = client.get("/")
        assert index.status_code == 200
        assert "text/html" in index.headers["content-type"]
        assert "built-marker" in index.text
        asset = client.get("/assets/app.js")
        assert asset.status_code == 200
        assert asset.text == "console.log(1)\n"
        assert client.get("/ok.txt").text == "plain"
        fallback = client.get("/settings")
        assert fallback.status_code == 200
        assert "built-marker" in fallback.text
        missing = client.get("/assets/missing.js")
        assert missing.status_code == 404
        assert "built-marker" not in missing.text
        assert client.get("/favicon.ico").status_code == 404


def test_page_does_not_replace_the_api_or_the_database(tmp_path: Path) -> None:
    """`/api` and `/db` stay on their own handlers when the page is built."""
    app = create_app(_config(), start_mqtt=False, page_dist=_dist(tmp_path))
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {"ok": True, "mqtt_connected": False}
        missing = client.get("/api/not-a-route")
        assert missing.status_code == 404
        assert "built-marker" not in missing.text
        database = client.get("/db")
        assert database.status_code == 401
        assert "built-marker" not in database.text


def test_missing_build_explains_and_keeps_the_api(tmp_path: Path) -> None:
    """Without index.html, `/` names the update command and `/api` still answers."""
    app = create_app(_config(), start_mqtt=False, page_dist=tmp_path / "empty")
    with TestClient(app) as client:
        page = client.get("/")
        assert page.status_code == 503
        assert "deploy/update" in page.text
        assert client.get("/api/health").json() == {"ok": True, "mqtt_connected": False}


def test_startup_names_the_database(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    """Startup logs the database file and the schema version."""
    path = tmp_path / "dashboard.sqlite"
    config = AppConfig(
        bind="127.0.0.1",
        port=8080,
        cookie_secure=False,
        mqtt_host="127.0.0.1",
        mqtt_port=1883,
        mqtt_username="dashboard",
        mqtt_password="replace-me",
        prefixes=("watering",),
        sqlite_path=str(path),
    )
    app = create_app(config, start_mqtt=False)
    with caplog.at_level(logging.INFO, logger="watering_dashboard.app"):
        with TestClient(app):
            pass
    assert f"database {path} schema 16" in caplog.text


def test_default_page_dist_is_the_repository_build() -> None:
    """The service serves web/dist beside the server directory."""
    assert default_page_dist().parts[-2:] == ("web", "dist")


def test_resolve_page_file_stays_inside_the_build(tmp_path: Path) -> None:
    """A path that climbs out of dist is not a page file."""
    dist = _dist(tmp_path)
    secret = tmp_path / "secret.txt"
    secret.write_text("nope", encoding="utf-8")
    assert resolve_page_file(dist, "ok.txt") == dist / "ok.txt"
    assert resolve_page_file(dist, "") is None
    assert resolve_page_file(dist, "../secret.txt") is None
    assert resolve_page_file(dist, "assets/../../secret.txt") is None
