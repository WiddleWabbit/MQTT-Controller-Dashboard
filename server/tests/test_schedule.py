"""Schedule windows, zone-then-pump order, and missed stops."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from watering_dashboard.command_service import command_zone
from watering_dashboard.domain.desired import ChannelId, DesiredState, ManualHold
from watering_dashboard.domain.repeater import Discovery, pump_heartbeats_due, solenoid_masks_due
from watering_dashboard.domain.schedule import (
    ChannelReport,
    ObjectBinding,
    PermitAdvisor,
    Schedule,
    ScheduleRuntime,
    apply_resolution,
    idle_runtime,
    next_edge,
    occurrence_starts,
    parse_schedule,
    parse_site,
    resolve_desired,
    return_to_schedule,
    schedule_covers,
    schedule_document,
    schedule_tick,
)
from watering_dashboard.domain.schedule_edit import forks_schedule
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository

_UTC = timezone.utc
_MONDAY = datetime(2026, 9, 28, 12, 0, tzinfo=_UTC)
_NEXT_MONDAY = datetime(2026, 10, 5, 12, 0, tzinfo=_UTC)
_ZONE = ChannelId("watering", 1, "solenoid", 1)
_ZONE_B = ChannelId("watering", 1, "solenoid", 2)
_OTHER = ChannelId("watering", 1, "solenoid", 3)
_PUMP = ChannelId("watering", 1, "pump")
_SYDNEY = ZoneInfo("Australia/Sydney")


def _schedule(**overrides: object) -> Schedule:
    """Return a Monday noon run of ten minutes.

    Args:
        overrides: Fields to replace.

    Returns:
        A schedule on zone ``z1`` and pump ``p1``.
    """
    values: dict[str, object] = {
        "id": "morning",
        "name": "Morning",
        "enabled": True,
        "days": frozenset({0}),
        "start_minute": 12 * 60,
        "duration_seconds": 600,
        "zone_ids": ("z1",),
        "pump_id": "p1",
    }
    values.update(overrides)
    return Schedule(**values)  # type: ignore[arg-type]


def _bindings(*extra: tuple[str, ChannelId]) -> dict[str, ObjectBinding]:
    """Bind ``z1`` and ``p1``, plus any extra objects.

    Args:
        extra: Further object id and channel pairs.

    Returns:
        The binding index.
    """
    found = {
        "z1": ObjectBinding(_ZONE),
        "z2": ObjectBinding(_ZONE_B),
        "p1": ObjectBinding(_PUMP),
    }
    for object_id, channel in extra:
        found[object_id] = ObjectBinding(channel)
    return found


def _live(payload: str, at: datetime, *, replay: bool = False, stale: bool = False) -> ChannelReport:
    """Return a fresh in-session report.

    Args:
        payload: Canonical text.
        at: Receive time.
        replay: First retained delivery of the topic.
        stale: Caller-marked stale payload.

    Returns:
        A channel report.
    """
    return ChannelReport(payload, at, session_replay=replay, stale=stale)


def _tick(
    schedule: Schedule,
    at: datetime,
    runtime: dict[str, ScheduleRuntime] | None = None,
    **kwargs: object,
):
    """Advance one schedule.

    Args:
        schedule: Stored schedule.
        at: Timezone-aware UTC instant.
        runtime: Phase before the tick. None is idle.
        kwargs: Further ``schedule_tick`` arguments.

    Returns:
        The tick result.
    """
    advisor = kwargs.pop("advisor", PermitAdvisor())
    reported = kwargs.pop("reported", {})
    bindings = kwargs.pop("bindings", _bindings())
    holds = kwargs.pop("holds", {})
    suppress = kwargs.pop("suppress", set())
    tz = kwargs.pop("tz", ZoneInfo("UTC"))
    synthesize = kwargs.pop("synthesize", False)
    latitude = kwargs.pop("latitude", None)
    longitude = kwargs.pop("longitude", None)
    return schedule_tick(
        [schedule],
        {} if runtime is None else runtime,
        holds,  # type: ignore[arg-type]
        suppress,  # type: ignore[arg-type]
        reported,  # type: ignore[arg-type]
        bindings,  # type: ignore[arg-type]
        tz,  # type: ignore[arg-type]
        advisor,  # type: ignore[arg-type]
        at,
        synthesize=bool(synthesize),
        latitude=latitude,  # type: ignore[arg-type]
        longitude=longitude,  # type: ignore[arg-type]
    )


def _bits(schedule: Schedule, result, at: datetime, reported: dict | None = None) -> dict:
    """Resolve bits from a tick result.

    Args:
        schedule: Stored schedule.
        result: Tick result.
        at: The same instant.
        reported: Payloads. None is empty.

    Returns:
        Desired on/off per channel the tick touched, plus the two zones
        and the pump.
    """
    channels = [_ZONE, _ZONE_B, _PUMP, _OTHER]
    return resolve_desired(
        channels,
        [schedule],
        result.holds,
        {} if reported is None else reported,
        result.suppress_auto_on,
        at,
        result.runtime,
        ZoneInfo("UTC"),
    )


def test_schedule_covers_spans_midnight_onto_an_unselected_day() -> None:
    """Monday 22:00 for three hours covers Tuesday 00:30 and not 01:00."""
    schedule = _schedule(start_minute=22 * 60, duration_seconds=3 * 3600, days=frozenset({0}))
    tz = ZoneInfo("UTC")
    assert schedule_covers(schedule, datetime(2026, 9, 28, 22, 0, tzinfo=_UTC), tz)
    assert schedule_covers(schedule, datetime(2026, 9, 29, 0, 30, tzinfo=_UTC), tz)
    assert not schedule_covers(schedule, datetime(2026, 9, 29, 1, 0, tzinfo=_UTC), tz)
    disabled = _schedule(enabled=False)
    assert not schedule_covers(disabled, _MONDAY, tz)


def test_dst_gap_skips_missing_start_australia_sydney() -> None:
    """Sunday 02:30 does not exist on 2026-10-04 and is not moved."""
    schedule = _schedule(days=frozenset({6}), start_minute=2 * 60 + 30, duration_seconds=3600)
    previous = datetime(2026, 9, 26, 16, 30, tzinfo=_UTC)
    assert schedule_covers(schedule, previous, _SYDNEY)
    missing = datetime(2026, 10, 3, 16, 30, tzinfo=_UTC)
    after_jump = datetime(2026, 10, 3, 16, 0, tzinfo=_UTC)
    before = datetime(2026, 10, 3, 15, 30, tzinfo=_UTC)
    assert not schedule_covers(schedule, missing, _SYDNEY)
    assert not schedule_covers(schedule, after_jump, _SYDNEY)
    assert not schedule_covers(schedule, before, _SYDNEY)
    assert next_edge(schedule, missing, _SYDNEY) != missing.astimezone(_SYDNEY)


def test_dst_fold_uses_first_occurrence_only_australia_sydney() -> None:
    """Sunday 02:30 on 2026-04-05 starts at 15:30 UTC and not again at 16:30."""
    schedule = _schedule(days=frozenset({6}), start_minute=2 * 60 + 30, duration_seconds=60)
    first = datetime(2026, 4, 4, 15, 30, tzinfo=_UTC)
    second = datetime(2026, 4, 4, 16, 30, tzinfo=_UTC)
    assert schedule_covers(schedule, first, _SYDNEY)
    assert not schedule_covers(schedule, first + timedelta(seconds=60), _SYDNEY)
    assert not schedule_covers(schedule, second, _SYDNEY)
    started = _tick(schedule, first, tz=_SYDNEY)
    assert started.runtime["morning"].phase == "starting"
    again = _tick(schedule, second, tz=_SYDNEY)
    assert again.runtime["morning"].phase == "idle"


def test_schedule_start_orders_zones_then_pump() -> None:
    """Zones are on at the start. The pump waits for one confirmed on."""
    schedule = _schedule(zone_ids=("z1", "z2"))
    opened = _tick(schedule, _MONDAY)
    assert opened.runtime["morning"].phase == "starting"
    opened_bits = _bits(schedule, opened, _MONDAY)
    assert opened_bits[_ZONE] is True
    assert opened_bits[_ZONE_B] is True
    assert opened_bits[_PUMP] is False
    confirmed = {_ZONE: _live("on", _MONDAY + timedelta(seconds=2)), _ZONE_B: _live("off", _MONDAY)}
    running = _tick(
        schedule,
        _MONDAY + timedelta(seconds=2),
        opened.runtime,
        reported=confirmed,
    )
    assert running.runtime["morning"].phase == "running"
    assert running.runtime["morning"].pump_started is True
    running_bits = _bits(schedule, running, _MONDAY + timedelta(seconds=2), confirmed)
    assert running_bits[_PUMP] is True
    assert running_bits[_ZONE_B] is True


def test_pump_does_not_start_without_a_confirmed_zone_on() -> None:
    """Five seconds, a retained on, and a dead payload leave the pump off."""
    schedule = _schedule()
    opened = _tick(schedule, _MONDAY)
    later = _MONDAY + timedelta(seconds=5)
    waiting = _tick(schedule, later, opened.runtime)
    assert waiting.runtime["morning"].phase == "starting"
    waiting_bits = _bits(schedule, waiting, later)
    assert waiting_bits[_PUMP] is False
    assert waiting_bits[_ZONE] is True
    retained = {_ZONE: _live("on", later, replay=True)}
    replayed = _tick(schedule, later, waiting.runtime, reported=retained)
    assert replayed.runtime["morning"].phase == "starting"
    assert _bits(schedule, replayed, later, retained)[_PUMP] is False
    for payload in ("disconnected", "unavailable", "off"):
        reported = {_ZONE: _live(payload, later)}
        stayed = _tick(schedule, later, opened.runtime, reported=reported)
        assert stayed.runtime["morning"].phase == "starting"
        assert _bits(schedule, stayed, later, reported)[_PUMP] is False
    stale = {_ZONE: _live("on", later - timedelta(seconds=180))}
    stale_tick = _tick(schedule, later, opened.runtime, reported=stale)
    assert stale_tick.runtime["morning"].phase == "starting"
    second = {_ZONE: _live("on", later)}
    started = _tick(schedule, later, replayed.runtime, reported=second)
    assert started.runtime["morning"].phase == "running"
    assert _bits(schedule, started, later, second)[_PUMP] is True
    discovery = Discovery(("watering",))
    discovery.observe("watering/slot/1", "Online Solenoid addr=0x10", later)
    discovery.observe("watering/slot/1/solenoids", "1 1", later)
    desired = DesiredState()
    outcome = command_zone(desired, discovery, "watering", 1, 1, "on", later)
    assert outcome.outbounds
    assert all(not item.topic.endswith("/pump") for item in outcome.outbounds)


def test_schedule_stop_orders_pump_then_zones() -> None:
    """The stop turns the pump off and leaves the zones on until the pump is off."""
    schedule = _schedule()
    opened = _tick(schedule, _MONDAY)
    reported = {_ZONE: _live("on", _MONDAY + timedelta(seconds=1))}
    running = _tick(schedule, _MONDAY + timedelta(seconds=1), opened.runtime, reported=reported)
    assert running.runtime["morning"].pump_started is True
    stop_at = _MONDAY + timedelta(seconds=600)
    pump_on = {
        _ZONE: _live("on", stop_at),
        _PUMP: _live("on", stop_at),
    }
    stopping = _tick(schedule, stop_at, running.runtime, reported=pump_on)
    assert stopping.runtime["morning"].phase == "stopping"
    stopping_bits = _bits(schedule, stopping, stop_at, pump_on)
    assert stopping_bits[_PUMP] is False
    assert stopping_bits[_ZONE] is True
    pump_off = {_ZONE: _live("off", stop_at), _PUMP: _live("off", stop_at + timedelta(seconds=1))}
    finished = _tick(
        schedule,
        stop_at + timedelta(seconds=1),
        stopping.runtime,
        reported=pump_off,
    )
    assert finished.runtime["morning"].phase == "idle"
    assert _bits(schedule, finished, stop_at + timedelta(seconds=1), pump_off)[_ZONE] is False
    still_on = {_PUMP: _live("on", stop_at + timedelta(seconds=5))}
    forced = _tick(schedule, stop_at + timedelta(seconds=5), stopping.runtime, reported=still_on)
    assert forced.runtime["morning"].phase == "idle"
    assert _bits(schedule, forced, stop_at + timedelta(seconds=5), still_on)[_ZONE] is False


def test_schedule_with_no_bound_zone_does_not_start_pump() -> None:
    """No bound zone leaves the schedule idle and does not warn on every tick."""
    schedule = _schedule()

    class _Advisor:
        def __init__(self) -> None:
            self.calls = 0

        def allow(self, schedule: Schedule, at: datetime) -> bool:
            del schedule, at
            self.calls += 1
            return True

    advisor = _Advisor()
    first = _tick(schedule, _MONDAY, bindings={}, advisor=advisor)
    assert first.runtime["morning"].phase == "idle"
    assert first.warnings == ("schedule morning skipped; no zone is bound",)
    assert _bits(schedule, first, _MONDAY)[_PUMP] is False
    assert advisor.calls == 1
    second = _tick(schedule, _MONDAY + timedelta(seconds=1), first.runtime, bindings={}, advisor=advisor)
    assert second.warnings == ()
    assert second.runtime["morning"].phase == "idle"
    assert advisor.calls == 1
    empty = _tick(_schedule(zone_ids=()), _MONDAY, advisor=advisor)
    assert empty.runtime["morning"].phase == "idle"
    assert empty.warnings == ("schedule morning skipped; no zone is bound",)


def test_overlap_or_keeps_shared_zone_on_until_both_stop() -> None:
    """A shared zone and pump stay on after the shorter schedule stops."""
    early = _schedule(id="early", zone_ids=("z1", "z2"), duration_seconds=600)
    late = _schedule(id="late", zone_ids=("z1",), duration_seconds=1200)
    bindings = _bindings()
    tz = ZoneInfo("UTC")
    opened = schedule_tick([early, late], {}, {}, set(), {}, bindings, tz, PermitAdvisor(), _MONDAY)
    assert opened.runtime["early"].phase == "starting"
    assert opened.runtime["late"].phase == "starting"
    reported = {_ZONE: _live("on", _MONDAY + timedelta(seconds=1))}
    running = schedule_tick(
        [early, late],
        opened.runtime,
        {},
        set(),
        reported,
        bindings,
        tz,
        PermitAdvisor(),
        _MONDAY + timedelta(seconds=1),
    )
    assert running.runtime["early"].pump_started is True
    assert running.runtime["late"].pump_started is True
    stop_at = _MONDAY + timedelta(seconds=600)
    pump_on = {_ZONE: _live("on", stop_at), _PUMP: _live("on", stop_at)}
    halfway = schedule_tick(
        [early, late], running.runtime, {}, set(), pump_on, bindings, tz, PermitAdvisor(), stop_at
    )
    assert halfway.runtime["early"].phase == "idle"
    assert halfway.runtime["late"].phase == "running"
    halfway_bits = resolve_desired(
        [_ZONE, _ZONE_B, _PUMP],
        [early, late],
        halfway.holds,
        pump_on,
        halfway.suppress_auto_on,
        stop_at,
        halfway.runtime,
    )
    assert halfway_bits[_ZONE] is True
    assert halfway_bits[_ZONE_B] is False
    assert halfway_bits[_PUMP] is True
    end = _MONDAY + timedelta(seconds=1200)
    ending_report = {_PUMP: _live("on", end), _ZONE: _live("on", end)}
    ending = schedule_tick(
        [early, late], halfway.runtime, {}, set(), ending_report, bindings, tz, PermitAdvisor(), end
    )
    assert ending.runtime["late"].phase == "stopping"
    ended_bits = resolve_desired(
        [_ZONE, _PUMP], [early, late], ending.holds, ending_report, set(), end, ending.runtime
    )
    assert ended_bits[_PUMP] is False
    assert ended_bits[_ZONE] is True


def test_manual_off_beats_schedule_until_next_edge_then_schedule_reclaims() -> None:
    """A manual off holds through the window. The next start turns the zone on."""
    schedule = _schedule()
    opened = _tick(schedule, _MONDAY)
    held = dict(opened.holds)
    held[_ZONE] = ManualHold(on=False)
    during = _tick(schedule, _MONDAY + timedelta(seconds=30), opened.runtime, holds=held)
    assert _bits(schedule, during, _MONDAY + timedelta(seconds=30))[_ZONE] is False
    stop_at = _MONDAY + timedelta(seconds=600)
    stopped = _tick(schedule, stop_at, during.runtime, holds=during.holds)
    assert _ZONE not in stopped.holds
    assert _bits(schedule, stopped, stop_at)[_ZONE] is False
    resumed = _tick(schedule, _NEXT_MONDAY, stopped.runtime)
    assert resumed.runtime["morning"].phase == "starting"
    assert _bits(schedule, resumed, _NEXT_MONDAY)[_ZONE] is True


def test_return_to_schedule_clears_only_that_control() -> None:
    """Releasing one zone does not release the other hold."""
    schedule = _schedule(zone_ids=("z1", "z2"))
    opened = _tick(schedule, _MONDAY)
    holds = {_ZONE: ManualHold(on=False), _ZONE_B: ManualHold(on=False)}
    released = return_to_schedule(_ZONE, holds)
    assert _ZONE not in released
    assert released[_ZONE_B].on is False
    resolved = resolve_desired(
        [_ZONE, _ZONE_B],
        [schedule],
        released,
        {},
        set(),
        _MONDAY,
        opened.runtime,
    )
    assert resolved[_ZONE] is True
    assert resolved[_ZONE_B] is False
    lone = ChannelId("watering", 2, "solenoid", 1)
    alone = resolve_desired([lone], [schedule], return_to_schedule(lone, {lone: ManualHold(True)}), {}, set(), _MONDAY, {})
    assert alone[lone] is False


def test_restart_after_window_does_not_republish_schedule_on() -> None:
    """A missed stop persists off and does not clear another hold or the latch."""
    schedule = _schedule()
    at = _MONDAY + timedelta(hours=1)
    persisted = ScheduleRuntime(
        phase="running",
        pump_started=True,
        zone_channels=(_ZONE,),
        pump_channel=_PUMP,
        occurrence_start=_MONDAY,
    )
    holds = {_OTHER: ManualHold(on=True)}
    result = _tick(
        schedule,
        at,
        {"morning": persisted},
        holds=holds,
        suppress={_PUMP},
        synthesize=True,
    )
    assert result.runtime["morning"].phase == "idle"
    assert result.holds == holds
    assert result.suppress_auto_on == {_PUMP}
    resolved = _bits(schedule, result, at)
    assert resolved[_ZONE] is False
    assert resolved[_PUMP] is False
    assert resolved[_OTHER] is True
    desired = DesiredState()
    apply_resolution(desired, resolved, result.holds, result.suppress_auto_on, at)
    solenoids = Discovery(("watering",))
    solenoids.observe("watering/slot/1", "Online Solenoid addr=0x10", at)
    solenoids.observe("watering/slot/1/solenoids", "3 1 2 3", at)
    masks = solenoid_masks_due(solenoids, desired.solenoid_bits(), set(), at)
    assert [item.payload for item in masks] == ["1 off off on"]
    pumps = Discovery(("watering",))
    pumps.observe("watering/slot/1", "Online Pump addr=0x10", at)
    pumps.observe("watering/slot/1/pump", "off", at)
    beats = pump_heartbeats_due(pumps, desired.pump_bits(), desired.suppress_auto_on())
    assert [item.payload for item in beats] == ["1 off"]


def test_weather_advisor_false_skips_occurrence_once() -> None:
    """A refusal is remembered until the next occurrence and opens nothing."""

    class _Refuse:
        def __init__(self) -> None:
            self.calls = 0

        def allow(self, schedule: Schedule, at: datetime) -> bool:
            del schedule, at
            self.calls += 1
            return False

    advisor = _Refuse()
    first = _tick(schedule := _schedule(), _MONDAY, advisor=advisor)
    assert first.runtime["morning"].phase == "idle"
    assert first.runtime["morning"].suppressed_occurrence_start == _MONDAY
    assert first.warnings == ()
    assert _bits(schedule, first, _MONDAY)[_ZONE] is False
    second = _tick(schedule, _MONDAY + timedelta(seconds=10), first.runtime, advisor=advisor)
    assert advisor.calls == 1
    assert second.runtime["morning"].phase == "idle"
    third = _tick(schedule, _NEXT_MONDAY, second.runtime, advisor=advisor)
    assert advisor.calls == 2
    assert third.runtime["morning"].phase == "idle"


def test_post_reset_suppresses_auto_on_until_user_on_or_later_start_edge() -> None:
    """A latch set during a run waits. The next start edge clears it."""
    schedule = _schedule()
    opened = _tick(schedule, _MONDAY, suppress=set())
    assert opened.runtime["morning"].phase == "starting"
    assert _PUMP not in opened.suppress_auto_on
    reported = {_ZONE: _live("on", _MONDAY + timedelta(seconds=1))}
    latched = _tick(
        schedule,
        _MONDAY + timedelta(seconds=1),
        opened.runtime,
        reported=reported,
        suppress={_PUMP},
    )
    assert latched.runtime["morning"].phase == "starting"
    assert _PUMP in latched.suppress_auto_on
    assert _bits(schedule, latched, _MONDAY + timedelta(seconds=1), reported)[_PUMP] is False
    released = _tick(
        schedule,
        _MONDAY + timedelta(seconds=2),
        latched.runtime,
        reported=reported,
        suppress=set(),
    )
    assert released.runtime["morning"].phase == "running"
    assert released.runtime["morning"].pump_started is True
    stop_at = _MONDAY + timedelta(seconds=600)
    stopped = _tick(
        schedule,
        stop_at,
        released.runtime,
        reported={_PUMP: _live("off", stop_at)},
        suppress={_PUMP},
    )
    assert stopped.runtime["morning"].phase == "idle"
    assert _PUMP in stopped.suppress_auto_on
    nxt = _tick(
        schedule,
        _NEXT_MONDAY,
        stopped.runtime,
        reported={_ZONE: _live("on", _NEXT_MONDAY)},
        suppress=stopped.suppress_auto_on,
    )
    assert nxt.runtime["morning"].phase == "running"
    assert _PUMP not in nxt.suppress_auto_on
    assert _bits(schedule, nxt, _NEXT_MONDAY, {_ZONE: _live("on", _NEXT_MONDAY)})[_PUMP] is True


def test_disabling_an_active_schedule_stops_and_reenabling_starts() -> None:
    """Disabling is a stop. Enabling again inside the window is a start."""
    schedule = _schedule()
    opened = _tick(schedule, _MONDAY)
    running = _tick(
        schedule,
        _MONDAY + timedelta(seconds=1),
        opened.runtime,
        reported={_ZONE: _live("on", _MONDAY)},
    )
    disabled = _tick(_schedule(enabled=False), _MONDAY + timedelta(seconds=2), running.runtime)
    assert disabled.runtime["morning"].phase == "stopping"
    assert _bits(_schedule(enabled=False), disabled, _MONDAY + timedelta(seconds=2))[_PUMP] is False
    assert _bits(_schedule(enabled=False), disabled, _MONDAY + timedelta(seconds=2))[_ZONE] is True
    enabled = _tick(
        schedule,
        _MONDAY + timedelta(seconds=3),
        disabled.runtime,
        reported={_ZONE: _live("on", _MONDAY)},
    )
    assert enabled.runtime["morning"].phase == "running"


def test_parse_schedule_and_site_reject_bad_fields() -> None:
    """Days, duration, and coordinates follow the wire contract."""
    body = {
        "name": "Morning",
        "enabled": True,
        "days": [0, 2],
        "start_minute": 360,
        "duration_seconds": 900,
        "zone_ids": ["z1"],
        "pump_id": "p1",
        "colour": "royal",
    }
    parsed = parse_schedule(body, schedule_id="morning", kinds={"z1": "zone", "p1": "pump"})
    assert parsed.days == frozenset({0, 2})
    assert parsed.colour == "royal"
    with pytest.raises(ValueError):
        parse_schedule({**body, "days": [True]}, schedule_id="morning")
    with pytest.raises(ValueError):
        parse_schedule({**body, "duration_seconds": 59}, schedule_id="morning")
    with pytest.raises(ValueError):
        parse_schedule({**body, "enabled": 1}, schedule_id="morning")
    with pytest.raises(ValueError):
        parse_schedule({**body, "zone_ids": ["tank"]}, schedule_id="morning", kinds={"tank": "tank", "p1": "pump"})
    site = parse_site({"timezone": "Australia/Sydney", "latitude": None, "longitude": None})
    assert site.timezone == "Australia/Sydney"
    with pytest.raises(ValueError):
        parse_site({"timezone": "Not/AZone", "latitude": None, "longitude": None})
    with pytest.raises(ValueError):
        parse_site({"timezone": "UTC", "latitude": 1, "longitude": None})
    assert idle_runtime().phase == "idle"


def test_schedule_colour_is_a_palette_token() -> None:
    """A schedule stores one palette token and returns it on the wire."""
    body = {
        "name": "Morning",
        "enabled": True,
        "days": [0],
        "start_minute": 360,
        "duration_seconds": 900,
        "zone_ids": ["z1"],
        "pump_id": "p1",
        "colour": "amber",
    }
    parsed = parse_schedule(body, schedule_id="morning")
    assert parsed.colour == "amber"
    document = schedule_document(parsed, None, _MONDAY, ZoneInfo("UTC"))
    assert document["colour"] == "amber"
    with pytest.raises(ValueError):
        parse_schedule({**body, "colour": "pink"}, schedule_id="morning")
    missing = {key: value for key, value in body.items() if key != "colour"}
    with pytest.raises(ValueError):
        parse_schedule(missing, schedule_id="morning")


def test_forks_when_water_per_run_changes() -> None:
    """Duration, zones, and pump start a new id. Name and timing keep it."""
    base = _schedule()
    assert forks_schedule(base, _schedule(name="Later")) is False
    assert forks_schedule(base, _schedule(colour="green")) is False
    assert forks_schedule(base, _schedule(days=frozenset({0, 2}))) is False
    assert forks_schedule(base, _schedule(start_minute=400)) is False
    assert forks_schedule(base, _schedule(enabled=False)) is False
    assert forks_schedule(base, _schedule(rain_window="week")) is False
    assert forks_schedule(base, _schedule(anchor="sunrise", sun_offset_minutes=-30)) is False
    assert forks_schedule(base, _schedule(duration_seconds=1200)) is True
    assert forks_schedule(base, _schedule(pump_id="p2")) is True
    assert forks_schedule(base, _schedule(zone_ids=("z2",))) is True
    assert forks_schedule(base, _schedule(zone_ids=("z1", "z2"))) is True
    assert forks_schedule(base, _schedule(zone_ids=("z1",))) is False


def test_version_4_schedules_gain_cycled_colours(tmp_path) -> None:
    """A version 4 file gains a colour, and existing rows cycle through the palette.

    Version 3 already created schedule runtime. The list joins that table.
    """
    connection = connect(str(tmp_path / "v4.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (4)")
    connection.execute(
        """
        CREATE TABLE controller (
            prefix TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE schedule (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            enabled INTEGER NOT NULL,
            days_mask INTEGER NOT NULL,
            start_minute INTEGER NOT NULL,
            duration_seconds INTEGER NOT NULL,
            zone_ids TEXT NOT NULL,
            pump_object_id TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE schedule_runtime (
            schedule_id TEXT PRIMARY KEY,
            phase TEXT NOT NULL,
            phase_deadline INTEGER,
            suppressed_occurrence_start INTEGER,
            occurrence_start INTEGER,
            pump_started INTEGER NOT NULL
        )
        """
    )
    connection.executemany(
        """
        INSERT INTO schedule (
            id, name, enabled, days_mask, start_minute, duration_seconds, zone_ids, pump_object_id
        ) VALUES (?, ?, 1, 1, 360, 600, '[]', 'p')
        """,
        [("one", "One"), ("two", "Two"), ("three", "Three"), ("four", "Four"), ("five", "Five"), ("six", "Six")],
    )
    connection.commit()
    Repository(connection).migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 17
    stored = {item.id: item.colour for item in Repository(connection).list_schedules()}
    assert stored == {
        "one": "royal",
        "two": "green",
        "three": "amber",
        "four": "violet",
        "five": "teal",
        "six": "royal",
    }


def test_schedule_colour_round_trip(tmp_path) -> None:
    """Insert and update keep the colour token."""
    connection = connect(str(tmp_path / "fresh.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 17
    repository.insert_schedule(_schedule(colour="teal"))
    assert repository.list_schedules()[0].colour == "teal"
    assert repository.update_schedule(_schedule(colour="green"))
    assert repository.list_schedules()[0].colour == "green"


def test_unbound_pump_runs_without_a_pump_command() -> None:
    """A confirmed zone with no pump enters running and leaves the pump off."""
    schedule = _schedule()
    bindings = {"z1": ObjectBinding(_ZONE)}
    opened = _tick(schedule, _MONDAY, bindings=bindings)
    running = _tick(
        schedule,
        _MONDAY + timedelta(seconds=1),
        opened.runtime,
        bindings=bindings,
        reported={_ZONE: _live("on", _MONDAY)},
    )
    assert running.runtime["morning"].phase == "running"
    assert running.runtime["morning"].pump_started is False
    assert _bits(schedule, running, _MONDAY, {_ZONE: _live("on", _MONDAY)})[_PUMP] is False


def test_kind_conflict_pump_does_not_start() -> None:
    """A kind-conflicting pump is treated as unbound."""
    schedule = _schedule()
    bindings = {"z1": ObjectBinding(_ZONE), "p1": ObjectBinding(_PUMP, kind_conflict=True)}
    opened = _tick(schedule, _MONDAY, bindings=bindings)
    running = _tick(
        schedule,
        _MONDAY + timedelta(seconds=1),
        opened.runtime,
        bindings=bindings,
        reported={_ZONE: _live("on", _MONDAY)},
    )
    assert running.runtime["morning"].phase == "running"
    assert running.runtime["morning"].pump_started is False


def test_faulted_pump_stays_starting_until_the_fault_clears() -> None:
    """A fault blocks the pump step and does not abandon the zones."""
    schedule = _schedule()
    opened = _tick(schedule, _MONDAY)
    reported = {_ZONE: _live("on", _MONDAY), _PUMP: _live("fault", _MONDAY)}
    blocked = _tick(schedule, _MONDAY + timedelta(seconds=1), opened.runtime, reported=reported)
    assert blocked.runtime["morning"].phase == "starting"
    assert _bits(schedule, blocked, _MONDAY, reported)[_ZONE] is True
    assert _bits(schedule, blocked, _MONDAY, reported)[_PUMP] is False
    clear = {_ZONE: _live("on", _MONDAY), _PUMP: _live("off", _MONDAY)}
    running = _tick(schedule, _MONDAY + timedelta(seconds=2), blocked.runtime, reported=clear)
    assert running.runtime["morning"].phase == "running"


_PERTH = ZoneInfo("Australia/Perth")
_PLACE = {"latitude": -31.95, "longitude": 115.86}


def _body() -> dict[str, object]:
    """Return a legal clock schedule body.

    Returns:
        The wire object for a Monday 06:00 run.
    """
    return {
        "name": "Morning",
        "enabled": True,
        "days": [0],
        "start_minute": 360,
        "duration_seconds": 900,
        "zone_ids": ["z1"],
        "pump_id": "p1",
        "colour": "royal",
    }


def test_parse_schedule_stores_a_sun_offset() -> None:
    """A sunrise schedule keeps its clock minute and its signed offset."""
    parsed = parse_schedule({**_body(), "anchor": "sunrise", "sun_offset_minutes": -30}, schedule_id="morning")
    assert parsed.anchor == "sunrise"
    assert parsed.sun_offset_minutes == -30
    assert parsed.start_minute == 360
    omitted = parse_schedule(_body(), schedule_id="morning")
    assert omitted.anchor == "clock"
    assert omitted.sun_offset_minutes == 0
    with pytest.raises(ValueError):
        parse_schedule({**_body(), "sun_offset_minutes": 361}, schedule_id="morning")
    with pytest.raises(ValueError):
        parse_schedule({**_body(), "sun_offset_minutes": True}, schedule_id="morning")
    with pytest.raises(ValueError):
        parse_schedule({**_body(), "anchor": "dawn"}, schedule_id="morning")


def test_sunrise_offset_starts_at_the_trimmed_event() -> None:
    """Thirty minutes before Perth sunrise on 28 September 2026 is 05:28."""
    schedule = _schedule(anchor="sunrise", sun_offset_minutes=-30, duration_seconds=600)
    start = datetime(2026, 9, 28, 5, 28, tzinfo=_PERTH)
    before = datetime(2026, 9, 28, 5, 27, tzinfo=_PERTH)
    opened = _tick(schedule, start, tz=_PERTH, **_PLACE)
    assert opened.runtime["morning"].phase == "starting"
    assert opened.runtime["morning"].occurrence_start == start
    assert _tick(schedule, before, tz=_PERTH, **_PLACE).runtime["morning"].phase == "idle"
    assert _tick(schedule, start, tz=_PERTH).runtime["morning"].phase == "idle"
    during = datetime(2026, 9, 28, 5, 29, tzinfo=_PERTH)
    assert next_edge(schedule, during, _PERTH, **_PLACE) == datetime(2026, 9, 28, 5, 38, tzinfo=_PERTH)
    document = schedule_document(schedule, None, datetime(2026, 9, 28, 12, tzinfo=_PERTH), _PERTH, **_PLACE)
    assert document["anchor"] == "sunrise"
    assert document["sun_offset_minutes"] == -30
    assert document["day_starts"] == [5 * 60 + 28, None, None, None, None, None, None]


def test_sunset_offset_starts_after_the_event() -> None:
    """Fifteen minutes after Perth sunset on 28 September 2026 is 18:31."""
    schedule = _schedule(anchor="sunset", sun_offset_minutes=15, duration_seconds=600)
    start = datetime(2026, 9, 28, 18, 31, tzinfo=_PERTH)
    assert _tick(schedule, start, tz=_PERTH, **_PLACE).runtime["morning"].phase == "starting"
    earlier = datetime(2026, 9, 28, 18, 30, tzinfo=_PERTH)
    assert _tick(schedule, earlier, tz=_PERTH, **_PLACE).runtime["morning"].phase == "idle"


def test_sunday_sunset_offset_runs_after_midnight_and_not_as_monday() -> None:
    """A Sunday sunset six hours later starts Monday and stays Sunday's run."""
    sunday = _schedule(
        days=frozenset({6}),
        anchor="sunset",
        sun_offset_minutes=360,
        duration_seconds=20 * 60,
    )
    monday = _schedule(
        id="later",
        days=frozenset({0}),
        anchor="sunset",
        sun_offset_minutes=360,
        duration_seconds=20 * 60,
    )
    at = datetime(2026, 9, 28, 0, 20, tzinfo=_PERTH)
    assert schedule_covers(sunday, at, _PERTH, **_PLACE)
    assert not schedule_covers(monday, at, _PERTH, **_PLACE)
    window = datetime(2026, 9, 28, 0, 0, tzinfo=_PERTH)
    found = occurrence_starts(sunday, window, window + timedelta(days=1), _PERTH, **_PLACE)
    assert found == [datetime(2026, 9, 28, 0, 15, tzinfo=_PERTH)]
    sunday_only = occurrence_starts(sunday, window - timedelta(days=1), window, _PERTH, **_PLACE)
    assert sunday_only == []


def test_monday_sunrise_offset_can_start_the_evening_before() -> None:
    """Monday's sunrise minus six hours starts on Sunday evening."""
    monday = _schedule(anchor="sunrise", sun_offset_minutes=-360, duration_seconds=30 * 60)
    sunday = _schedule(
        id="evening",
        days=frozenset({6}),
        anchor="sunrise",
        sun_offset_minutes=-360,
        duration_seconds=30 * 60,
    )
    at = datetime(2026, 9, 27, 23, 59, tzinfo=_PERTH)
    assert schedule_covers(monday, at, _PERTH, **_PLACE)
    assert not schedule_covers(sunday, at, _PERTH, **_PLACE)
    assert monday.days == frozenset({0})


def test_a_day_with_no_sunrise_does_not_start() -> None:
    """A polar day with the sun below the horizon has no occurrence."""
    schedule = _schedule(anchor="sunrise", days=frozenset(range(7)))
    at = datetime(2026, 12, 21, 12, tzinfo=_UTC)
    zone = ZoneInfo("UTC")
    assert not schedule_covers(schedule, at, zone, latitude=80.0, longitude=0.0)
    assert occurrence_starts(
        schedule,
        at - timedelta(hours=12),
        at + timedelta(hours=12),
        zone,
        latitude=80.0,
        longitude=0.0,
    ) == []


def test_version_16_gains_a_clock_anchor(tmp_path) -> None:
    """A version 16 schedule stays on the clock with no sun offset."""
    connection = connect(str(tmp_path / "v16.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (16)")
    connection.execute(
        """
        CREATE TABLE schedule (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            enabled INTEGER NOT NULL,
            days_mask INTEGER NOT NULL,
            start_minute INTEGER NOT NULL,
            duration_seconds INTEGER NOT NULL,
            zone_ids TEXT NOT NULL,
            pump_object_id TEXT NOT NULL,
            colour TEXT NOT NULL,
            rain_window TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        INSERT INTO schedule (
            id, name, enabled, days_mask, start_minute, duration_seconds,
            zone_ids, pump_object_id, colour, rain_window
        ) VALUES ('one', 'One', 1, 1, 360, 600, '[]', 'p', 'royal', 'off')
        """
    )
    connection.commit()
    assert Repository(connection).migrate() == 17
    row = connection.execute("SELECT anchor, sun_offset_minutes FROM schedule").fetchone()
    assert row is not None
    assert row["anchor"] == "clock"
    assert int(row["sun_offset_minutes"]) == 0


def test_sun_anchor_round_trip(tmp_path) -> None:
    """Insert and update keep the anchor and the offset."""
    connection = connect(str(tmp_path / "sun.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    repository.insert_schedule(_schedule(anchor="sunset", sun_offset_minutes=15))
    stored = repository.list_schedules()[0]
    assert stored.anchor == "sunset"
    assert stored.sun_offset_minutes == 15
    assert repository.update_schedule(_schedule(anchor="sunrise", sun_offset_minutes=-45))
    updated = repository.schedule_by_id("morning")
    assert updated is not None
    assert updated.anchor == "sunrise"
    assert updated.sun_offset_minutes == -45
    assert updated.start_minute == 12 * 60
