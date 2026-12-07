"""Slot and object chosen for one logged MQTT message."""

from datetime import timedelta

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.mqtt_log import LOG_RETENTION, object_for_message, outbound_command
from watering_dashboard.domain.subscriptions import controller_name


def test_outbound_command_reads_the_slot_from_the_payload() -> None:
    """Pump, mask, and inventory query each name one slot."""
    assert outbound_command("watering/pump", "2 off") == ("watering", 2, "pump", None)
    assert outbound_command("watering/pump", "2 reset") == ("watering", 2, "pump", None)
    assert outbound_command("shed_board/solenoid", "4 on off") == ("shed_board", 4, None, None)
    assert outbound_command("watering/solenoid/connected", "3") == ("watering", 3, None, None)
    assert outbound_command("watering/sensor", "1 2 on") == ("watering", 1, "sensor", 2)
    assert outbound_command("watering/sensor", "1 2 off") == ("watering", 1, "sensor", 2)
    assert outbound_command("watering/sensor", "1 2 reset") == ("watering", 1, "sensor", 2)
    assert outbound_command("watering/sensor/read", "1 2") == ("watering", 1, "sensor", 2)
    assert outbound_command("watering/sensor/connected", "1") == ("watering", 1, None, None)
    assert outbound_command("watering/solenoid/connected", "9") is None
    assert outbound_command("watering/solenoids", "4 on off") is None
    assert outbound_command("watering/slot/1/solenoids", "4 1 2 4") is None
    assert outbound_command("watering/slot/1", "Empty") is None
    assert outbound_command("watering/pump", "") is None


def test_object_for_message_follows_the_channel_linked_at_that_moment() -> None:
    """A pump topic has no channel. The binding uses channel 1."""
    bindings = [
        Binding("tank-main", "watering", 1, 2, "sensor"),
        Binding("pump-house", "watering", 3, 1, "pump"),
        Binding("controller-board", "watering", None, None, "controller"),
    ]
    assert object_for_message(bindings, "watering", 3, "pump", None) == "pump-house"
    assert object_for_message(bindings, "watering", 1, "sensor", 2) == "tank-main"
    assert object_for_message(bindings, "watering", 1, None, None) is None
    assert object_for_message(bindings, "watering", 2, "pump", None) is None
    assert object_for_message(bindings, "watering", 1, "controller", None) is None


def test_log_retention_is_fourteen_days() -> None:
    """Chart samples keep two years. The message log keeps fourteen days."""
    assert LOG_RETENTION == timedelta(days=14)


def test_controller_name_allows_spaces_and_rejects_a_blank() -> None:
    """The display name is not the MQTT prefix."""
    assert controller_name("  Glass house  ") == "Glass house"
    assert controller_name("x" * 64) == "x" * 64
    assert controller_name("") is None
    assert controller_name("   ") is None
    assert controller_name("a\nb") is None
    assert controller_name("x" * 65) is None
