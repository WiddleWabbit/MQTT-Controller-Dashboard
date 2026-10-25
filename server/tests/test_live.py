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


def test_subscription_topics_are_per_prefix_and_never_hash() -> None:
    """The watcher listens on P/slot/# only."""
    topics = subscription_topics(["watering", "shed"])
    assert topics == ["watering/slot/#", "shed/slot/#"]
    assert "#" not in topics
    assert subscription_topics([]) == []
