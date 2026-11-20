"""Daily water and the runs derived from samples. No invented history."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig
from watering_dashboard.domain.history import SamplePoint
from watering_dashboard.domain.report import (
    LevelReading,
    PumpHistory,
    build_report,
    measured_tank_ids,
    water_days,
)
from watering_dashboard.domain.schedule import Schedule, occurrence_starts

_UTC = timezone.utc
_SYDNEY = ZoneInfo("Australia/Sydney")


def _schedule(**overrides: object) -> Schedule:
    """Return a Monday midnight run of one hour.

    Args:
        overrides: Fields to replace.

    Returns:
        A schedule on pump ``p1``.
    """
    values: dict[str, object] = {
        "id": "morning",
        "name": "Morning",
        "enabled": True,
        "days": frozenset({0}),
        "start_minute": 0,
        "duration_seconds": 3600,
        "zone_ids": ("z1",),
        "pump_id": "p1",
        "colour": "royal",
    }
    values.update(overrides)
    return Schedule(**values)  # type: ignore[arg-type]


def _at(hour: int, minute: int = 0, day: int = 2) -> datetime:
    """Return a UTC instant on 2 Nov 2026, or another day of that month.

    Args:
        hour: Hour.
        minute: Minute.
        day: Day of November 2026.

    Returns:
        An aware UTC instant.
    """
    return datetime(2026, 11, day, hour, minute, tzinfo=_UTC)


def test_water_days_counts_a_rise_as_gained_and_a_fall_as_used() -> None:
    """A climb and a drop on the same local day stay on that day."""
    start = _at(0)
    end = _at(0, day=3)
    readings = (
        LevelReading(_at(23, day=1), 100),
        LevelReading(_at(6), 150),
        LevelReading(_at(18), 120),
        LevelReading(end, 0),
    )
    rows = water_days(readings, start, end, ZoneInfo("UTC"))
    assert [row.day.isoformat() for row in rows] == ["2026-11-02"]
    assert rows[0].gained_l == 50
    assert rows[0].used_l == 30
    assert rows[0].end_l == 120


def test_water_days_does_not_jump_across_a_missing_level() -> None:
    """A null reading breaks the chain and clears the carried level."""
    start = _at(0)
    end = _at(0, day=3)
    readings = (
        LevelReading(_at(1), 100),
        LevelReading(_at(2), None),
        LevelReading(_at(3), 80),
    )
    row = water_days(readings, start, end, ZoneInfo("UTC"))[0]
    assert row.gained_l == 0
    assert row.used_l == 0
    assert row.end_l == 80

    cleared = water_days(
        (LevelReading(_at(1), 100), LevelReading(_at(2), None)),
        start,
        end,
        ZoneInfo("UTC"),
    )[0]
    assert cleared.end_l is None
    assert cleared.used_l == 0


def test_water_days_carries_the_level_across_a_day_with_no_sample() -> None:
    """No sample keeps the last number. A day before the first number stays unknown."""
    start = _at(0, day=1)
    end = _at(0, day=4)
    readings = (LevelReading(_at(12, day=2), 40),)
    rows = water_days(readings, start, end, ZoneInfo("UTC"))
    assert [(row.day.isoformat(), row.end_l, row.gained_l, row.used_l) for row in rows] == [
        ("2026-11-01", None, 0, 0),
        ("2026-11-02", 40, 0, 0),
        ("2026-11-03", 40, 0, 0),
    ]


def test_water_days_uses_site_local_midnights() -> None:
    """A sample just after Sydney midnight belongs to that local day."""
    start = datetime(2026, 11, 6, 13, 0, tzinfo=_UTC)
    end = datetime(2026, 11, 7, 13, 0, tzinfo=_UTC)
    readings = (
        LevelReading(datetime(2026, 11, 6, 12, 0, tzinfo=_UTC), 100),
        LevelReading(datetime(2026, 11, 6, 14, 0, tzinfo=_UTC), 80),
    )
    rows = water_days(readings, start, end, _SYDNEY)
    assert [row.day.isoformat() for row in rows] == ["2026-11-07"]
    assert rows[0].used_l == 20
    assert rows[0].end_l == 80


def test_water_days_rejects_a_naive_or_empty_window() -> None:
    """The caller has to pass an aware window with the end after the start."""
    aware = _at(0)
    with pytest.raises(ValueError):
        water_days((), aware.replace(tzinfo=None), _at(1), ZoneInfo("UTC"))
    with pytest.raises(ValueError):
        water_days((), aware, aware, ZoneInfo("UTC"))


def test_occurrence_starts_lists_selected_days_inside_the_window() -> None:
    """Monday at midnight is included at the window start and excluded one second later."""
    schedule = _schedule()
    start = datetime(2026, 11, 2, tzinfo=_UTC)
    end = datetime(2026, 11, 9, tzinfo=_UTC)
    assert occurrence_starts(schedule, start, end, ZoneInfo("UTC")) == [start]
    assert occurrence_starts(schedule, start + timedelta(seconds=1), end, ZoneInfo("UTC")) == []
    disabled = _schedule(enabled=False)
    assert occurrence_starts(disabled, start, end, ZoneInfo("UTC")) == []


def test_occurrence_starts_skips_a_dst_gap_and_keeps_the_first_fold() -> None:
    """Sydney 02:30 is missing on 4 Oct 2026 and starts once on 5 Apr 2026."""
    schedule = _schedule(days=frozenset({6}), start_minute=2 * 60 + 30, duration_seconds=60)
    missing = occurrence_starts(
        schedule,
        datetime(2026, 10, 3, tzinfo=_UTC),
        datetime(2026, 10, 5, tzinfo=_UTC),
        _SYDNEY,
    )
    assert missing == []
    folded = occurrence_starts(
        schedule,
        datetime(2026, 4, 4, tzinfo=_UTC),
        datetime(2026, 4, 6, tzinfo=_UTC),
        _SYDNEY,
    )
    assert folded == [datetime(2026, 4, 4, 15, 30, tzinfo=_UTC)]


def test_measured_tank_ids_uses_every_tank_only_when_the_pump_lists_none() -> None:
    """A named source that is not a tank is dropped. An empty list means all of them."""
    tanks = ("house", "shed")
    assert measured_tank_ids((), tanks) == tanks
    assert measured_tank_ids(("shed", "missing", "house"), tanks) == ("shed", "house")
    assert measured_tank_ids(("missing",), tanks) == ()


def test_build_report_counts_a_run_when_the_pump_ran_or_the_tank_fell() -> None:
    """Pump-on time and a source-tank drop each make a finished run. A quiet slot does not."""
    start = _at(0)
    end = _at(0, day=3)
    readings = (
        LevelReading(_at(23, day=1), 100),
        LevelReading(_at(0, 30), 60),
    )
    pumps = (
        PumpHistory(
            "p1",
            (SamplePoint(_at(0), "on"), SamplePoint(_at(0, 10), "off")),
            None,
            ("house",),
        ),
    )
    ran = _schedule()
    quiet = _schedule(id="quiet", start_minute=12 * 60, pump_id="p1")
    days, runs, manual = build_report((("house", readings),), pumps, (ran, quiet), start, end, ZoneInfo("UTC"))
    assert days[0][1][0].used_l == 40
    assert len(runs) == 1
    assert runs[0].schedule_id == "morning"
    assert runs[0].water_l == 40
    assert runs[0].cycles == 1
    assert runs[0].on_seconds == 600
    assert manual.runs == 0


def test_build_report_keeps_a_drop_without_pump_on_and_ignores_other_tanks() -> None:
    """No source list counts every tank. A named source ignores the other tank's fall."""
    start = _at(0)
    end = _at(0, day=3)
    house = (LevelReading(_at(23, day=1), 100), LevelReading(_at(0, 5), 90))
    shed = (LevelReading(_at(23, day=1), 50), LevelReading(_at(0, 5), 40))
    pumps = (PumpHistory("p1", (SamplePoint(_at(0), "off"),), None, ()),)
    _days, all_tanks, _manual = build_report(
        (("house", house), ("shed", shed)),
        pumps,
        (_schedule(),),
        start,
        end,
        ZoneInfo("UTC"),
    )
    assert all_tanks[0].water_l == 20
    named = (PumpHistory("p1", (SamplePoint(_at(0), "off"),), None, ("house",)),)
    _days, one_tank, _manual = build_report(
        (("house", house), ("shed", shed)),
        named,
        (_schedule(),),
        start,
        end,
        ZoneInfo("UTC"),
    )
    assert one_tank[0].water_l == 10


def test_build_report_shares_a_drop_between_overlapping_schedules() -> None:
    """Two schedules on the same pump each record the full fall."""
    start = _at(0)
    end = _at(0, day=3)
    readings = (LevelReading(_at(23, day=1), 30), LevelReading(_at(0, 20), 10))
    pumps = (PumpHistory("p1", (SamplePoint(_at(0), "on"), SamplePoint(_at(0, 5), "off")), None, ("house",)),)
    other = _schedule(id="other")
    _days, runs, _manual = build_report(
        (("house", readings),),
        pumps,
        (_schedule(), other),
        start,
        end,
        ZoneInfo("UTC"),
    )
    assert [run.water_l for run in runs] == [20, 20]


def test_build_report_splits_manual_time_around_a_schedule() -> None:
    """Pump-on time outside an occurrence is manual. A disabled schedule does not take it."""
    start = _at(0)
    end = _at(0, day=3)
    readings = (
        LevelReading(_at(9, 50), 80),
        LevelReading(_at(10, 15), 70),
        LevelReading(_at(10, 45), 65),
        LevelReading(_at(11, 30), 50),
    )
    points = (SamplePoint(_at(10), "on"), SamplePoint(_at(12), "off"))
    pumps = (PumpHistory("p1", points, None, ("house",)),)
    schedule = _schedule(start_minute=10 * 60 + 30, duration_seconds=1800)
    _days, runs, manual = build_report((("house", readings),), pumps, (schedule,), start, end, ZoneInfo("UTC"))
    assert len(runs) == 1
    assert runs[0].water_l == 5
    assert manual.runs == 2
    assert manual.cycles == 2
    assert manual.water_l == 25
    assert manual.on_seconds == 5400
    disabled = _schedule(enabled=False, start_minute=10 * 60 + 30, duration_seconds=1800)
    _days, quiet_runs, whole = build_report(
        (("house", readings),),
        pumps,
        (disabled,),
        start,
        end,
        ZoneInfo("UTC"),
    )
    assert quiet_runs == []
    assert whole.runs == 1
    assert whole.water_l == 30
    assert whole.on_seconds == 7200


def test_build_report_counts_a_fall_after_the_window_when_the_run_started_inside_it() -> None:
    """The occurrence is measured to its own end. The day row stops at the report end."""
    start = _at(22)
    end = _at(23)
    readings = (
        LevelReading(_at(21), 40),
        LevelReading(_at(23, 30), 25),
    )
    pumps = (PumpHistory("p1", (SamplePoint(_at(22), "on"), SamplePoint(_at(23, 30), "off")), None, ("house",)),)
    schedule = _schedule(start_minute=22 * 60, duration_seconds=7200)
    days, runs, manual = build_report((("house", readings),), pumps, (schedule,), start, end, ZoneInfo("UTC"))
    assert days[0][1][0].used_l == 0
    assert runs[0].water_l == 15
    assert runs[0].on_seconds == 5400
    assert manual.runs == 0


def test_build_report_counts_a_cycle_when_the_pump_was_already_on() -> None:
    """An earlier ``on`` is one cycle, and a later off-to-on is another."""
    start = _at(0)
    end = _at(0, day=3)
    pumps = (
        PumpHistory(
            "p1",
            (SamplePoint(_at(0, 10), "off"), SamplePoint(_at(0, 20), "on"), SamplePoint(_at(0, 30), "off")),
            SamplePoint(_at(23, day=1), "on"),
            ("house",),
        ),
    )
    _days, runs, _manual = build_report(
        (("house", ()),),
        pumps,
        (_schedule(),),
        start,
        end,
        ZoneInfo("UTC"),
    )
    assert runs[0].cycles == 2
    assert runs[0].on_seconds == 1200
    assert runs[0].water_l == 0


class _FastHasher:
    """Password hasher that stores the password with a prefix."""

    def hash(self, password: str) -> str:
        """Store a test password.

        Args:
            password: Presented password.

        Returns:
            The stored form.
        """
        return f"fast:{password}"

    def verify(self, stored: str, password: str) -> bool:
        """Compare a presented password with the stored form.

        Args:
            stored: Value from ``hash``.
            password: Presented password.

        Returns:
            True when the password matches.
        """
        return stored == f"fast:{password}"


def test_report_read_uses_raw_samples_and_a_real_schedule(tmp_path) -> None:
    """A disconnected sample does not invent a gain.

    The starter tank maps ``connected 12000`` to 500 L, ``connected 4000``
    to 0 L, and ``connected 8000`` to 250 L. The pump lists no source tanks,
    so that tank is the one measured. The schedule names a zone that is
    not linked, so the occurrence is stored as a skip and both pump-on
    intervals stay manual. The fall to 0 L is stamped at the same instant
    the pump turns off, so that half-open interval adds time and no litres.
    The later interval drops 250 L.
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
    before = datetime(2026, 11, 1, 23, 0, tzinfo=_UTC)
    start = datetime(2026, 11, 2, 0, 0, tzinfo=_UTC)
    with TestClient(app) as client:
        client._transport.client = ("127.0.0.1", 50000)  # type: ignore[attr-defined]
        assert client.post("/api/setup", json={"password": "correct-horse"}).status_code == 201
        stored = client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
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
        created = client.post(
            "/api/schedules",
            json={
                "name": "Morning",
                "enabled": True,
                "days": [0],
                "start_minute": 0,
                "duration_seconds": 3600,
                "zone_ids": ["zone-garden"],
                "pump_id": "pump-house",
                "colour": "green",
            },
        )
        assert created.status_code == 204, created.text
        schedule_id = client.get("/api/schedules").json()["schedules"][0]["id"]
        app.state.ingest("watering/slot/2/sensor/1", "connected 12000", before)
        app.state.ingest("watering/slot/3/pump", "on", start)
        app.state.ingest("watering/slot/2/sensor/1", "connected 4000", start + timedelta(minutes=10))
        app.state.ingest("watering/slot/3/pump", "off", start + timedelta(minutes=10))
        app.state.ingest("watering/slot/2/sensor/1", "disconnected", start + timedelta(minutes=20))
        app.state.ingest("watering/slot/2/sensor/1", "connected 12000", start + timedelta(minutes=30))
        app.state.ingest("watering/slot/3/pump", "on", start + timedelta(hours=12))
        app.state.ingest("watering/slot/2/sensor/1", "connected 8000", start + timedelta(hours=12, minutes=5))
        app.state.ingest("watering/slot/3/pump", "off", start + timedelta(hours=12, minutes=10))

        rejected = client.get("/api/reports", params={"from": "2026-11-03", "to": "2026-11-02T00:00:00Z"})
        assert rejected.status_code == 400
        assert rejected.json()["error"] == "bad_query"

        body = client.get(
            "/api/reports",
            params={"from": start.isoformat(), "to": (start + timedelta(days=1)).isoformat()},
        )
        assert body.status_code == 200, body.text
        report = body.json()
        assert report["timezone"] == "UTC"
        assert report["tanks"][0]["id"] == "tank-main"
        assert report["tanks"][0]["colour"] == "blue"
        assert report["tanks"][0]["days"] == [
            {"date": "2026-11-02", "gained_l": 0.0, "used_l": 750.0, "end_l": 250.0}
        ]
        assert report["runs"] == [
            {
                "schedule_id": schedule_id,
                "start": start.isoformat(),
                "water_l": 0.0,
                "cycles": 0,
                "on_seconds": 0,
                "outcome": "skipped",
            }
        ]
        assert report["manual"] == {"runs": 2, "water_l": 250.0, "cycles": 2, "on_seconds": 1200}
