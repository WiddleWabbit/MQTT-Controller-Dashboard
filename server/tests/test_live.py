"""Reported-state cache for the watcher."""

from datetime import datetime, timedelta, timezone

from watering_dashboard.domain.live import LiveState, is_stale
from watering_dashboard.domain.subscriptions import subscription_topics

_T0 = datetime(2026, 9, 26, 12, 0, tzinfo=timezone.utc)


def test_injected_channel_appears_in_the_snapshot() -> None:
    """A pump payload under a registered prefix is reported."""
    live = LiveState(("watering",))
    assert live.apply("watering/slot/1/pump", "off", _T0)
    snapshot = live.snapshot(_T0, mqtt_connected=True)
    assert snapshot["reported"] == [
        {
            "prefix": "watering",
            "slot": 1,
            "kind": "pump",
            "channel": None,
            "payload": "off",
            "received_at": int(_T0.timestamp() * 1000),
            "stale": False,
            "fault_reason": None,
        }
    ]
    assert snapshot["desired"] == []
    assert snapshot["cutoff_unprotected"] == []


def test_malformed_channel_is_ignored() -> None:
    """A bad solenoid word does not replace a previous good payload."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/solenoid/1", "off", _T0)
    assert live.apply("watering/slot/1/solenoid/1", "ON", _T0) is False
    reported = live.snapshot(_T0, mqtt_connected=False)["reported"]
    assert reported[0]["payload"] == "off"


def test_other_prefix_is_ignored() -> None:
    """A topic outside the configured prefixes does not enter the cache."""
    live = LiveState(("watering",))
    assert live.apply("shed/slot/1/pump", "on", _T0) is False
    assert live.snapshot(_T0, mqtt_connected=False)["reported"] == []


def test_stale_at_180_seconds_not_at_179() -> None:
    """A channel is fresh at 179 seconds and stale at 180."""
    seen = _T0
    assert is_stale(seen, seen + timedelta(seconds=179)) is False
    assert is_stale(seen, seen + timedelta(seconds=180)) is True
    live = LiveState(("watering",))
    live.apply("watering/slot/1/sensor/1", "connected 2500", seen)
    fresh = live.snapshot(seen + timedelta(seconds=179), mqtt_connected=True)
    stale = live.snapshot(seen + timedelta(seconds=180), mqtt_connected=True)
    assert fresh["reported"][0]["stale"] is False
    assert stale["reported"][0]["stale"] is True
    assert stale["reported"][0]["payload"] == "connected 2500"


def test_unseen_channel_is_not_stale() -> None:
    """A channel with no payload is absent, and an unseen slot is not stale."""
    assert is_stale(None, _T0) is False
    live = LiveState(("watering",))
    snapshot = live.snapshot(_T0 + timedelta(hours=1), mqtt_connected=False)
    assert snapshot["reported"] == []
    assert [slot["state"] for slot in snapshot["slots"]] == ["unseen"] * 4
    assert all("stale" not in slot for slot in snapshot["slots"])


def test_old_slot_line_is_not_a_stale_channel() -> None:
    """Slot lines are kept after 180 seconds and are not marked stale."""
    live = LiveState(("watering",))
    live.apply("watering/slot/2", "Online Sensor addr=0x10", _T0)
    later = live.snapshot(_T0 + timedelta(minutes=10), mqtt_connected=True)
    slot = next(row for row in later["slots"] if row["slot"] == 2)
    assert slot["state"] == "online"
    assert slot["kind"] == "Sensor"
    assert slot["address"] == "0x10"
    assert slot["address_warning"] is True
    assert "stale" not in slot
    assert later["reported"] == []


def test_matching_address_is_not_a_warning() -> None:
    """Slot 1 expects address 0x10."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1", "Online Pump addr=0x10", _T0)
    slot = live.snapshot(_T0, mqtt_connected=True)["slots"][0]
    assert slot["address_warning"] is False


def test_online_pump_drops_channels_from_the_previous_module() -> None:
    """A slot that comes online as a pump forgets the sensor and solenoid rows."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/sensor/1", "disconnected", _T0)
    live.apply("watering/slot/1/sensor/2", "connected 6275", _T0)
    live.apply("watering/slot/1/solenoid/1", "off", _T0)
    live.apply("watering/slot/2/sensor/1", "connected 10", _T0)
    live.apply("watering/slot/1", "Online Pump addr=0x10", _T0)
    reported = live.snapshot(_T0, mqtt_connected=True)["reported"]
    assert [(row["slot"], row["kind"]) for row in reported] == [(2, "sensor")]
    assert live.apply("watering/slot/1/sensor/1", "disconnected", _T0) is False
    assert live.apply("watering/slot/1/pump", "off", _T0) is True
    again = live.snapshot(_T0, mqtt_connected=True)["reported"]
    assert [(row["slot"], row["kind"], row["payload"]) for row in again] == [
        (1, "pump", "off"),
        (2, "sensor", "connected 10"),
    ]


def test_empty_slot_drops_its_channels_and_rejects_a_later_one() -> None:
    """Empty clears the bay. A later channel is not put back on it."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/solenoid/1", "on", _T0)
    live.apply("watering/slot/1/sensor/2", "connected 6275", _T0)
    live.apply("watering/slot/2/sensor/1", "connected 10", _T0)
    live.apply("watering/slot/1", "Empty", _T0)
    reported = live.snapshot(_T0, mqtt_connected=True)["reported"]
    assert [(row["slot"], row["kind"]) for row in reported] == [(2, "sensor")]
    assert live.apply("watering/slot/1/pump", "off", _T0) is False
    assert [(row["slot"], row["kind"]) for row in live.snapshot(_T0, mqtt_connected=True)["reported"]] == [
        (2, "sensor")
    ]
    live.apply("watering/slot/1", "Online Sensor addr=0x10", _T0)
    assert live.apply("watering/slot/1/sensor/1", "disconnected", _T0) is True


def test_fault_still_keeps_the_last_channels() -> None:
    """A fault is not an empty bay, so the last report stays."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/pump", "fault", _T0)
    live.apply("watering/slot/1", "Fault Nack", _T0)
    reported = live.snapshot(_T0, mqtt_connected=True)["reported"]
    assert reported[0]["payload"] == "fault"
    assert live.snapshot(_T0, mqtt_connected=True)["slots"][0]["state"] == "fault"


def test_sensor_on_is_stored_as_connected() -> None:
    """A live ``on`` count is the same stored reading as ``connected``."""
    live = LiveState(("watering",))
    assert live.apply("watering/slot/1/sensor/1", "on 2500", _T0) is True
    reported = live.snapshot(_T0, mqtt_connected=True)["reported"][0]
    assert reported["payload"] == "connected 2500"
    assert live.apply("watering/slot/1/sensor/1", "on", _T0) is False
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["payload"] == "connected 2500"


def test_pump_fault_count_then_reason_attaches() -> None:
    """``1 slow-start`` is the same reason as the old ``slow-start 0`` line."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/pump", "fault", _T0)
    assert live.apply("watering/slot/1/pump/fault", "1 slow-start", _T0) is True
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] == "slow-start"
    assert live.apply("watering/slot/1/pump/fault", "1 9", _T0) is True
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] == "9"
    assert live.apply("watering/slot/1/pump/fault", "1 none", _T0) is True
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] is None


def test_pump_fault_reason_attaches_and_clears() -> None:
    """The pump reason sits on the faulted channel and leaves with the fault."""
    live = LiveState(("watering",))
    assert live.apply("watering/slot/1/pump/fault", "slow-start 0", _T0) is True
    assert live.snapshot(_T0, mqtt_connected=True)["reported"] == []
    live.apply("watering/slot/1/pump", "fault", _T0)
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] == "slow-start"
    assert live.apply("watering/slot/1/pump/fault", "nope", _T0) is False
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] == "slow-start"
    assert live.apply("watering/slot/1/pump/now", "held 0 1 0 1 1 1", _T0) is False
    assert live.apply("watering/slot/1/pump/cycle", "1 2 3 4 5 6 7 8", _T0) is False
    assert live.apply("watering/slot/1/pump/totals", "1 2 3 4 5 6", _T0) is False
    assert live.apply("watering/slot/1/pump/fault", "none 0", _T0) is True
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] is None
    live.apply("watering/slot/1/pump/fault", "overcurrent 0", _T0)
    live.apply("watering/slot/1/pump", "off", _T0)
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] is None


def test_pump_samples_attach_without_counting_as_status() -> None:
    """Now, cycle, and totals sit on the pump row and do not change its word."""
    live = LiveState(("watering",))
    assert live.apply("watering/slot/1/pump/now", "held 0 1 0 12000 4000 42", _T0) is False
    assert live.take_view_refresh() is True
    assert live.snapshot(_T0, mqtt_connected=True)["reported"] == []
    assert live.apply("watering/slot/1/pump", "on", _T0) is True
    assert live.take_view_refresh() is False
    row = live.snapshot(_T0, mqtt_connected=True)["reported"][0]
    assert row["payload"] == "on"
    assert row["stats"]["now"]["phase"] == "held"
    assert row["stats"]["now"]["milliamps"] == 4000
    assert row["stats"]["now"]["power_good"] is False
    assert row["stats"]["stale"] is False
    assert live.apply(
        "watering/slot/1/pump/cycle", "13000 11000 8000 12000 3600 180 420 720", _T0
    ) is False
    assert live.apply("watering/slot/1/pump/totals", "142 136800 12400 14200 3 720", _T0) is False
    assert live.take_view_refresh() is True
    stats = live.snapshot(_T0, mqtt_connected=True)["reported"][0]["stats"]
    assert stats["cycle"]["peak_milliamps"] == 8000
    assert stats["totals"]["cycles"] == 142
    assert stats["totals"]["failed_starts"] == 3
    assert stats["now"]["run_seconds"] == 42
    assert live.apply("watering/slot/1/pump/now", "nope", _T0) is False
    assert live.take_view_refresh() is False
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["stats"]["now"]["phase"] == "held"
    assert live.apply("watering/slot/1/pump/now", "running 0 1 1 12000 4100 43", _T0) is False
    replaced = live.snapshot(_T0, mqtt_connected=True)["reported"][0]["stats"]
    assert replaced["now"]["phase"] == "running"
    assert replaced["now"]["milliamps"] == 4100
    assert replaced["cycle"]["run_seconds"] == 720
    assert live.take_view_refresh() is True
    live.apply("watering/slot/1", "Empty", _T0)
    assert live.snapshot(_T0, mqtt_connected=True)["reported"] == []
    assert live.apply("watering/slot/1/pump/now", "held 0 1 0 12000 4000 0", _T0) is False
    assert live.take_view_refresh() is False
    live.apply("watering/slot/1", "Online Pump addr=0x10", _T0)
    live.apply("watering/slot/1/pump", "off", _T0)
    assert "stats" not in live.snapshot(_T0, mqtt_connected=True)["reported"][0]
    live.apply("watering/slot/1/pump/now", "off 0 0 0 0 0 0", _T0)
    assert live.take_view_refresh() is True
    later = _T0 + timedelta(seconds=180)
    assert live.snapshot(later, mqtt_connected=True)["reported"][0]["stats"]["stale"] is True
    live.apply("watering/slot/1", "Online Sensor addr=0x10", _T0)
    assert live.snapshot(_T0, mqtt_connected=True)["reported"] == []
    assert live.apply("watering/slot/1/pump/now", "held 0 1 0 1 1 1", later) is False
    assert live.take_view_refresh() is False


def test_sensor_fault_list_names_one_input() -> None:
    """Each input keeps its own word. Unavailable and a shorter list clear the rest."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/sensor/1", "off", _T0)
    live.apply("watering/slot/1/sensor/2", "fault", _T0)
    live.apply("watering/slot/1/sensor/3", "connected 10", _T0)
    assert live.apply("watering/slot/1/sensors/fault", "3 none overcurrent none", _T0) is True
    reasons = {
        row["channel"]: row["fault_reason"]
        for row in live.snapshot(_T0, mqtt_connected=True)["reported"]
    }
    assert reasons == {1: None, 2: "overcurrent", 3: None}
    assert live.apply("watering/slot/1/sensors/fault", "3 none", _T0) is False
    assert live.apply("watering/slot/1/sensors/fault", "1 none", _T0) is True
    after = {
        row["channel"]: row["fault_reason"]
        for row in live.snapshot(_T0, mqtt_connected=True)["reported"]
    }
    assert after[2] is None
    live.apply("watering/slot/1/sensors/fault", "2 none overcurrent", _T0)
    assert live.apply("watering/slot/1/sensors/fault", "unavailable", _T0) is True
    cleared = live.snapshot(_T0, mqtt_connected=True)["reported"]
    assert all(row["fault_reason"] is None for row in cleared)


def test_empty_slot_and_a_different_module_drop_fault_reasons() -> None:
    """A reason is not kept on an empty bay or on the wrong module."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/pump", "fault", _T0)
    live.apply("watering/slot/1/pump/fault", "stuck-on 0", _T0)
    live.apply("watering/slot/1", "Empty", _T0)
    assert live.apply("watering/slot/1/pump/fault", "stuck-on 0", _T0) is False
    live.apply("watering/slot/1", "Online Pump addr=0x10", _T0)
    live.apply("watering/slot/1/pump", "fault", _T0)
    assert live.snapshot(_T0, mqtt_connected=True)["reported"][0]["fault_reason"] is None

    live.apply("watering/slot/2/sensor/2", "fault", _T0)
    live.apply("watering/slot/2/sensors/fault", "2 none overcurrent", _T0)
    live.apply("watering/slot/2", "Online Pump addr=0x11", _T0)
    assert live.apply("watering/slot/2/sensors/fault", "2 none overcurrent", _T0) is False
    live.apply("watering/slot/2", "Online Sensor addr=0x11", _T0)
    live.apply("watering/slot/2/sensor/2", "fault", _T0)
    sensor = live.snapshot(_T0, mqtt_connected=True)["reported"]
    slot2 = [row for row in sensor if row["slot"] == 2]
    assert slot2[0]["fault_reason"] is None


def test_solenoid_fault_reason_and_samples_stay_on_that_output() -> None:
    """A reason sits beside fault. Cycle and totals do not change the word."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/solenoid/1", "on", _T0)
    live.apply("watering/slot/1/solenoid/2", "fault", _T0)
    assert live.apply("watering/slot/1/solenoids/fault", "2 none dropout", _T0) is True
    reasons = {
        row["channel"]: row["fault_reason"]
        for row in live.snapshot(_T0, mqtt_connected=True)["reported"]
    }
    assert reasons == {1: None, 2: "dropout"}
    assert live.apply("watering/slot/1/solenoids/fault", "2 no-power power-lost", _T0) is True
    power = {
        row["channel"]: row["fault_reason"]
        for row in live.snapshot(_T0, mqtt_connected=True)["reported"]
    }
    assert power == {1: "no-power", 2: "power-lost"}
    assert live.apply("watering/slot/1/solenoids/fault", "2 none", _T0) is False
    assert live.apply("watering/slot/1/solenoids/fault", "unavailable", _T0) is False
    assert live.apply("watering/slot/1/solenoids/fault", "0", _T0) is True
    cleared = live.snapshot(_T0, mqtt_connected=True)["reported"]
    assert all(row["fault_reason"] is None for row in cleared)
    live.apply("watering/slot/1/solenoids/fault", "2 none short", _T0)
    assert live.apply("watering/slot/1/solenoid/2", "off", _T0) is True
    after = {row["channel"]: row["fault_reason"] for row in live.snapshot(_T0, mqtt_connected=True)["reported"]}
    assert after[2] is None

    assert live.apply(
        "watering/slot/1/solenoid/1/cycle", "live 120 4 1 80 160 40 12", _T0
    ) is False
    assert live.take_view_refresh() is True
    assert live.apply("watering/slot/1/solenoid/1/totals", "3 120 2 40 110", _T0) is False
    row = next(
        item
        for item in live.snapshot(_T0, mqtt_connected=True)["reported"]
        if item["channel"] == 1
    )
    assert row["payload"] == "on"
    assert row["stats"]["cycle"]["phase"] == "live"
    assert row["stats"]["cycle"]["average_hold_milliamps"] == 120
    assert row["stats"]["cycle"]["average_drop_milliamps"] == 40
    assert row["stats"]["totals"]["holds"] == 3
    assert row["stats"]["totals"]["seconds"] == 120
    assert row["stats"]["stale"] is False
    assert "now" not in row["stats"]
    assert live.take_view_refresh() is True
    sibling = next(
        item
        for item in live.snapshot(_T0, mqtt_connected=True)["reported"]
        if item["channel"] == 2
    )
    assert "stats" not in sibling
    assert live.apply("watering/slot/1/solenoid/1/cycle", "nope", _T0) is False
    assert live.take_view_refresh() is False
    kept = next(
        item
        for item in live.snapshot(_T0, mqtt_connected=True)["reported"]
        if item["channel"] == 1
    )
    assert kept["stats"]["cycle"]["phase"] == "live"
    later = _T0 + timedelta(seconds=180)
    assert live.snapshot(later, mqtt_connected=True)["reported"][0]["stats"]["stale"] is True
    live.apply("watering/slot/1", "Empty", _T0)
    assert live.snapshot(_T0, mqtt_connected=True)["reported"] == []
    assert live.apply(
        "watering/slot/1/solenoid/1/cycle", "live 1 1 1 1 1 1 1", later
    ) is False
    assert live.take_view_refresh() is False


def test_subscription_topics_are_per_prefix_and_never_hash() -> None:
    """The watcher listens on P/slot/# and P/controller."""
    topics = subscription_topics(["watering", "shed"])
    assert topics == [
        "watering/slot/#",
        "watering/controller",
        "shed/slot/#",
        "shed/controller",
    ]
    assert "#" not in topics
    assert subscription_topics([]) == []


def test_slot_revision_is_stored_and_other_kinds_are_dropped() -> None:
    """A suffixed online line keeps the revisions and drops another kind."""
    live = LiveState(("watering",))
    live.apply("watering/slot/1/pump", "off", _T0)
    assert live.apply(
        "watering/slot/1",
        "Online Sensor addr=0x10 board 2 firmware 1",
        _T0,
    )
    snapshot = live.snapshot(_T0, mqtt_connected=True)
    slot = next(row for row in snapshot["slots"] if row["slot"] == 1)
    assert slot["state"] == "online"
    assert slot["board"] == 2
    assert slot["firmware"] == 1
    assert snapshot["reported"] == []
    old = live.apply("watering/slot/1", "Online Sensor addr=0x10", _T0)
    assert old is True
    cleared = next(
        row for row in live.snapshot(_T0, mqtt_connected=True)["slots"] if row["slot"] == 1
    )
    assert cleared["board"] is None and cleared["firmware"] is None


def test_controller_revision_ignores_a_bad_payload() -> None:
    """A good controller line stays when a later payload is malformed."""
    live = LiveState(("watering",))
    assert live.apply("watering/controller", "board 1 firmware 8", _T0)
    assert live.apply("watering/controller", "board 1", _T0) is False
    assert live.apply("watering/controller", "board 1 firmware 8", _T0) is False
    assert live.snapshot(_T0, mqtt_connected=True)["revisions"] == [
        {"prefix": "watering", "board": 1, "firmware": 8}
    ]
