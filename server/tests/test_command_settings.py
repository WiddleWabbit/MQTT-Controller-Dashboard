"""Command settings: what may be stored, and when an override expires."""

from datetime import datetime, timedelta, timezone

import pytest

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.desired import ChannelId, DesiredState
from watering_dashboard.domain.live import LiveState
from watering_dashboard.domain.repeater import Discovery, Outbound, matching_sensor_commands
from watering_dashboard.domain.schedule import (
    Schedule,
    ScheduleRuntime,
    Site,
    parse_site,
    site_document,
)
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository
from watering_dashboard.schedule_service import advance_plan

_MONDAY = datetime(2026, 9, 28, 12, 0, tzinfo=timezone.utc)


def test_parse_site_defaults_merges_and_rejects_a_repeat_past_the_cutoff() -> None:
    """Omitted command fields stay stored. A boolean or 180 seconds does not."""
    fresh = parse_site({"timezone": "UTC", "latitude": None, "longitude": None})
    assert fresh.pump_repeat_seconds == 60
    assert fresh.pump_repeat_off is True
    assert fresh.solenoid_repeat_seconds == 60
    assert fresh.solenoid_repeat_off is True
    assert fresh.override_seconds == 7200
    assert site_document(fresh)["override_seconds"] == 7200
    previous = Site("Australia/Sydney", -33.5, 151.25, 15, False, 600, False, None)
    merged = parse_site(
        {"timezone": "UTC", "latitude": None, "longitude": None},
        previous,
    )
    assert merged.timezone == "UTC"
    assert merged.pump_repeat_seconds == 15
    assert merged.pump_repeat_off is False
    assert merged.solenoid_repeat_seconds == 600
    assert merged.solenoid_repeat_off is False
    assert merged.override_seconds is None
    body = {"timezone": "UTC", "latitude": None, "longitude": None}
    with pytest.raises(ValueError):
        parse_site({**body, "pump_repeat_seconds": 180})
    with pytest.raises(ValueError):
        parse_site({**body, "pump_repeat_seconds": True})
    with pytest.raises(ValueError):
        parse_site({**body, "pump_repeat_off": 1})
    with pytest.raises(ValueError):
        parse_site({**body, "solenoid_repeat_seconds": 15})
    with pytest.raises(ValueError):
        parse_site({**body, "override_seconds": 60})
    with pytest.raises(ValueError):
        parse_site({**body, "override_seconds": True})


def test_site_command_settings_round_trip(tmp_path) -> None:
    """The five command fields survive a save and a reopen."""
    connection = connect(str(tmp_path / "site.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    repository.save_site(Site("UTC", None, None, 15, False, 600, False, None, weather_rain_mm=1.5))
    loaded = repository.load_site()
    assert loaded.pump_repeat_seconds == 15
    assert loaded.pump_repeat_off is False
    assert loaded.solenoid_repeat_seconds == 600
    assert loaded.solenoid_repeat_off is False
    assert loaded.override_seconds is None
    assert loaded.weather_rain_mm == 1.5
    connection.close()


def test_version_8_site_gains_the_command_defaults(tmp_path) -> None:
    """An existing site row repeats every minute and clears overrides after two hours."""
    connection = connect(str(tmp_path / "v8.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (8)")
    connection.execute(
        """
        CREATE TABLE site (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            timezone TEXT NOT NULL,
            latitude REAL,
            longitude REAL
        )
        """
    )
    connection.execute(
        "INSERT INTO site (id, timezone, latitude, longitude) VALUES (1, 'Australia/Sydney', -33.5, 151.25)"
    )
    connection.commit()
    repository = Repository(connection)
    repository.migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 13
    site = repository.load_site()
    assert site.timezone == "Australia/Sydney"
    assert site.latitude == -33.5
    assert site.longitude == 151.25
    assert site.pump_repeat_seconds == 60
    assert site.pump_repeat_off is True
    assert site.solenoid_repeat_seconds == 60
    assert site.solenoid_repeat_off is True
    assert site.override_seconds == 7200
    assert site.weather_shown is True
    assert site.weather_fetch is True
    assert site.weather_interval_hours == 6
    assert site.weather_rain_mm == 0.5
    connection.close()


def test_override_expires_on_its_own_clock_and_a_new_command_restarts_it() -> None:
    """A hold and a sensor override clear at the limit, including on the startup tick."""
    started = _MONDAY
    desired = DesiredState()
    desired.set_solenoid_hold("watering", 1, 1, True, started)
    desired.set_pump_hold("watering", 2, True, started)
    desired.override_sensor_off("watering", 3, 1, started)
    early = _advance(desired, started + timedelta(seconds=10))
    assert early.cleared_sensors == ()
    row = desired.solenoid_row("watering", 1, 1)
    assert row is not None and row.updated_at == started and row.manual_hold is True
    still = _advance(desired, started + timedelta(seconds=7199))
    assert still.cleared_sensors == ()
    assert desired.manual_holds()
    assert ("watering", 3, 1) in desired.sensor_overrides()
    late = _advance(desired, started + timedelta(seconds=7200))
    assert desired.manual_holds() == {}
    assert desired.solenoid_bits() == {}
    assert desired.pump_bits() == {}
    pump = desired.pump_row("watering", 2)
    assert pump is not None and pump.on is False and pump.manual_hold is False
    assert desired.sensor_overrides() == set()
    assert late.cleared_sensors == (("watering", 3, 1),)

    restarted = DesiredState()
    restarted.set_solenoid_hold("watering", 1, 1, True, started)
    restarted.set_solenoid_hold("watering", 1, 1, True, started + timedelta(seconds=7000))
    _advance(restarted, started + timedelta(seconds=7200))
    assert ChannelId("watering", 1, "solenoid", 1) in restarted.manual_holds()

    kept = DesiredState()
    kept.set_solenoid_hold("watering", 1, 1, True, started)
    kept.override_sensor_off("watering", 3, 1, started)
    _advance(kept, started + timedelta(days=10), seconds=None)
    assert ChannelId("watering", 1, "solenoid", 1) in kept.manual_holds()
    assert ("watering", 3, 1) in kept.sensor_overrides()

    startup = DesiredState()
    startup.set_pump_hold("watering", 2, True, started)
    _advance(startup, started + timedelta(seconds=7200), synthesize=True)
    assert startup.manual_holds() == {}


def test_expired_hold_follows_a_schedule_that_is_already_running() -> None:
    """Dropping the hold leaves the zone on when the run already wants it."""
    started = _MONDAY - timedelta(seconds=7200)
    desired = DesiredState()
    desired.set_solenoid_hold("watering", 1, 1, False, started)
    schedule = Schedule(
        id="morning",
        name="Morning",
        enabled=True,
        days=frozenset({0}),
        start_minute=12 * 60,
        duration_seconds=600,
        zone_ids=("z1",),
        pump_id="p1",
    )
    runtime = {
        "morning": ScheduleRuntime(
            phase="running",
            occurrence_start=_MONDAY,
            pump_started=True,
        )
    }
    advance_plan(
        [schedule],
        runtime,
        desired,
        LiveState(("watering",)),
        Discovery(("watering",)),
        [Binding("z1", "watering", 1, 1, "solenoid")],
        Site(override_seconds=7200),
        _MONDAY + timedelta(seconds=30),
    )
    row = desired.solenoid_row("watering", 1, 1)
    assert row is not None
    assert row.on is True
    assert row.manual_hold is False


def test_matching_sensor_commands_keeps_the_cleared_input() -> None:
    """An expired sensor is the only command taken from the due list."""
    wanted = Outbound(topic="watering/sensor", payload="3 1 on")
    other = Outbound(topic="watering/sensor", payload="3 2 on")
    pump = Outbound(topic="watering/pump", payload="2 off")
    assert matching_sensor_commands([wanted, other, pump], {("watering", 3, 1)}) == [wanted]


def _advance(
    desired: DesiredState,
    at: datetime,
    *,
    seconds: int | None = 7200,
    synthesize: bool = False,
):
    """Run one plan tick with no schedules.

    Args:
        desired: Bits updated in place.
        at: Timezone-aware UTC instant.
        seconds: Override limit. None keeps every override.
        synthesize: True for the tick before a session's first publish.

    Returns:
        The advance result.
    """
    return advance_plan(
        [],
        {},
        desired,
        LiveState(("watering",)),
        Discovery(("watering",)),
        [],
        Site(override_seconds=seconds),
        at,
        synthesize=synthesize,
    )
