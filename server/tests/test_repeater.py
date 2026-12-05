"""Solenoid count, masks, and pump heartbeats."""

from datetime import datetime, timedelta, timezone

import pytest
from watering_dashboard.domain.desired import (
    ChannelId,
    DesiredState,
    ManualHold,
    resolve_desired,
)
from watering_dashboard.domain.repeater import (
    Discovery,
    Outbound,
    cutoff_unprotected,
    inventory_queries_due,
    keeping_repeated_off,
    periodic_due,
    pump_heartbeats_due,
    reset_sequence,
    solenoid_command,
    solenoid_masks_due,
)

_T0 = datetime(2026, 9, 26, 12, 0, tzinfo=timezone.utc)
_PREFIXES = ("watering",)


def _at(seconds: int) -> datetime:
    """Return the fixture instant plus a number of seconds.

    Args:
        seconds: Offset from the fixture instant.

    Returns:
        An aware UTC datetime.
    """
    return _T0 + timedelta(seconds=seconds)


def _discovery() -> Discovery:
    """Return discovery for the stock prefix.

    Returns:
        An empty discovery.
    """
    return Discovery(_PREFIXES)


def _online(discovery: Discovery, slot: int, kind: str = "Solenoid") -> None:
    """Mark a slot online.

    Args:
        discovery: Poll memory.
        slot: Motherboard slot.
        kind: Module word.
    """
    address = 0x10 + (slot - 1)
    discovery.observe(
        f"watering/slot/{slot}",
        f"Online {kind} addr=0x{address:02x}",
        _T0,
    )


def _solenoid(
    discovery: Discovery,
    slot: int,
    channel: int,
    payload: str,
    at: datetime,
) -> None:
    """Publish one solenoid channel.

    Args:
        discovery: Poll memory.
        slot: Motherboard slot.
        channel: Output index.
        payload: Canonical word.
        at: Receive time.
    """
    discovery.observe(
        f"watering/slot/{slot}/solenoid/{channel}",
        payload,
        at,
    )


def _confirm(discovery: Discovery, slot: int, count: int, start: int) -> int:
    """Run two full walks so ``count`` becomes legal.

    Args:
        discovery: Poll memory. The slot is already Online Solenoid.
        slot: Motherboard slot.
        count: Output count to confirm.
        start: First offset. Each publish advances one second.

    Returns:
        The offset of the publish that confirmed the count.
    """
    cursor = start

    def step(channel: int) -> None:
        nonlocal cursor
        cursor += 1
        _solenoid(discovery, slot, channel, "off", _at(cursor))

    for channel in range(1, count + 1):
        step(channel)
    step(1)
    for channel in range(2, count + 1):
        step(channel)
    step(1)
    return cursor


def test_single_output_confirms_on_second_walk() -> None:
    """``{1}`` confirms when the publish that ends the second walk arrives."""
    discovery = _discovery()
    _online(discovery, 1)
    _solenoid(discovery, 1, 1, "off", _at(1))
    assert discovery.solenoid_count("watering", 1) is None
    assert solenoid_masks_due(discovery, {}, set(), _at(80)) == []
    _solenoid(discovery, 1, 1, "off", _at(70))
    assert discovery.solenoid_count("watering", 1) is None
    _solenoid(discovery, 1, 1, "on", _at(130))
    assert discovery.solenoid_count("watering", 1) == 1


def test_solenoid_fault_confirms_and_reports_do_not() -> None:
    """A fault word is present in the walk. Cycle, totals, and the list are not."""
    discovery = _discovery()
    _online(discovery, 1)
    _solenoid(discovery, 1, 1, "fault", _at(1))
    _solenoid(discovery, 1, 1, "fault", _at(70))
    _solenoid(discovery, 1, 1, "fault", _at(130))
    assert discovery.solenoid_count("watering", 1) == 1
    discovery.observe("watering/slot/1/solenoid/1/cycle", "live 1 1 1 1 1 1 1", _at(140))
    discovery.observe("watering/slot/1/solenoids/fault", "1 dropout", _at(141))
    discovery.observe("watering/slot/1/solenoid/1/totals", "1 1 1 1 1", _at(142))
    assert discovery.solenoid_count("watering", 1) == 1
    assert discovery.solenoid_payload("watering", 1, 1) == "fault"


def test_wall_clock_gap_without_new_publishes_does_not_confirm() -> None:
    """Silence does not end a walk, and a gap confirms nothing."""
    discovery = _discovery()
    _online(discovery, 1)
    _solenoid(discovery, 1, 1, "off", _at(1))
    _solenoid(discovery, 1, 2, "off", _at(2))
    _solenoid(discovery, 1, 3, "off", _at(3))
    assert discovery.solenoid_count("watering", 1) is None
    assert solenoid_masks_due(discovery, {}, set(), _at(53)) == []

    gapped = _discovery()
    _online(gapped, 1)
    for start in (0, 10):
        _solenoid(gapped, 1, 1, "off", _at(start + 1))
        _solenoid(gapped, 1, 3, "off", _at(start + 2))
        _solenoid(gapped, 1, 1, "off", _at(start + 3))
    assert gapped.solenoid_count("watering", 1) is None


def test_count_confirms_at_end_of_later_cycle() -> None:
    """The first completed walk does not confirm. The next one does."""
    discovery = _discovery()
    _online(discovery, 1)
    for channel, instant in ((1, 1), (2, 2), (3, 3)):
        _solenoid(discovery, 1, channel, "off", _at(instant))
    assert discovery.solenoid_count("watering", 1) is None
    _solenoid(discovery, 1, 1, "off", _at(4))
    assert discovery.solenoid_count("watering", 1) is None
    _solenoid(discovery, 1, 2, "off", _at(5))
    _solenoid(discovery, 1, 3, "on", _at(6))
    assert discovery.solenoid_count("watering", 1) is None
    _solenoid(discovery, 1, 1, "off", _at(7))
    assert discovery.solenoid_count("watering", 1) == 3


def test_channels_1_to_3_stable_past_5s_channel_4_unseen_publishes_nothing() -> None:
    """Five seconds of channels 1..3, with 4 never seen, is not a count."""
    discovery = _discovery()
    _online(discovery, 1)
    for channel in (1, 2, 3):
        _solenoid(discovery, 1, channel, "on", _at(channel))
    assert solenoid_masks_due(discovery, {}, set(), _at(9)) == []
    assert discovery.solenoid_count("watering", 1) is None


def test_higher_channel_omits_slot_until_new_set_confirmed() -> None:
    """Length 3 is not published once channel 4 is present. A sibling is."""
    discovery = _discovery()
    _online(discovery, 1)
    _online(discovery, 2)
    _confirm(discovery, 1, 3, 0)
    _confirm(discovery, 2, 1, 20)
    assert discovery.solenoid_count("watering", 1) == 3
    _solenoid(discovery, 1, 4, "on", _at(40))
    assert discovery.solenoid_count("watering", 1) is None
    masks = solenoid_masks_due(discovery, {}, set(), _at(41))
    assert [item.topic for item in masks] == ["watering/solenoids"]
    assert masks[0].payload.startswith("2 ")
    assert len(masks[0].payload.split()) == 2
    unprotected = cutoff_unprotected(discovery, masks)
    assert {"prefix": "watering", "slot": 1} in unprotected
    assert {"prefix": "watering", "slot": 2} not in unprotected
    _confirm(discovery, 1, 4, 50)
    assert discovery.solenoid_count("watering", 1) == 4
    restored = solenoid_masks_due(discovery, {}, set(), _at(80))
    assert any(item.payload.startswith("1 ") and len(item.payload.split()) == 5 for item in restored)


def test_unformable_confirmed_length_omits_slot_and_sibling_still_publishes() -> None:
    """A hole inside a confirmed length omits that slot only."""
    discovery = _discovery()
    _online(discovery, 1)
    _online(discovery, 2)
    _confirm(discovery, 1, 4, 0)
    _confirm(discovery, 2, 1, 30)
    _solenoid(discovery, 1, 2, "unavailable", _at(50))
    masks = solenoid_masks_due(discovery, {}, set(), _at(51))
    assert all(not item.payload.startswith("1 ") for item in masks)
    assert any(item.payload.startswith("2 ") for item in masks)
    assert {"prefix": "watering", "slot": 1} in cutoff_unprotected(discovery, masks)


def test_wrong_length_mask_not_published() -> None:
    """A gap publishes nothing, and a short flag list raises."""
    discovery = _discovery()
    _online(discovery, 1)
    _confirm(discovery, 1, 3, 0)
    _solenoid(discovery, 1, 2, "unavailable", _at(30))
    assert solenoid_masks_due(discovery, {}, set(), _at(31)) == []
    with pytest.raises(ValueError):
        solenoid_command("watering", 1, [False, False, False], 4)


def test_kind_conflict_forces_off_word_inside_full_mask() -> None:
    """A conflicting channel stays in the mask as off."""
    discovery = _discovery()
    _online(discovery, 1)
    _confirm(discovery, 1, 2, 0)
    masks = solenoid_masks_due(
        discovery,
        {("watering", 1, 1): True, ("watering", 1, 2): True},
        {("watering", 1, 1)},
        _at(20),
    )
    assert masks[0].payload == "1 off on"
    assert masks[0].qos == 1
    assert masks[0].retain is False


def test_omitted_slot_does_not_emit_a_corrective_shorter_mask() -> None:
    """After a legal mask, a later hole does not shorten it."""
    discovery = _discovery()
    _online(discovery, 1)
    _confirm(discovery, 1, 4, 0)
    legal = solenoid_masks_due(discovery, {}, set(), _at(20))
    assert legal[0].payload == "1 off off off off"
    _solenoid(discovery, 1, 2, "unavailable", _at(21))
    assert solenoid_masks_due(discovery, {}, set(), _at(22)) == []


def test_heartbeat_publishes_all_off_masks_and_pump_off() -> None:
    """Quiet desired-off still publishes at t0 and again 60 seconds later."""
    discovery = _discovery()
    _online(discovery, 1, "Solenoid")
    _online(discovery, 2, "Pump")
    _confirm(discovery, 1, 2, 0)
    last = None
    assert periodic_due(last, _T0)
    first_masks = solenoid_masks_due(discovery, {}, set(), _T0)
    first_pumps = pump_heartbeats_due(discovery, {}, set())
    assert first_masks[0].payload == "1 off off"
    assert first_pumps[0].payload == "2 off"
    assert first_masks[0].qos == 1 and first_masks[0].retain is False
    last = _T0
    assert periodic_due(last, _at(60))
    again = solenoid_masks_due(discovery, {}, set(), _at(60))
    assert again[0].payload == "1 off off"
    assert pump_heartbeats_due(discovery, {}, set())[0].payload == "2 off"


def test_desired_change_publishes_immediately_without_advancing_60s() -> None:
    """An immediate mask does not push the next periodic pass out."""
    discovery = _discovery()
    _online(discovery, 1)
    _confirm(discovery, 1, 2, 0)
    last = _T0
    immediate = solenoid_masks_due(
        discovery,
        {("watering", 1, 1): True},
        set(),
        _at(10),
    )
    assert immediate[0].payload == "1 on off"
    assert not periodic_due(last, _at(59))
    assert periodic_due(last, _at(60))


def test_periodic_due_uses_the_interval_it_is_given() -> None:
    """A 15 second clock is due at 15 seconds, and the default stays 60."""
    last = _T0
    assert not periodic_due(last, _at(14), timedelta(seconds=15))
    assert periodic_due(last, _at(15), timedelta(seconds=15))
    assert not periodic_due(last, _at(59))


def test_keeping_repeated_off_drops_only_quiet_periodic_commands() -> None:
    """Send once skips an off pump and an all-off mask. A change is not this list."""
    pump_off = Outbound(topic="watering/pump", payload="2 off")
    pump_on = Outbound(topic="watering/pump", payload="2 on")
    mask_off = Outbound(topic="watering/solenoids", payload="1 off off")
    mask_mixed = Outbound(topic="watering/solenoids", payload="1 on off")
    reset = Outbound(topic="watering/pump", payload="2 reset")
    items = [pump_off, pump_on, mask_off, mask_mixed, reset]
    assert keeping_repeated_off(items, True) == items
    assert keeping_repeated_off(items, False) == [pump_on, mask_mixed, reset]


def test_reset_publishes_off_then_reset_once_and_heartbeat_does_not_repeat_reset() -> None:
    """Reset is off, then one reset. Later heartbeats stay off."""
    discovery = _discovery()
    _online(discovery, 1, "Pump")
    discovery.observe("watering/slot/1/pump", "fault", _T0)
    sequence = reset_sequence("watering", 1)
    assert [item.payload for item in sequence] == ["1 off", "1 reset"]
    desired = DesiredState()
    desired.apply_reset("watering", 1, _at(1))
    beats = pump_heartbeats_due(discovery, desired.pump_bits(), desired.suppress_auto_on())
    assert [item.payload for item in beats] == ["1 off"]
    assert all("reset" not in item.payload for item in beats)


def test_fault_blocks_on_and_heartbeat_sends_off() -> None:
    """A faulted pump resolves off and the heartbeat sends off."""
    pump = ChannelId("watering", 1, "pump")
    resolved = resolve_desired(
        [pump],
        [],
        {pump: ManualHold(on=True)},
        {pump: "fault"},
        set(),
        _T0,
    )
    assert resolved[pump] is False
    discovery = _discovery()
    _online(discovery, 1, "Pump")
    discovery.observe("watering/slot/1/pump", "fault", _T0)
    beats = pump_heartbeats_due(discovery, {("watering", 1): True}, set())
    assert beats[0].payload == "1 off"


def test_manual_hold_with_no_schedule_sticks() -> None:
    """With no schedule, a hold is the desired bit."""
    zone = ChannelId("watering", 1, "solenoid", 1)
    on_hold = resolve_desired([zone], [], {zone: ManualHold(on=True)}, {}, set(), _T0)
    off_hold = resolve_desired([zone], [], {zone: ManualHold(on=False)}, {}, set(), _T0)
    assert on_hold[zone] is True
    assert off_hold[zone] is False


def test_post_reset_suppresses_auto_on_until_user_on() -> None:
    """The latch keeps the heartbeat off until the operator commands On."""
    discovery = _discovery()
    _online(discovery, 1, "Pump")
    discovery.observe("watering/slot/1/pump", "off", _at(2))
    desired = DesiredState()
    desired.apply_reset("watering", 1, _at(1))
    held_off = pump_heartbeats_due(discovery, {("watering", 1): True}, desired.suppress_auto_on())
    assert held_off[0].payload == "1 off"
    desired.set_pump_hold("watering", 1, True, _at(3))
    turned_on = pump_heartbeats_due(discovery, desired.pump_bits(), desired.suppress_auto_on())
    assert turned_on[0].payload == "1 on"


def test_manual_zone_on_does_not_publish_pump() -> None:
    """A zone hold builds a solenoid mask and no pump topic."""
    discovery = _discovery()
    _online(discovery, 1, "Solenoid")
    _online(discovery, 2, "Pump")
    _confirm(discovery, 1, 1, 0)
    desired = DesiredState()
    desired.set_solenoid_hold("watering", 1, 1, True, _at(10))
    masks = solenoid_masks_due(discovery, desired.solenoid_bits(), set(), _at(10))
    assert [item.topic for item in masks] == ["watering/solenoids"]
    assert masks[0].payload == "1 on"
    assert all(not item.topic.endswith("/pump") for item in masks)


def test_restart_resume_desired_does_not_emit_all_off() -> None:
    """A stored manual on is published. The pass is not an all-off blast."""
    discovery = _discovery()
    _online(discovery, 1)
    _confirm(discovery, 1, 2, 0)
    desired = DesiredState()
    desired.set_solenoid_hold("watering", 1, 1, True, _T0)
    masks = solenoid_masks_due(discovery, desired.solenoid_bits(), set(), _T0)
    assert masks[0].payload == "1 on off"
    assert "on" in masks[0].payload.split()


def test_inventory_confirms_without_a_second_walk_and_forces_unwired_off() -> None:
    """``4 1 2 4`` is count 4, and output 3 stays off in the mask."""
    discovery = _discovery()
    _online(discovery, 1)
    discovery.observe("watering/slot/1/solenoids", "4 1 2 4", _at(1))
    assert discovery.solenoid_count("watering", 1) == 4
    desired = {
        ("watering", 1, 1): True,
        ("watering", 1, 3): True,
        ("watering", 1, 4): True,
    }
    masks = solenoid_masks_due(discovery, desired, set(), _at(1))
    assert masks[0].payload == "1 on off off on"
    assert {"prefix": "watering", "slot": 1} not in cutoff_unprotected(discovery, masks)


def test_inventory_without_connected_indexes_publishes_all_off() -> None:
    """A count with no wired outputs arms the cutoff and turns nothing on."""
    discovery = _discovery()
    _online(discovery, 1)
    discovery.observe("watering/slot/1/solenoids", "4", _at(1))
    masks = solenoid_masks_due(discovery, {("watering", 1, 1): True}, set(), _at(1))
    assert masks[0].payload == "1 off off off off"


def test_higher_channel_after_inventory_omits_that_slot() -> None:
    """A channel above the inventory count is not published. A sibling is."""
    discovery = _discovery()
    _online(discovery, 1)
    _online(discovery, 2)
    discovery.observe("watering/slot/1/solenoids", "4 1 2 4", _at(1))
    _confirm(discovery, 2, 1, 0)
    _solenoid(discovery, 1, 5, "off", _at(2))
    masks = solenoid_masks_due(discovery, {}, set(), _at(3))
    assert [item.payload for item in masks] == ["2 off"]
    assert {"prefix": "watering", "slot": 1} in cutoff_unprotected(discovery, masks)


def test_inventory_before_the_slot_is_online_does_not_confirm() -> None:
    """A reply that arrives first is ignored. Leaving online clears it."""
    discovery = _discovery()
    discovery.observe("watering/slot/1/solenoids", "4 1 2 4", _at(1))
    _online(discovery, 1)
    assert discovery.solenoid_count("watering", 1) is None
    discovery.observe("watering/slot/1/solenoids", "4 1 2 5", _at(2))
    assert discovery.solenoid_count("watering", 1) is None
    discovery.observe("watering/slot/1/solenoids", "4 1 2 4", _at(3))
    assert discovery.solenoid_count("watering", 1) == 4
    discovery.observe("watering/slot/1/solenoids", "unavailable", _at(4))
    assert discovery.inventory_known("watering", 1) is False
    assert discovery.solenoid_count("watering", 1) is None


def test_leaving_online_clears_inventory() -> None:
    """The next time the slot is online, the old count is not reused."""
    discovery = _discovery()
    _online(discovery, 1)
    discovery.observe("watering/slot/1/solenoids", "4 1 2 4", _at(1))
    discovery.observe("watering/slot/1", "Empty", _at(2))
    _online(discovery, 1)
    assert discovery.inventory_known("watering", 1) is False
    assert discovery.solenoid_count("watering", 1) is None


def test_inventory_query_repeats_until_a_reply() -> None:
    """An online solenoid is asked at once, then every 180 seconds."""
    discovery = _discovery()
    _online(discovery, 1)
    _online(discovery, 2)
    discovery.observe("watering/slot/1/solenoids", "2 1 2", _at(1))
    asked: dict[tuple[str, int], datetime] = {}
    first = inventory_queries_due(discovery, asked, _at(0))
    assert [(item.topic, item.payload, item.retain) for item in first] == [
        ("watering/solenoids/connected", "2", False)
    ]
    assert inventory_queries_due(discovery, asked, _at(179)) == []
    again = inventory_queries_due(discovery, asked, _at(180))
    assert [item.payload for item in again] == ["2"]
    discovery.observe("watering/slot/2/solenoids", "0", _at(181))
    assert discovery.inventory_known("watering", 2) is True
    assert discovery.solenoid_count("watering", 2) is None
    masks = solenoid_masks_due(discovery, {}, set(), _at(181))
    assert [item.payload for item in masks] == ["1 off off"]
    assert inventory_queries_due(discovery, asked, _at(400)) == []
    discovery.observe("watering/slot/2", "Empty", _at(401))
    _online(discovery, 2)
    returned = inventory_queries_due(discovery, asked, _at(402))
    assert [item.payload for item in returned] == ["2"]


def test_resolve_desired_ignores_a_non_schedule() -> None:
    """An object that is not a schedule does not turn a channel on."""
    zone = ChannelId("watering", 1, "solenoid", 1)
    resolved = resolve_desired([zone], [object()], {}, {}, set(), _T0)
    assert resolved[zone] is False
