"""History retention, sampling, and the read that does not re-bucket a day."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig
from watering_dashboard.domain.history import (
    RETENTION,
    SamplePoint,
    bucket_samples,
    on_seconds,
    points_for_read,
    should_store_sample,
)
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository

_START = datetime(2026, 1, 1, tzinfo=timezone.utc)


def test_should_store_sample_on_change_and_at_5_minutes_not_sooner() -> None:
    """A changed payload is stored, and an unchanged one waits five minutes.

    The function decides one arrival. It does not invent rows for the
    minutes in which nothing was published.
    """
    base = datetime(2026, 10, 5, 12, 0, tzinfo=timezone.utc)
    assert should_store_sample(None, None, "on", base) is True
    assert should_store_sample("on", base, "off", base + timedelta(seconds=1)) is True
    almost = base + timedelta(minutes=5) - timedelta(microseconds=1)
    assert should_store_sample("on", base, "on", almost) is False
    assert should_store_sample("on", base, "on", base + timedelta(minutes=5)) is True
    assert should_store_sample("on", base, "on", base + timedelta(minutes=10)) is True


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


def test_retention_deletes_rows_older_than_two_years(tmp_path) -> None:
    """Rows older than two years go, in batches, and a newer row stays."""
    connection = connect(str(tmp_path / "history.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 11

    now = datetime(2026, 10, 5, tzinfo=timezone.utc)
    cutoff = now - RETENTION
    repository.remember_sample("watering", 1, "solenoid", 1, "old", cutoff - timedelta(seconds=1))
    repository.remember_sample("watering", 1, "solenoid", 1, "kept", cutoff + timedelta(seconds=1))
    assert repository.delete_samples_before(cutoff, limit=5000) == 1
    kept = repository.samples_between(
        "watering",
        1,
        "solenoid",
        1,
        cutoff - timedelta(days=1),
        now,
    )
    assert [point.payload for point in kept] == ["kept"]

    older = cutoff - timedelta(hours=3)
    repository.remember_sample("watering", 2, "pump", None, "a", older)
    repository.remember_sample("watering", 2, "pump", None, "b", older + timedelta(hours=1))
    repository.remember_sample("watering", 2, "pump", None, "c", older + timedelta(hours=2))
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

    A second identical zone payload inside five minutes is not another row.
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
        assert [point["payload"] for point in body["points"]] == ["on", "off"]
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
