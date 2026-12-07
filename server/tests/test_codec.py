"""Codec fixtures copied from the firmware docs."""

import pytest

from watering_dashboard.domain.codec import (
    format_pump_command,
    parse_controller_identity,
    format_sensor_command,
    format_sensor_read,
    format_solenoid_mask,
    format_solenoid_reset,
    parse_device_topic,
    parse_pump_cycle,
    parse_pump_fault,
    parse_pump_now,
    parse_pump_payload,
    parse_pump_totals,
    parse_sensor_fault_list,
    parse_sensor_inventory,
    parse_sensor_payload,
    parse_slot_line,
    parse_solenoid_cycle,
    parse_solenoid_fault_list,
    parse_solenoid_inventory,
    parse_solenoid_payload,
    parse_solenoid_totals,
)


def test_parse_slot_empty_debouncing_enumerating() -> None:
    """The three idle slot words parse to those states."""
    assert parse_slot_line("Empty").state == "empty"
    assert parse_slot_line("Debouncing").state == "debouncing"
    assert parse_slot_line("Enumerating").state == "enumerating"


def test_parse_slot_online_sensor_solenoid_pump_identity_echo() -> None:
    """Online lines keep the module word and the address."""
    sensor = parse_slot_line("Online Sensor addr=0x10")
    solenoid = parse_slot_line("Online Solenoid addr=0x10")
    pump = parse_slot_line("Online Pump addr=0x11")
    echo = parse_slot_line("Online IdentityEcho addr=0x13")
    assert (sensor.state, sensor.kind, sensor.address) == ("online", "Sensor", 0x10)
    assert solenoid.kind == "Solenoid"
    assert pump.kind == "Pump"
    assert (echo.kind, echo.address) == ("IdentityEcho", 0x13)
    assert sensor.board is None and sensor.firmware is None


def test_parse_slot_online_and_unsupported_revisions() -> None:
    """A version suffix is kept. A partial or oversized suffix is unknown."""
    sensor = parse_slot_line("Online Sensor addr=0x10 board 2 firmware 1")
    unsupported = parse_slot_line("Unsupported type=0x02AA addr=0x12 board 1 firmware 2")
    assert (sensor.state, sensor.kind, sensor.address, sensor.board, sensor.firmware) == (
        "online",
        "Sensor",
        0x10,
        2,
        1,
    )
    assert (unsupported.state, unsupported.type_id, unsupported.board, unsupported.firmware) == (
        "unsupported",
        0x02AA,
        1,
        2,
    )
    assert parse_slot_line("Online Sensor addr=0x10 board 2").state == "unknown"
    assert parse_slot_line("Online Sensor addr=0x10 board 256 firmware 1").state == "unknown"
    assert parse_slot_line("Fault Nack").board is None
    assert parse_slot_line("Empty").firmware is None


def test_parse_controller_identity() -> None:
    """The controller line is two decimal revisions."""
    assert parse_controller_identity("board 1 firmware 8") == (1, 8)
    assert parse_controller_identity(" board 0 firmware 255 ") == (0, 255)
    assert parse_controller_identity("board 1") is None
    assert parse_controller_identity("board 256 firmware 1") is None


def test_parse_slot_online_unknown_kind() -> None:
    """An unfamiliar module word is still online and does not raise."""
    parsed = parse_slot_line("Online FutureWidget addr=0x11")
    assert parsed.state == "online"
    assert parsed.kind == "FutureWidget"
    assert parsed.address == 0x11


def test_parse_slot_unsupported_and_fault() -> None:
    """Unsupported and fault lines keep the type id or the reason."""
    unsupported = parse_slot_line("Unsupported type=0x02AA addr=0x12")
    fault = parse_slot_line("Fault Nack")
    bare = parse_slot_line("Fault")
    assert unsupported.state == "unsupported"
    assert unsupported.type_id == 0x02AA
    assert unsupported.address == 0x12
    assert (fault.state, fault.reason) == ("fault", "Nack")
    assert bare.reason == ""


def test_parse_slot_malformed() -> None:
    """Unrecognised slot text is unknown and does not raise."""
    for payload in ("Online", "ON", "", "Sometimes", "empty"):
        assert parse_slot_line(payload).state == "unknown"


def test_parse_sensor_negative_and_bounds() -> None:
    """Sensor text matches the firmware examples and rejects a bad integer."""
    connected = parse_sensor_payload("connected 2500")
    negative = parse_sensor_payload("connected -4")
    assert connected is not None and connected.value == 2500
    assert negative is not None and negative.value == -4
    assert parse_sensor_payload("disconnected") is not None
    assert parse_sensor_payload("unavailable") is not None
    assert parse_sensor_payload(" connected 2500\n") is not None
    assert parse_sensor_payload("connected 2147483648") is None
    assert parse_sensor_payload("connected -2147483649") is None
    assert parse_sensor_payload("connected 1.5") is None
    assert parse_sensor_payload("connected") is None
    opened = parse_sensor_payload("off")
    faulted = parse_sensor_payload("fault")
    assert opened is not None and opened.status == "off" and opened.value is None
    assert faulted is not None and faulted.status == "fault"
    assert parse_sensor_payload("ON") is None
    floor = parse_sensor_payload("connected -2147483648")
    ceiling = parse_sensor_payload("connected 2147483647")
    assert floor is not None and floor.value == -2147483648
    assert ceiling is not None and ceiling.value == 2147483647


def test_parse_sensor_on_is_the_same_sample_as_connected() -> None:
    """The wire word ``on`` is a connected reading. The old word still parses."""
    live = parse_sensor_payload("on 2500")
    negative = parse_sensor_payload("on -4")
    padded = parse_sensor_payload(" on 2500\n")
    assert live is not None and (live.status, live.value) == ("connected", 2500)
    assert negative is not None and negative.value == -4
    assert padded is not None and padded.value == 2500
    floor = parse_sensor_payload("on -2147483648")
    ceiling = parse_sensor_payload("on 2147483647")
    assert floor is not None and floor.value == -2147483648
    assert ceiling is not None and ceiling.value == 2147483647
    assert parse_sensor_payload("on") is None
    assert parse_sensor_payload("on 1.5") is None
    assert parse_sensor_payload("ON 2500") is None
    assert parse_sensor_payload("on 2147483648") is None
    assert parse_sensor_payload("on -2147483649") is None


def test_parse_solenoid_and_pump_payloads() -> None:
    """Channel words are lowercase. Fault is a solenoid state."""
    for word in ("on", "off", "disconnected", "fault", "unavailable"):
        assert parse_solenoid_payload(word) == word
    assert parse_solenoid_payload("ON") is None
    for word in ("on", "off", "fault", "unavailable"):
        assert parse_pump_payload(word) == word
    assert parse_pump_payload("ON") is None
    assert parse_pump_payload("disconnected") is None


def test_format_solenoid_mask() -> None:
    """The mask is the slot plus one on/off word per output."""
    assert format_solenoid_mask(1, [True, True, False, False]) == "1 on on off off"
    assert format_solenoid_reset(1, 2) == "1 2 reset"
    with pytest.raises(ValueError):
        format_solenoid_reset(1, 17)
    with pytest.raises(ValueError):
        format_solenoid_mask(0, [True])
    with pytest.raises(ValueError):
        format_solenoid_mask(5, [False])
    with pytest.raises(ValueError):
        format_solenoid_mask(1, [False] * 17)


def test_format_pump_and_sensor_read() -> None:
    """Pump and immediate-read payloads are two tokens."""
    assert format_pump_command(2, "on") == "2 on"
    assert format_pump_command(2, "reset") == "2 reset"
    assert format_sensor_read(1, 2) == "1 2"
    with pytest.raises(ValueError):
        format_sensor_read(1, 17)
    with pytest.raises(ValueError):
        format_pump_command(2, "ON")


def test_parse_device_topic_ignores_other_prefix_and_wildcards() -> None:
    """Status topics under the prefix parse. Commands and wildcards do not."""
    assert parse_device_topic("shed", "watering/slot/1") is None
    assert parse_device_topic("watering", "watering/slot/+") is None
    assert parse_device_topic("watering", "watering/#") is None
    assert parse_device_topic("watering", "#") is None
    assert parse_device_topic("watering", "watering/solenoids") is None
    assert parse_device_topic("watering", "watering/solenoid") is None
    assert parse_device_topic("watering", "watering/solenoid/connected") is None
    assert parse_device_topic("watering", "watering/pump") is None
    assert parse_device_topic("watering", "watering/sensor/read") is None
    slot = parse_device_topic("watering", "watering/slot/1")
    sensor = parse_device_topic("watering", "watering/slot/1/sensor/2")
    solenoid = parse_device_topic("watering", "watering/slot/4/solenoid/16")
    pump = parse_device_topic("watering", "watering/slot/2/pump")
    assert slot is not None and slot.kind == "slot" and slot.slot == 1
    assert sensor is not None and (sensor.kind, sensor.channel) == ("sensor", 2)
    assert solenoid is not None and solenoid.channel == 16
    assert pump is not None and pump.kind == "pump" and pump.channel is None
    assert parse_device_topic("watering", "watering/slot/0") is None
    assert parse_device_topic("watering", "watering/slot/5/pump") is None
    assert parse_device_topic("watering", "watering/slot/1/sensor/17") is None
    inventory = parse_device_topic("watering", "watering/slot/1/solenoids")
    assert inventory is not None and inventory.kind == "inventory" and inventory.channel is None
    sensors = parse_device_topic("watering", "watering/slot/2/sensors")
    assert sensors is not None and sensors.kind == "sensor_inventory" and sensors.channel is None
    assert parse_device_topic("watering", "watering/slot/1/solenoids/1") is None
    assert parse_device_topic("watering", "watering/solenoids/connected") is None
    assert parse_device_topic("watering", "watering/sensor") is None
    assert parse_device_topic("watering", "watering/sensor/connected") is None
    pump_fault = parse_device_topic("watering", "watering/slot/1/pump/fault")
    sensor_fault = parse_device_topic("watering", "watering/slot/2/sensors/fault")
    assert pump_fault is not None and pump_fault.kind == "pump_fault" and pump_fault.channel is None
    assert sensor_fault is not None and sensor_fault.kind == "sensor_fault" and sensor_fault.slot == 2
    pump_now = parse_device_topic("watering", "watering/slot/1/pump/now")
    pump_cycle = parse_device_topic("watering", "watering/slot/1/pump/cycle")
    pump_totals = parse_device_topic("watering", "watering/slot/1/pump/totals")
    assert pump_now is not None and pump_now.kind == "pump_now" and pump_now.channel is None
    assert pump_cycle is not None and pump_cycle.kind == "pump_cycle"
    assert pump_totals is not None and pump_totals.kind == "pump_totals" and pump_totals.slot == 1
    solenoid_fault = parse_device_topic("watering", "watering/slot/1/solenoids/fault")
    solenoid_cycle = parse_device_topic("watering", "watering/slot/1/solenoid/2/cycle")
    solenoid_totals = parse_device_topic("watering", "watering/slot/4/solenoid/16/totals")
    assert solenoid_fault is not None and solenoid_fault.kind == "solenoid_fault"
    assert solenoid_fault.channel is None and solenoid_fault.slot == 1
    assert solenoid_cycle is not None and (solenoid_cycle.kind, solenoid_cycle.channel) == ("solenoid_cycle", 2)
    assert solenoid_totals is not None and (solenoid_totals.kind, solenoid_totals.slot) == ("solenoid_totals", 4)
    assert parse_device_topic("watering", "watering/slot/1/solenoid/0/cycle") is None
    assert parse_device_topic("watering", "watering/slot/1/sensors/fault/1") is None
    controller = parse_device_topic("watering", "watering/controller")
    assert controller is not None and controller.kind == "controller" and controller.slot == 0


def test_parse_pump_fault_reason_and_index() -> None:
    """A pump fault is one reason. A trailing 0 is the old index."""
    assert parse_pump_fault("1 slow-start") == "slow-start"
    assert parse_pump_fault("1 overcurrent") == "overcurrent"
    assert parse_pump_fault("1 undercurrent") == "undercurrent"
    assert parse_pump_fault("1 stuck-on") == "stuck-on"
    assert parse_pump_fault("1 none") == "none"
    assert parse_pump_fault("1 9") == "9"
    assert parse_pump_fault("1 09") == "9"
    assert parse_pump_fault("  1   slow-start\n") == "slow-start"
    assert parse_pump_fault("slow-start 0") == "slow-start"
    assert parse_pump_fault("overcurrent 0") == "overcurrent"
    assert parse_pump_fault("undercurrent 0") == "undercurrent"
    assert parse_pump_fault("stuck-on 0") == "stuck-on"
    assert parse_pump_fault("none 0") == "none"
    assert parse_pump_fault("9 0") == "9"
    assert parse_pump_fault("1 0") == "1"
    assert parse_pump_fault("slow-start 5") == "slow-start"
    assert parse_pump_fault("  slow-start   0\n") == "slow-start"
    assert parse_pump_fault("09 0") == "9"
    assert parse_pump_fault("1 256") == "1"
    assert parse_pump_fault("slow-start") is None
    assert parse_pump_fault("slow-start 0 extra") is None
    assert parse_pump_fault("1 slow-start extra") is None
    assert parse_pump_fault("2 slow-start") is None
    assert parse_pump_fault("0 none") is None
    assert parse_pump_fault("ON 0") is None
    assert parse_pump_fault("-1 0") is None
    assert parse_pump_fault("256 0") is None
    assert parse_pump_fault("unavailable") is None
    assert parse_pump_fault("") is None


def test_parse_pump_now_cycle_and_totals() -> None:
    """The three pump sample lines keep their fields and reject a bad token."""
    now = parse_pump_now("held 0 1 0 12000 4000 0")
    assert now is not None
    assert (now.phase, now.power_good, now.enabled, now.cycled) == ("held", False, True, False)
    assert (now.millivolts, now.milliamps, now.run_seconds) == (12000, 4000, 0)
    assert parse_pump_now("  running 1 1 1 1 2 3\n") is not None
    assert parse_pump_now("held 0 1 0 12000 4000") is None
    assert parse_pump_now("phase 0 1 0 1 1 1") is None
    assert parse_pump_now("held 2 1 0 1 1 1") is None
    assert parse_pump_now("held 0 1 0 65536 1 1") is None
    assert parse_pump_now("held 0 1 0 1 1 1 extra") is None
    cycle = parse_pump_cycle("12000 0 4000 0 0 0 0 0")
    assert cycle is not None
    assert (cycle.peak_millivolts, cycle.peak_milliamps, cycle.run_seconds) == (12000, 4000, 0)
    assert parse_pump_cycle("1 2 3 4 5 6 7") is None
    totals = parse_pump_totals("0 0 12000 4000 0 0")
    assert totals is not None
    assert (totals.cycles, totals.seconds, totals.failed_starts, totals.last_run_seconds) == (0, 0, 0, 0)
    assert parse_pump_totals("4294967295 1 2 3 4 5") is not None
    assert parse_pump_totals("4294967296 0 0 0 0 0") is None
    assert parse_pump_totals("1 2 3 4 5") is None


def test_parse_sensor_fault_list() -> None:
    """A sensor fault list is a count and one reason per input."""
    listed = parse_sensor_fault_list("3 none overcurrent none")
    assert listed is not None and listed.clear is False
    assert listed.reasons == ("none", "overcurrent", "none")
    decimal = parse_sensor_fault_list("1 9")
    assert decimal is not None and decimal.reasons == ("9",)
    empty = parse_sensor_fault_list("0")
    assert empty is not None and empty.clear is False and empty.reasons == ()
    gone = parse_sensor_fault_list(" unavailable\n")
    assert gone is not None and gone.clear is True and gone.reasons == ()
    assert parse_sensor_fault_list("3 none") is None
    assert parse_sensor_fault_list("3 none overcurrent none extra") is None
    assert parse_sensor_fault_list("17 " + " ".join(["none"] * 17)) is None
    assert parse_sensor_fault_list("3 NONE none none") is None
    assert parse_sensor_fault_list("2 slow-start none") is None
    assert parse_sensor_fault_list("") is None


def test_parse_solenoid_fault_cycle_and_totals() -> None:
    """A fault list, a cycle, and totals keep their fields and reject a bad token."""
    listed = parse_solenoid_fault_list("4 none dropout none short")
    assert listed is not None and listed.clear is False
    assert listed.reasons == ("none", "dropout", "none", "short")
    decimal = parse_solenoid_fault_list("1 09")
    assert decimal is not None and decimal.reasons == ("9",)
    empty = parse_solenoid_fault_list("0")
    assert empty is not None and empty.clear is False and empty.reasons == ()
    assert parse_solenoid_fault_list("1 undercurrent") is not None
    named = parse_solenoid_fault_list("4 none no-power power-lost 9")
    assert named is not None
    assert named.reasons == ("none", "no-power", "power-lost", "9")
    assert parse_solenoid_fault_list("1 none extra") is None
    assert parse_solenoid_fault_list("17 " + " ".join(["none"] * 17)) is None
    assert parse_solenoid_fault_list("unavailable") is None
    assert parse_solenoid_fault_list("1 slow-start") is None
    cycle = parse_solenoid_cycle("live 120 4 1 80 160 40 12")
    assert cycle is not None
    assert cycle.phase == "live"
    assert (cycle.average_hold_milliamps, cycle.average_ripple_milliamps, cycle.falls) == (120, 4, 1)
    assert (cycle.minimum_milliamps, cycle.maximum_milliamps) == (80, 160)
    assert (cycle.average_drop_milliamps, cycle.seconds) == (40, 12)
    assert parse_solenoid_cycle("closed 1 1 1 1 1 1 1") is not None
    assert parse_solenoid_cycle("none 1 1 1 1 1 1 1") is not None
    assert parse_solenoid_cycle("held 1 1 1 1 1 1 1") is None
    assert parse_solenoid_cycle("live 1 1 1 1 1 1") is None
    assert parse_solenoid_cycle("live 1 1 1 1 1 1 65536") is None
    totals = parse_solenoid_totals("3 120 2 40 110")
    assert totals is not None
    assert (totals.holds, totals.seconds, totals.falls) == (3, 120, 2)
    assert (totals.average_drop_milliamps, totals.average_hold_milliamps) == (40, 110)
    assert parse_solenoid_totals("4294967295 1 1 1 1") is not None
    assert parse_solenoid_totals("4294967296 0 0 0 0") is None
    assert parse_solenoid_totals("1 2 3 4") is None


def test_parse_solenoid_inventory() -> None:
    """The first number is the count. Later numbers are wired outputs."""
    parsed = parse_solenoid_inventory("4 1 2 4")
    assert parsed is not None
    assert parsed.count == 4
    assert parsed.connected == frozenset({1, 2, 4})
    count_only = parse_solenoid_inventory("  4 ")
    assert count_only is not None and count_only.connected == frozenset()
    zero = parse_solenoid_inventory("0")
    assert zero is not None and zero.count == 0
    assert parse_solenoid_inventory("4 1 2 5") is None
    assert parse_solenoid_inventory("4 1 1") is None
    assert parse_solenoid_inventory("4 0") is None
    assert parse_solenoid_inventory("17") is None
    assert parse_solenoid_inventory("4 x") is None
    assert parse_solenoid_inventory("") is None
    assert parse_solenoid_inventory("unavailable") is None


def test_parse_sensor_inventory_and_format_command() -> None:
    """A sensor list is a count plus inputs already on. A command names one input."""
    count_only = parse_sensor_inventory("3")
    assert count_only is not None
    assert count_only.count == 3
    assert count_only.connected == frozenset()
    listed = parse_sensor_inventory("3 1")
    assert listed is not None and listed.connected == frozenset({1})
    empty = parse_sensor_inventory("0")
    assert empty is not None and empty.count == 0
    assert parse_sensor_inventory("3 1 1") is None
    assert parse_sensor_inventory("3 4") is None
    assert format_sensor_command(1, 2, "on") == "1 2 on"
    assert format_sensor_command(1, 2, "off") == "1 2 off"
    assert format_sensor_command(1, 2, "reset") == "1 2 reset"
    with pytest.raises(ValueError):
        format_sensor_command(1, 2, "ON")
