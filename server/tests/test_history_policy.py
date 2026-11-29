"""History retention, sampling, and the read that does not re-bucket a day."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig
from watering_dashboard.domain.history import (
    SamplePoint,
    bucket_samples,
    on_seconds,
    points_for_read,
)
from watering_dashboard.domain.retention import history_cutoff, mqtt_cutoff
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository

_START = datetime(2026, 1, 1, tzinfo=timezone.utc)


def test_every_accepted_report_is_stored_and_a_slot_line_is_not(tmp_path) -> None:
    """A repeat one second later is another row. A slot line is not.

    Text that is not a report for that kind is not stored. A minute with
    no message still has no row.
    """
    connection = connect(str(tmp_path / "history.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    base = datetime(2026, 10, 5, 12, 0, tzinfo=timezone.utc)
    assert repository.remember_sample("watering", 1, "solenoid", 1, "on", base, "zone-garden")
    assert repository.remember_sample(
        "watering", 1, "solenoid", 1, "on", base + timedelta(seconds=1), "zone-garden"
    )
    assert repository.remember_sample("watering", 1, "slot", None, "Empty", base) is False
    assert repository.remember_sample("watering", 1, "solenoid", 1, "maybe", base) is False
    points = repository.samples_between(
        "watering", 1, "solenoid", 1, base, base + timedelta(minutes=1)
    )
    assert [point.payload for point in points] == ["on", "on"]
    followed = repository.samples_for_object(
        "zone-garden", "solenoid", None, None, None, base, base + timedelta(minutes=1)
    )
    assert [point.payload for point in followed] == ["on", "on"]
    connection.close()


def test_version_11_copies_reports_and_drops_slot_lines(tmp_path) -> None:
    """A sensor reading and both message directions move forward.

    A slot line and text that is not a sensor report are left out. The
    copied reading has no yard object.
    """
    connection = connect(str(tmp_path / "v11.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (11)")
    connection.execute(
        """
        CREATE TABLE controller (
            prefix TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL,
            name TEXT NOT NULL
        )
        """
    )
    connection.execute(
        "INSERT INTO controller (prefix, created_at, name) VALUES ('watering', 0, 'watering')"
    )
    connection.executescript(
        """
        CREATE TABLE series (
            id INTEGER PRIMARY KEY,
            prefix TEXT NOT NULL,
            slot INTEGER NOT NULL,
            kind TEXT NOT NULL,
            channel INTEGER
        );
        CREATE TABLE sample (
            id INTEGER PRIMARY KEY,
            series_id INTEGER NOT NULL REFERENCES series(id),
            payload TEXT NOT NULL,
            received_at INTEGER NOT NULL
        );
        CREATE TABLE mqtt_log (
            id INTEGER PRIMARY KEY,
            prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
            slot INTEGER NOT NULL,
            direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
            topic TEXT NOT NULL,
            payload TEXT NOT NULL,
            object_id TEXT,
            received_at INTEGER NOT NULL
        );
        """
    )
    connection.execute(
        "INSERT INTO series (prefix, slot, kind, channel) VALUES ('watering', 2, 'sensor', 1)"
    )
    connection.execute(
        "INSERT INTO series (prefix, slot, kind, channel) VALUES ('watering', 2, 'slot', NULL)"
    )
    connection.execute(
        "INSERT INTO series (prefix, slot, kind, channel) VALUES ('watering', 2, 'sensor', 2)"
    )
    sensor = connection.execute(
        "SELECT id FROM series WHERE kind = 'sensor' AND channel = 1"
    ).fetchone()
    slot = connection.execute("SELECT id FROM series WHERE kind = 'slot'").fetchone()
    broken = connection.execute(
        "SELECT id FROM series WHERE kind = 'sensor' AND channel = 2"
    ).fetchone()
    assert sensor is not None and slot is not None and broken is not None
    received = 1_700_000_000_000
    connection.execute(
        "INSERT INTO sample (series_id, payload, received_at) VALUES (?, 'connected 2500', ?)",
        (int(sensor["id"]), received),
    )
    connection.execute(
        "INSERT INTO sample (series_id, payload, received_at) VALUES (?, 'Empty', ?)",
        (int(slot["id"]), received),
    )
    connection.execute(
        "INSERT INTO sample (series_id, payload, received_at) VALUES (?, 'nope', ?)",
        (int(broken["id"]), received),
    )
    connection.execute(
        """
        INSERT INTO mqtt_log (
            prefix, slot, direction, topic, payload, object_id, received_at
        ) VALUES ('watering', 2, 'in', 'watering/slot/2/sensor/1', 'connected 2500', 'tank-main', ?)
        """,
        (received,),
    )
    connection.execute(
        """
        INSERT INTO mqtt_log (
            prefix, slot, direction, topic, payload, object_id, received_at
        ) VALUES ('watering', 2, 'out', 'watering/solenoids', '1 off', NULL, ?)
        """,
        (received + 1,),
    )
    connection.commit()
    repository = Repository(connection)
    repository.migrate()
    start = datetime(2023, 11, 14, tzinfo=timezone.utc)
    end = start + timedelta(days=2)
    points = repository.samples_between("watering", 2, "sensor", 1, start, end)
    assert [point.payload for point in points] == ["connected 2500"]
    assert repository.samples_between("watering", 2, "sensor", 2, start, end) == []
    assert connection.execute("SELECT COUNT(*) FROM reading").fetchone()[0] == 1
    stored = connection.execute("SELECT object_id FROM reading").fetchone()
    assert stored is not None and stored["object_id"] is None
    names = {
        str(row[0])
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sample', 'series', 'mqtt_log')"
        )
    }
    assert names == set()
    messages = repository.mqtt_log("watering", 2)
    assert [(row.direction, row.payload) for row in messages] == [
        ("out", "1 off"),
        ("in", "connected 2500"),
    ]
    connection.close()


def test_history_cutoff_steps_back_a_calendar_year() -> None:
    """29 February keeps the clock time and lands on 28 February."""
    leap = datetime(2028, 2, 29, 12, 30, tzinfo=timezone.utc)
    assert history_cutoff(leap, 1) == datetime(2027, 2, 28, 12, 30, tzinfo=timezone.utc)
    march = datetime(2026, 3, 15, tzinfo=timezone.utc)
    assert history_cutoff(march, 5) == datetime(2021, 3, 15, tzinfo=timezone.utc)
    assert mqtt_cutoff(march, 2) == march - timedelta(weeks=2)


def test_bucket_samples_keeps_edges_until_cap_then_bucket_ends_only() -> None:
    """A payload change is kept while it fits, then only bucket ends remain.

    A range of 24 hours returns the stored points. A longer range is
    bucketed, and that result is at most the cap.
    """
    points = [
        SamplePoint(_START + timedelta(seconds=10), "a"),
        SamplePoint(_START + timedelta(seconds=15), "b"),
        SamplePoint(_START + timedelta(seconds=20), "b"),
        SamplePoint(_START + timedelta(seconds=30), "b"),
        SamplePoint(_START + timedelta(seconds=60), "c"),
    ]
    end = _START + timedelta(seconds=100)
    under = bucket_samples(points, _START, end, max_points=4)
    assert _START + timedelta(seconds=15) in [point.received_at for point in under]
    assert len(under) <= 4

    over = bucket_samples(points, _START, end, max_points=2)
    assert [point.received_at for point in over] == [
        _START + timedelta(seconds=30),
        _START + timedelta(seconds=60),
    ]
    assert len(over) <= 2

    day_start = datetime(2026, 10, 4, tzinfo=timezone.utc)
    day_points = [
        SamplePoint(day_start + timedelta(hours=1), "a"),
        SamplePoint(day_start + timedelta(hours=2), "b"),
        SamplePoint(day_start + timedelta(hours=3), "c"),
    ]
    day_end = day_start + timedelta(hours=24)
    assert points_for_read(day_points, day_start, day_end, max_points=1) == day_points
    longer = points_for_read(
        day_points,
        day_start,
        day_end + timedelta(seconds=1),
        max_points=1,
    )
    assert len(longer) == 1


def test_on_seconds_counts_time_the_channel_reported_on() -> None:
    """On-time uses the sample before the window and stops at the end."""
    start = datetime(2026, 10, 5, 12, 0, tzinfo=timezone.utc)
    points = [
        SamplePoint(start, "on"),
        SamplePoint(start + timedelta(seconds=60), "off"),
    ]
    assert on_seconds(points, None, start, start + timedelta(seconds=120)) == 60
    earlier = SamplePoint(start - timedelta(minutes=1), "on")
    assert on_seconds([], earlier, start, start + timedelta(seconds=90)) == 90


def test_retention_deletes_rows_older_than_the_chosen_year(tmp_path) -> None:
    """Rows older than the cutoff go, in batches, and a newer row stays."""
    connection = connect(str(tmp_path / "history.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 16

    now = datetime(2026, 10, 5, tzinfo=timezone.utc)
    cutoff = history_cutoff(now, 5)
    repository.remember_sample("watering", 1, "solenoid", 1, "off", cutoff - timedelta(seconds=1))
    repository.remember_sample("watering", 1, "solenoid", 1, "on", cutoff + timedelta(seconds=1))
    assert repository.delete_samples_before(cutoff, limit=5000) == 1
    kept = repository.samples_between(
        "watering",
        1,
        "solenoid",
        1,
        cutoff - timedelta(days=1),
        now,
    )
    assert [point.payload for point in kept] == ["on"]

    older = cutoff - timedelta(hours=3)
    repository.remember_sample("watering", 2, "pump", None, "off", older)
    repository.remember_sample("watering", 2, "pump", None, "on", older + timedelta(hours=1))
    repository.remember_sample("watering", 2, "pump", None, "fault", older + timedelta(hours=2))
    assert repository.delete_samples_before(cutoff, limit=2) == 2
    assert repository.delete_samples_before(cutoff, limit=2) == 1
    connection.close()


class _FastHasher:
    """Stand-in hasher so the history API test does not run argon2."""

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


def test_history_read_returns_tank_litres_and_zone_on_time(tmp_path) -> None:
    """A day-long read returns stored points, litres, and on-time.

    A second identical zone payload is another row. On-time still runs
    from the first on to the off.
    """
    app = create_app(
        AppConfig(
            bind="127.0.0.1",
            port=8080,
            cookie_secure=False,
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_username="dashboard",
            mqtt_password="replace-me",
            prefixes=("watering",),
            sqlite_path=str(tmp_path / "dash.sqlite"),
        ),
        start_mqtt=False,
        hasher=_FastHasher(),
    )
    start = datetime(2026, 10, 5, 12, 0, tzinfo=timezone.utc)
    with TestClient(app) as client:
        client._transport.client = ("127.0.0.1", 50000)  # type: ignore[attr-defined]
        assert client.post("/api/setup", json={"password": "correct-horse"}).status_code == 201
        stored = client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    {
                        "object_id": "zone-garden",
                        "prefix": "watering",
                        "slot": 1,
                        "channel": 1,
                        "kind": "solenoid",
                    },
                    {
                        "object_id": "tank-main",
                        "prefix": "watering",
                        "slot": 2,
                        "channel": 1,
                        "kind": "sensor",
                    },
                    {
                        "object_id": "pump-house",
                        "prefix": "watering",
                        "slot": 3,
                        "channel": 1,
                        "kind": "pump",
                    },
                ],
            },
        )
        assert stored.status_code == 204, stored.text
        app.state.ingest("watering/slot/1/solenoid/1", "on", start)
        app.state.ingest("watering/slot/1/solenoid/1", "on", start + timedelta(minutes=1))
        app.state.ingest("watering/slot/1/solenoid/1", "off", start + timedelta(minutes=10))
        app.state.ingest("watering/slot/2/sensor/1", "connected 12000", start)
        app.state.ingest("watering/slot/3/pump", "on", start)
        app.state.ingest("watering/slot/3/pump", "off", start + timedelta(seconds=60))
        client.get("/api/health")

        window = {
            "from": (start - timedelta(hours=1)).isoformat(),
            "to": (start + timedelta(hours=2)).isoformat(),
        }
        zone = client.get("/api/history", params={"object_id": "zone-garden", **window})
        assert zone.status_code == 200, zone.text
        body = zone.json()
        assert [point["payload"] for point in body["points"]] == ["on", "on", "off"]
        assert body["on_seconds"] == 600
        assert body["points"][0]["litres"] is None

        tank = client.get("/api/history", params={"object_id": "tank-main", **window})
        assert tank.status_code == 200, tank.text
        reading = tank.json()["points"][0]
        assert reading["litres"] == 500
        assert reading["fill_fraction"] == 0.5
        assert tank.json()["on_seconds"] is None

        pump = client.get("/api/history", params={"object_id": "pump-house", **window})
        assert pump.status_code == 200, pump.text
        assert pump.json()["on_seconds"] == 60
        assert [point["payload"] for point in pump.json()["points"]] == ["on", "off"]
