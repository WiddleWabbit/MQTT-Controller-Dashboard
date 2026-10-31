"""Binding rows are checked as one set."""

from datetime import datetime, timezone

import pytest

from watering_dashboard.domain.bindings import (
    Binding,
    BindingError,
    release_orphan_channels,
    validate_bindings,
)
from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.repeater import Discovery
from watering_dashboard.domain.yard import SceneObject, layout_from_document

_T0 = datetime(2026, 9, 27, 12, 0, tzinfo=timezone.utc)


def _object(object_id: str, kind: str) -> SceneObject:
    """One minimal scene object.

    Args:
        object_id: Object id.
        kind: Object type.

    Returns:
        A legal object. Tanks carry a capacity so the document is complete.
    """
    raw: dict = {
        "id": object_id,
        "type": kind,
        "name": object_id,
        "position": {"x": 0, "y": 0, "z": 0},
        "size": {"x": 1, "y": 1, "z": 1},
        "facing": 0,
        "colour": "slate",
    }
    if kind == "tank":
        raw["capacity_litres"] = 1000
        raw["raw_empty"] = 0
        raw["raw_full"] = 1000
    if kind == "building":
        raw["roof"] = {"kind": "shed", "rise": 2}
    return layout_from_document({"revision": 1, "objects": [raw]}).objects[0]


def _bind(object_id: str, kind: str, slot: int | None = 1, channel: int | None = 1) -> Binding:
    """One binding on the watering prefix.

    Args:
        object_id: Yard object.
        kind: Binding kind.
        slot: Motherboard slot.
        channel: Channel index.

    Returns:
        The row.
    """
    return Binding(object_id, "watering", slot, channel, kind)


def test_tank_binding_requires_sensor_channel() -> None:
    """A tank row is one sensor channel. A solenoid row is rejected."""
    tank = _object("t1", "tank")
    with pytest.raises(BindingError):
        validate_bindings([tank], [_bind("t1", "solenoid")], Discovery(()), {"watering"})
    validate_bindings([tank], [_bind("t1", "sensor")], Discovery(()), {"watering"})
    validate_bindings([tank], [], Discovery(()), {"watering"})


def test_zone_binding_requires_solenoid() -> None:
    """A zone row is one solenoid channel."""
    zone = _object("z1", "zone")
    with pytest.raises(BindingError):
        validate_bindings([zone], [_bind("z1", "sensor")], Discovery(()), {"watering"})
    validate_bindings([zone], [_bind("z1", "solenoid")], Discovery(()), {"watering"})


def test_pump_binding_requires_pump() -> None:
    """A pump row is the pump slot, and its channel index is 1."""
    pump = _object("p1", "pump")
    with pytest.raises(BindingError):
        validate_bindings([pump], [_bind("p1", "solenoid")], Discovery(()), {"watering"})
    with pytest.raises(BindingError):
        validate_bindings([pump], [_bind("p1", "pump", channel=2)], Discovery(()), {"watering"})
    validate_bindings([pump], [_bind("p1", "pump")], Discovery(()), {"watering"})


def test_controller_binding_is_prefix_only() -> None:
    """A controller block names a registered prefix and no channel."""
    board = _object("c1", "controller")
    with pytest.raises(BindingError):
        validate_bindings([board], [_bind("c1", "controller")], Discovery(()), {"watering"})
    with pytest.raises(BindingError):
        validate_bindings(
            [board],
            [Binding("c1", "missing", None, None, "controller")],
            Discovery(()),
            {"watering"},
        )
    validate_bindings(
        [board],
        [Binding("c1", "watering", None, None, "controller")],
        Discovery(()),
        {"watering"},
    )


def test_decor_and_plant_reject_bindings() -> None:
    """Decor and plant objects have no channel."""
    decor = _object("d1", "decor")
    plant = _object("plant1", "plant")
    with pytest.raises(BindingError):
        validate_bindings([decor], [_bind("d1", "solenoid")], Discovery(()), {"watering"})
    with pytest.raises(BindingError):
        validate_bindings([plant], [_bind("plant1", "sensor")], Discovery(()), {"watering"})


def test_building_rejects_a_binding() -> None:
    """A building is scenery and has no channel."""
    house = _object("house", "building")
    with pytest.raises(BindingError):
        validate_bindings([house], [_bind("house", "sensor")], Discovery(()), {"watering"})


def test_duplicate_channel_binding_rejected() -> None:
    """Two objects cannot share one channel."""
    zones = [_object("z1", "zone"), _object("z2", "zone")]
    rows = [_bind("z1", "solenoid"), _bind("z2", "solenoid")]
    with pytest.raises(BindingError) as caught:
        validate_bindings(zones, rows, Discovery(()), {"watering"})
    assert caught.value.code == "duplicate_channel"


def test_duplicate_controller_prefix_rejected() -> None:
    """Two controller blocks cannot share one prefix."""
    boards = [_object("c1", "controller"), _object("c2", "controller")]
    rows = [
        Binding("c1", "watering", None, None, "controller"),
        Binding("c2", "watering", None, None, "controller"),
    ]
    with pytest.raises(BindingError) as caught:
        validate_bindings(boards, rows, Discovery(()), {"watering"})
    assert caught.value.code == "duplicate_prefix"


def test_unknown_slot_binding_allowed() -> None:
    """A slot discovery has never seen can still be bound."""
    zone = _object("z1", "zone")
    validate_bindings([zone], [_bind("z1", "solenoid", slot=3)], Discovery(("watering",)), {"watering"})


def test_contradictory_kind_rejected() -> None:
    """An online module of another kind rejects the row."""
    zone = _object("z1", "zone")
    discovery = Discovery(("watering",))
    discovery.observe("watering/slot/1", "Online Pump addr=0x10", _T0)
    with pytest.raises(BindingError) as caught:
        validate_bindings([zone], [_bind("z1", "solenoid")], discovery, {"watering"})
    assert caught.value.code == "contradictory_kind"
    discovery.observe("watering/slot/1", "unavailable", _T0)
    validate_bindings([zone], [_bind("z1", "solenoid")], discovery, {"watering"})


def test_release_orphan_clears_the_abandoned_channel_only() -> None:
    """Rebinding turns the old channel off and leaves the new channel's bit."""
    previous = [_bind("z1", "solenoid", channel=1)]
    proposed = [_bind("z1", "solenoid", channel=2)]
    desired = DesiredState()
    desired.set_solenoid_hold("watering", 1, 1, True, _T0)
    desired.set_solenoid_hold("watering", 1, 2, True, _T0)
    released = release_orphan_channels(previous, proposed, desired)
    assert desired.snapshot_rows()[0]["on"] is True
    rows = {row["channel"]: row for row in released.snapshot_rows()}
    assert rows[1]["on"] is False
    assert rows[1]["manual_hold"] is False
    assert rows[2]["on"] is True
    assert rows[2]["manual_hold"] is True
