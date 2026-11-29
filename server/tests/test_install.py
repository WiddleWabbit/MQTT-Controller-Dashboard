"""Pi install facts: one database file, a reset, and the service unit."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from watering_dashboard.config import load_config
from watering_dashboard.persistence.database import connect, database_files, remove_database
from watering_dashboard.persistence.repository import Repository
from watering_dashboard.service_unit import (
    PI_DATABASE,
    broker_warning,
    inspect_config,
    render_unit,
)


def test_example_config_uses_the_pi_database_and_local_broker() -> None:
    """The committed example is the file the Pi install expects."""
    path = Path(__file__).resolve().parents[2] / "config.example.toml"
    loaded = load_config(path)
    assert loaded.sqlite_path == PI_DATABASE
    assert loaded.mqtt_host == "127.0.0.1"
    assert broker_warning(loaded.mqtt_host) is None


def test_database_files_names_the_wal_sidecars(tmp_path: Path) -> None:
    """Reset must delete the main file and both sidecars."""
    path = tmp_path / "dashboard.sqlite"
    assert database_files(str(path)) == (
        str(path),
        str(path) + "-wal",
        str(path) + "-shm",
    )


def test_database_files_rejects_a_path_that_is_not_one_sqlite_file() -> None:
    """An empty, relative, or non-sqlite path is not a reset target."""
    with pytest.raises(ValueError):
        database_files("")
    with pytest.raises(ValueError):
        database_files("dashboard.sqlite")
    with pytest.raises(ValueError):
        database_files("/var/lib/watering-dashboard")


def test_remove_database_refuses_a_directory(tmp_path: Path) -> None:
    """A directory whose name ends in .sqlite is left in place."""
    path = tmp_path / "dashboard.sqlite"
    path.mkdir()
    with pytest.raises(ValueError):
        remove_database(str(path))
    assert path.is_dir()


def test_remove_database_clears_a_migrated_file(tmp_path: Path) -> None:
    """Deleting the three files leaves a new file with no household data."""
    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    assert repository.migrate() == 16
    repository.seed_controllers_if_empty(("watering",), _now())
    connection.close()
    wal = Path(str(path) + "-wal")
    shm = Path(str(path) + "-shm")
    wal.write_bytes(b"wal")
    shm.write_bytes(b"shm")
    keeper = tmp_path / "notes.txt"
    keeper.write_text("keep", encoding="utf-8")
    remove_database(str(path))
    assert not path.exists()
    assert not wal.exists()
    assert not shm.exists()
    assert keeper.read_text(encoding="utf-8") == "keep"
    reopened = connect(str(path))
    again = Repository(reopened)
    assert again.migrate() == 16
    assert again.controllers() == []
    reopened.close()


def _now():
    """Return a fixed UTC instant for the seed row.

    Returns:
        A timezone-aware datetime.
    """
    from datetime import datetime, timezone

    return datetime(2026, 11, 23, tzinfo=timezone.utc)


def test_inspect_config_warns_when_the_broker_is_not_local(tmp_path: Path) -> None:
    """The Pi broker is loopback. Another host is a warning, not a different database."""
    path = tmp_path / "config.toml"
    path.write_text(_toml("192.168.88.220", PI_DATABASE), encoding="utf-8")
    assert inspect_config(path) == ["mqtt host is 192.168.88.220. On this Pi the broker is 127.0.0.1."]
    local = tmp_path / "local.toml"
    local.write_text(_toml("127.0.0.1", PI_DATABASE), encoding="utf-8")
    assert inspect_config(local) == []


def test_inspect_config_rejects_a_database_outside_the_pi_directory(tmp_path: Path) -> None:
    """Install refuses a config that would hide the database somewhere else."""
    path = tmp_path / "config.toml"
    path.write_text(_toml("127.0.0.1", "./dashboard.sqlite"), encoding="utf-8")
    with pytest.raises(ValueError, match=PI_DATABASE):
        inspect_config(path)


def test_rendered_unit_runs_the_venv_and_stops_within_twenty_seconds() -> None:
    """The unit the install writes names the venv, the config, and the stop limit."""
    template = (Path(__file__).resolve().parents[2] / "deploy" / "watering-dashboard.service").read_text(
        encoding="utf-8"
    )
    text = render_unit("nathan", "/home/nathan/MQTT-Controller-Dashboard", template)
    assert "User=nathan\n" in text
    assert "WorkingDirectory=/home/nathan/MQTT-Controller-Dashboard\n" in text
    assert (
        "Environment=WATERING_CONFIG=/home/nathan/MQTT-Controller-Dashboard/config.toml\n"
        in text
    )
    assert (
        "ExecStart=/home/nathan/MQTT-Controller-Dashboard/server/.venv/bin/watering-dashboard\n"
        in text
    )
    assert "Restart=on-failure\n" in text
    assert "TimeoutStopSec=20\n" in text
    assert "UMask=0077\n" in text
    assert "@USER@" not in text
    assert "@ROOT@" not in text


def test_render_unit_rejects_a_user_or_path_that_breaks_the_file() -> None:
    """A space, a relative path, or a missing placeholder is not written out."""
    template = "User=@USER@\nWorkingDirectory=@ROOT@\n"
    with pytest.raises(ValueError):
        render_unit("nathan home", "/home/nathan/app", template)
    with pytest.raises(ValueError):
        render_unit("nathan", "home/nathan/app", template)
    with pytest.raises(ValueError):
        render_unit("nathan", "/home/nathan/my app", template)
    with pytest.raises(ValueError):
        render_unit("nathan", "/home/nathan/app", "User=root\n")


def test_database_files_command_prints_the_pi_paths() -> None:
    """`deploy/reset` prints the three paths from the example config."""
    root = Path(__file__).resolve().parents[2]
    completed = subprocess.run(
        [
            sys.executable,
            "-m",
            "watering_dashboard.service_unit",
            "database-files",
            "--config",
            str(root / "config.example.toml"),
        ],
        cwd=root / "server",
        check=False,
        capture_output=True,
        text=True,
        env={**os.environ, "PYTHONPATH": str(root / "server" / "src")},
    )
    assert completed.returncode == 0, completed.stderr
    assert completed.stdout.splitlines() == [
        "/var/lib/watering-dashboard/dashboard.sqlite",
        "/var/lib/watering-dashboard/dashboard.sqlite-wal",
        "/var/lib/watering-dashboard/dashboard.sqlite-shm",
    ]


def _toml(host: str, sqlite_path: str) -> str:
    """Return a minimal config file.

    Args:
        host: MQTT host.
        sqlite_path: Database path.

    Returns:
        TOML text.
    """
    return (
        "[server]\nbind = \"0.0.0.0\"\nport = 8080\ncookie_secure = false\n\n"
        "[mqtt]\n"
        f"host = \"{host}\"\nport = 1883\nusername = \"dashboard\"\n"
        "password = \"replace-me\"\nprefixes = [\"watering\"]\n\n"
        "[storage]\n"
        f"sqlite_path = \"{sqlite_path}\"\n"
    )
