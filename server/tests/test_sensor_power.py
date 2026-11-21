"""Default-on sensor inputs and a sticky manual off."""

from datetime import datetime, timedelta, timezone

from watering_dashboard.command_service import command_sensor, command_sensor_read
from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.repeater import (
    Discovery,
    sensor_commands_due,
    sensor_queries_due,
)

_T0 = datetime(2026, 11, 9, 12, 0, tzinfo=timezone.utc)


def _sensor_slot(discovery: Discovery, count: str = "3") -> None:
    """Put slot 1 online as a sensor and give it an input count.

    Args:
        discovery: Poll memory.
        count: ``P/slot/1/sensors`` payload.
    """
    discovery.observe("watering/slot/1", "Online Sensor addr=0x10", _T0)
    discovery.observe("watering/slot/1/sensors", count, _T0)


def _payloads(discovery: Discovery, overrides: set[tuple[str, int, int]] | None = None) -> list[str]:
    """Return the sensor command payloads still due.

    Args:
        discovery: Poll memory.
        overrides: Inputs held off.

    Returns:
        Payload strings.
    """
    held = set() if overrides is None else overrides
    return [item.payload for item in sensor_commands_due(discovery, held)]


def test_inventory_commands_on_only_after_an_off_report() -> None:
    """A count alone publishes nothing. ``off`` is commanded on until it changes."""
    discovery = Discovery(("watering",))
    asked: dict[tuple[str, int], datetime] = {}
    discovery.observe("watering/slot/1", "Online Sensor addr=0x10", _T0)
    query = sensor_queries_due(discovery, asked, _T0)
    assert [(item.topic, item.payload) for item in query] == [("watering/sensor/connected", "1")]
    assert sensor_queries_due(discovery, asked, _T0 + timedelta(seconds=1)) == []
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensors", "3", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/1", "connected 2500", _T0)
    discovery.observe("watering/slot/1/sensor/2", "disconnected", _T0)
    discovery.observe("watering/slot/1/sensor/3", "off", _T0)
    assert _payloads(discovery) == ["1 3 on"]
    assert _payloads(discovery) == ["1 3 on"]
    discovery.observe("watering/slot/1/sensor/3", "disconnected", _T0)
    assert _payloads(discovery) == []
    assert sensor_queries_due(discovery, asked, _T0 + timedelta(seconds=181)) == []


def test_desired_on_accepts_every_report_except_off() -> None:
    """Connected, disconnected, fault, unavailable, and silence publish nothing."""
    discovery = Discovery(("watering",))
    _sensor_slot(discovery)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/1", "connected 2500", _T0)
    discovery.observe("watering/slot/1/sensor/2", "disconnected", _T0)
    discovery.observe("watering/slot/1/sensor/3", "fault", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/1", "unavailable", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/2", "off", _T0)
    assert _payloads(discovery) == ["1 2 on"]
    discovery.observe("watering/slot/1/sensor/2", "connected 2400", _T0)
    assert _payloads(discovery) == []


def test_disconnected_does_not_command_on() -> None:
    """An open jack is already acceptable. A held-off open jack is still turned off."""
    discovery = Discovery(("watering",))
    discovery.observe("watering/slot/1", "Online Sensor addr=0x10", _T0)
    discovery.observe("watering/slot/1/sensor/1", "disconnected", _T0)
    discovery.observe("watering/slot/1/sensor/2", "disconnected", _T0)
    discovery.observe("watering/slot/1/sensors", "3", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/3", "disconnected", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/1", "connected 2400", _T0)
    assert _payloads(discovery) == []
    assert _payloads(discovery, {("watering", 1, 2)}) == ["1 2 off"]
    discovery.observe("watering/slot/1/sensor/2", "off", _T0)
    assert _payloads(discovery) == ["1 2 on"]
    assert _payloads(discovery, {("watering", 1, 2)}) == []


def test_listed_indexes_do_not_command_on() -> None:
    """``3 1`` waits for that input's own ``off``. The index is not a command."""
    discovery = Discovery(("watering",))
    _sensor_slot(discovery, "3 1")
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/2", "off", _T0)
    assert _payloads(discovery) == ["1 2 on"]


def test_count_zero_and_unavailable_publish_nothing() -> None:
    """An empty module, a failed read, and a silent input are not commanded."""
    discovery = Discovery(("watering",))
    _sensor_slot(discovery, "0")
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensors", "unavailable", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensors", "3", _T0)
    discovery.observe("watering/slot/1/sensor/1", "unavailable", _T0)
    discovery.observe("watering/slot/1/sensor/2", "fault", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/3", "off", _T0)
    assert _payloads(discovery) == ["1 3 on"]


def test_override_republishes_off_and_a_surprise_off_turns_back_on() -> None:
    """Held off stays off. Desired on publishes on again only when the report is off."""
    discovery = Discovery(("watering",))
    _sensor_slot(discovery)
    overrides = {("watering", 1, 2)}
    assert _payloads(discovery, overrides) == ["1 2 off"]
    discovery.observe("watering/slot/1/sensor/2", "off", _T0)
    assert "1 2 off" not in _payloads(discovery, overrides)
    discovery.observe("watering/slot/1/sensor/2", "connected 9", _T0)
    assert "1 2 off" in _payloads(discovery, overrides)
    discovery.observe("watering/slot/1/sensor/2", "disconnected", _T0)
    assert "1 2 off" in _payloads(discovery, overrides)
    discovery.observe("watering/slot/1/sensor/2", "fault", _T0)
    assert "1 2 off" not in _payloads(discovery, overrides)
    discovery.observe("watering/slot/1/sensor/2", "unavailable", _T0)
    assert "1 2 off" not in _payloads(discovery, overrides)
    discovery.observe("watering/slot/1/sensor/1", "off", _T0)
    assert "1 1 on" in _payloads(discovery, overrides)
    assert "1 2 off" not in _payloads(discovery, overrides)


def test_missing_report_while_overridden_publishes_off() -> None:
    """A lost off is retried until the input reports off."""
    discovery = Discovery(("watering",))
    _sensor_slot(discovery, "1")
    assert _payloads(discovery, {("watering", 1, 1)}) == ["1 1 off"]


def test_leaving_the_sensor_module_clears_reports() -> None:
    """A later return waits for ``off``. A connected report from the last visit is gone."""
    discovery = Discovery(("watering",))
    _sensor_slot(discovery, "1")
    discovery.observe("watering/slot/1/sensor/1", "connected 2500", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1", "Empty", _T0)
    discovery.observe("watering/slot/1", "Online Sensor addr=0x10", _T0)
    discovery.observe("watering/slot/1/sensors", "1", _T0)
    assert _payloads(discovery) == []
    discovery.observe("watering/slot/1/sensor/1", "off", _T0)
    assert _payloads(discovery) == ["1 1 on"]


def test_command_sensor_fault_reset_and_read() -> None:
    """On during fault changes nothing. Off still publishes off. Reset is reset alone."""
    discovery = Discovery(("watering",))
    desired = DesiredState()
    _sensor_slot(discovery, "1")
    discovery.observe("watering/slot/1/sensor/1", "fault", _T0)
    rejected = command_sensor(desired, discovery, "watering", 1, 1, "on", _T0)
    assert rejected.status == 409
    assert rejected.body == {"error": "sensor_fault"}
    assert desired.sensor_overrides() == set()
    assert rejected.outbounds == ()
    reset = command_sensor(desired, discovery, "watering", 1, 1, "reset", _T0)
    assert reset.status == 204
    assert [item.payload for item in reset.outbounds] == ["1 1 reset"]
    assert desired.sensor_overrides() == set()
    off = command_sensor(desired, discovery, "watering", 1, 1, "off", _T0)
    assert off.status == 204
    assert [item.payload for item in off.outbounds] == ["1 1 off"]
    assert desired.sensor_overrides() == {("watering", 1, 1)}
    read = command_sensor_read("watering", 1, 1)
    assert read.status == 204
    assert [(item.topic, item.payload) for item in read.outbounds] == [("watering/sensor/read", "1 1")]
    assert desired.sensor_overrides() == {("watering", 1, 1)}
    above = command_sensor(desired, discovery, "watering", 1, 2, "on", _T0)
    assert above.status == 400
    assert above.body == {"error": "bad_channel"}


def test_reset_while_healthy_is_rejected() -> None:
    """Reset is only accepted while the report is fault."""
    discovery = Discovery(("watering",))
    desired = DesiredState()
    _sensor_slot(discovery, "1")
    discovery.observe("watering/slot/1/sensor/1", "connected 2500", _T0)
    outcome = command_sensor(desired, discovery, "watering", 1, 1, "reset", _T0)
    assert outcome.status == 409
    assert outcome.body == {"error": "not_fault"}
    assert outcome.outbounds == ()


def test_copy_keeps_a_sensor_override() -> None:
    """A schedule tick that adopts a copy does not drop a manual off."""
    desired = DesiredState()
    desired.override_sensor_off("watering", 1, 2, _T0)
    copied = desired.copy()
    desired.clear_sensor_override("watering", 1, 2)
    desired.adopt(copied)
    assert desired.sensor_overrides() == {("watering", 1, 2)}
    rows = desired.snapshot_rows()
    assert rows == [
        {
            "prefix": "watering",
            "slot": 1,
            "kind": "sensor",
            "channel": 2,
            "on": False,
            "manual_hold": True,
        }
    ]
