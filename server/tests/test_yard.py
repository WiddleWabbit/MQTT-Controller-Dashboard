"""Yard documents snap to the grid and reject a bad edit."""

import pytest

from watering_dashboard.domain.yard import (
    RevisionConflict,
    layout_blob,
    layout_delete_conflicts,
    layout_document,
    layout_from_blob,
    layout_from_document,
    save_layout,
)


def _zone(**overrides: object) -> dict:
    """One legal zone object.

    Args:
        overrides: Fields to replace.

    Returns:
        An object mapping.
    """
    document: dict = {
        "id": "z1",
        "type": "zone",
        "name": "Front",
        "position": {"x": 1, "y": 0, "z": 2},
        "size": {"x": 2, "y": 1, "z": 1},
        "facing": 0,
        "colour": "green",
    }
    document.update(overrides)
    return document


def test_layout_snaps_to_integers_and_rejects_bad_facing_colour_and_size() -> None:
    """Grid fields round. Facing, colour, and size outside the rules do not."""
    current = layout_from_document({"revision": 1, "objects": []})
    proposed = layout_from_document(
        {
            "revision": 1,
            "objects": [
                _zone(
                    position={"x": 1.2, "y": 0.4, "z": -2.6},
                    size={"x": 2.2, "y": 1.1, "z": 1.0},
                )
            ],
        }
    )
    saved = save_layout(current, proposed)
    assert saved.revision == 2
    obj = saved.objects[0]
    assert (obj.position.x, obj.position.y, obj.position.z) == (1, 0, -3)
    assert (obj.size.x, obj.size.y, obj.size.z) == (2, 1, 1)
    many = [_zone(id=f"z{index}") for index in range(200)]
    assert len(layout_from_document({"revision": 0, "objects": many}).objects) == 200
    with pytest.raises(ValueError):
        layout_from_document(
            {"revision": 0, "objects": [_zone(id=f"n{index}") for index in range(201)]}
        )
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(facing=45)]})
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(colour="purple")]})
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(size={"x": 0, "y": 1, "z": 1})]})
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(size={"x": 65, "y": 1, "z": 1})]})
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(name="")]})
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(id="z1"), _zone(id="z1")]})


def test_layout_revision_conflict_does_not_write() -> None:
    """A stale revision raises and leaves the stored document alone."""
    current = layout_from_document({"revision": 2, "objects": [_zone()]})
    proposed = layout_from_document({"revision": 1, "objects": []})
    with pytest.raises(RevisionConflict) as caught:
        save_layout(current, proposed)
    assert caught.value.current == current
    assert current.revision == 2
    assert current.objects[0].id == "z1"


def test_layout_revision_increments_on_success() -> None:
    """A matching revision is stored as the next integer."""
    current = layout_from_document({"revision": 3, "objects": []})
    proposed = layout_from_document({"revision": 3, "objects": [_zone(facing=270, colour="royal")]})
    saved = save_layout(current, proposed)
    assert saved.revision == 4
    assert saved.objects[0].facing == 270
    assert saved.objects[0].colour == "royal"
    assert current.revision == 3


def test_north_defaults_to_zero_and_keeps_an_eighth_turn() -> None:
    """A missing heading is north along -Z. A save keeps a legal eighth turn."""
    missing = layout_from_document({"revision": 1, "objects": []})
    assert missing.north == 0
    assert layout_document(missing)["north"] == 0
    turned = layout_from_document({"revision": 1, "north": 90, "objects": []})
    saved = save_layout(missing, turned)
    assert saved.revision == 2
    assert saved.north == 90
    assert layout_document(saved)["north"] == 90
    assert layout_from_document({"revision": 1, "north": 315.0, "objects": []}).north == 315
    for bad in (10, 360, -45, True, 45.5, "east"):
        with pytest.raises(ValueError):
            layout_from_document({"revision": 1, "north": bad, "objects": []})


def test_older_layout_blob_has_no_north() -> None:
    """A stored object list still loads, and a new blob keeps the heading."""
    loaded = layout_from_blob(2, [_zone()])
    assert loaded.revision == 2
    assert loaded.north == 0
    assert loaded.objects[0].id == "z1"
    stored = layout_blob(layout_from_document({"revision": 1, "north": 270, "objects": []}))
    assert layout_from_blob(8, stored).north == 270
    assert layout_from_blob(8, stored).revision == 8


def test_shape_and_profile_default_to_a_flat_box_and_round_trip() -> None:
    """A missing look is a flat box. A fence, a groove, and a cross are stored."""
    plain = layout_from_document({"revision": 1, "objects": [_zone()]})
    assert plain.objects[0].shape == "box"
    assert plain.objects[0].profile.kind == "flat"
    assert "shape" not in layout_document(plain)["objects"][0]
    assert "profile" not in layout_document(plain)["objects"][0]
    fence = layout_from_document(
        {
            "revision": 1,
            "objects": [
                _zone(shape="cylinder", profile={"kind": "fence", "flute": "sawtooth"})
            ],
        }
    )
    saved = save_layout(plain, fence)
    stored = layout_document(saved)["objects"][0]
    assert stored["shape"] == "cylinder"
    assert stored["profile"] == {"kind": "fence", "flute": "sawtooth"}
    grooves = {
        "kind": "grooves",
        "form": "rectangle",
        "depth": 0.08,
        "width": 0.1,
        "spacing": 0.4,
    }
    loaded = layout_from_document({"revision": 0, "objects": [_zone(profile=grooves)]})
    assert loaded.objects[0].profile.depth == 0.08
    assert layout_from_blob(4, layout_blob(loaded)).objects[0].profile.form == "rectangle"
    cross = {
        "kind": "cross",
        "form": "trapezoid",
        "depth": 0.06,
        "width": 0.12,
        "spacing": 0.4,
    }
    crossed = layout_from_document({"revision": 0, "objects": [_zone(profile=cross)]})
    assert layout_document(crossed)["objects"][0]["profile"] == cross
    rejected = [
        {"kind": "fence", "flute": "wave"},
        {"kind": "fence"},
        {"kind": "grooves", "form": "rectangle", "depth": 2, "width": 0.1, "spacing": 0.4},
        {"kind": "grooves", "form": "rectangle", "depth": 0.08, "width": 0.5, "spacing": 0.4},
        {"kind": "grooves", "form": "wave", "depth": 0.08, "width": 0.1, "spacing": 0.4},
        {"kind": "nope"},
        "flat",
    ]
    for profile in rejected:
        with pytest.raises(ValueError):
            layout_from_document({"revision": 0, "objects": [_zone(profile=profile)]})
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(shape="capsule")]})


def test_pump_shape_is_only_legal_on_a_pump() -> None:
    """A pump body round-trips on a pump and is rejected anywhere else."""
    pump = _zone(id="p1", type="pump", name="House", colour="amber", shape="pump")
    loaded = layout_from_document({"revision": 1, "objects": [pump]})
    assert loaded.objects[0].shape == "pump"
    assert loaded.objects[0].profile.kind == "flat"
    stored = layout_document(loaded)["objects"][0]
    assert stored["shape"] == "pump"
    assert "profile" not in stored
    with pytest.raises(ValueError):
        layout_from_document({"revision": 0, "objects": [_zone(shape="pump")]})
    with pytest.raises(ValueError):
        layout_from_document(
            {
                "revision": 0,
                "objects": [
                    _zone(
                        id="p1",
                        type="pump",
                        name="House",
                        shape="pump",
                        profile={"kind": "fence", "flute": "square"},
                    )
                ],
            }
        )


def test_zone_bed_and_pot_are_only_legal_on_a_zone() -> None:
    """A garden bed and a pot round-trip on a zone and are rejected elsewhere."""
    for shape in ("garden-bed", "pot"):
        loaded = layout_from_document({"revision": 1, "objects": [_zone(shape=shape)]})
        assert loaded.objects[0].shape == shape
        assert loaded.objects[0].profile.kind == "flat"
        stored = layout_document(loaded)["objects"][0]
        assert stored["shape"] == shape
        assert "profile" not in stored
        for kind in ("pump", "tank", "decor"):
            with pytest.raises(ValueError):
                layout_from_document({"revision": 0, "objects": [_zone(type=kind, shape=shape)]})
        with pytest.raises(ValueError):
            layout_from_document(
                {
                    "revision": 0,
                    "objects": [_zone(shape=shape, profile={"kind": "fence", "flute": "square"})],
                }
            )
    pump = layout_from_document(
        {"revision": 0, "objects": [_zone(type="pump", shape="rounded-cylinder")]}
    )
    assert pump.objects[0].shape == "rounded-cylinder"


def test_thin_pots_round_trip_and_reject_a_bad_grid() -> None:
    """A thin-pot set stores its counts on a zone and rejects any other use."""
    loaded = layout_from_document(
        {"revision": 1, "objects": [_zone(shape="thin-pots", pots_across=8, pot_rows=5)]}
    )
    stored = loaded.objects[0]
    assert stored.shape == "thin-pots"
    assert stored.pots_across == 8
    assert stored.pot_rows == 5
    assert stored.profile.kind == "flat"
    document = layout_document(loaded)["objects"][0]
    assert document["shape"] == "thin-pots"
    assert document["pots_across"] == 8
    assert document["pot_rows"] == 5
    assert "profile" not in document
    implied = layout_from_document({"revision": 0, "objects": [_zone(shape="thin-pots")]})
    assert implied.objects[0].pots_across == 4
    assert implied.objects[0].pot_rows == 3
    written = layout_document(implied)["objects"][0]
    assert written["pots_across"] == 4
    assert written["pot_rows"] == 3
    plain = layout_from_document({"revision": 0, "objects": [_zone()]})
    assert plain.objects[0].pots_across == 0
    assert "pots_across" not in layout_document(plain)["objects"][0]
    rejected = [
        _zone(shape="thin-pots", pots_across=0, pot_rows=3),
        _zone(shape="thin-pots", pots_across=17, pot_rows=3),
        _zone(shape="thin-pots", pots_across=4, pot_rows=0),
        _zone(shape="thin-pots", pots_across=4, pot_rows=13),
        _zone(shape="thin-pots", pots_across=True, pot_rows=3),
        _zone(shape="thin-pots", pots_across=4.5, pot_rows=3),
        _zone(pots_across=4, pot_rows=3),
        _zone(shape="pot", pots_across=4),
        _zone(shape="garden-bed", pot_rows=3),
        _zone(type="pump", shape="pump", pots_across=4, pot_rows=3),
        _zone(type="tank", shape="thin-pots", pots_across=4, pot_rows=3),
        _zone(shape="thin-pots", profile={"kind": "grooves", "form": "rectangle", "depth": 0.08, "width": 0.1, "spacing": 0.4}),
    ]
    for item in rejected:
        with pytest.raises(ValueError):
            layout_from_document({"revision": 0, "objects": [item]})


def test_plant_shapes_round_trip_and_reject_a_bad_stage() -> None:
    """A trellis, a tree, and a shrub store a stage on a plant or a zone."""
    for kind in ("plant", "zone"):
        for shape in ("trellis", "tree", "shrub"):
            for growth in ("small", "mid", "full"):
                loaded = layout_from_document(
                    {"revision": 1, "objects": [_zone(type=kind, shape=shape, growth=growth)]}
                )
                stored = loaded.objects[0]
                assert stored.shape == shape
                assert stored.growth == growth
                assert stored.profile.kind == "flat"
                document = layout_document(loaded)["objects"][0]
                assert document["shape"] == shape
                assert document["growth"] == growth
                assert "profile" not in document
                if shape == "trellis":
                    assert stored.uprights == 8
                    assert document["uprights"] == 8
                else:
                    assert stored.uprights == 0
                    assert "uprights" not in document
    counted = layout_from_document(
        {"revision": 1, "objects": [_zone(type="zone", shape="trellis", growth="mid", uprights=11)]}
    )
    assert counted.objects[0].uprights == 11
    assert layout_document(counted)["objects"][0]["uprights"] == 11
    implied = layout_from_document({"revision": 0, "objects": [_zone(type="plant", shape="tree")]})
    assert implied.objects[0].growth == "full"
    assert layout_document(implied)["objects"][0]["growth"] == "full"
    plain = layout_from_document({"revision": 0, "objects": [_zone()]})
    assert plain.objects[0].growth == ""
    assert "growth" not in layout_document(plain)["objects"][0]
    rejected = [
        _zone(shape="trellis", growth="sapling"),
        _zone(shape="tree", growth=True),
        _zone(shape="shrub", growth=1),
        _zone(growth="full"),
        _zone(shape="pot", growth="mid"),
        _zone(shape="box", growth="small"),
        _zone(type="tank", shape="tree", growth="full"),
        _zone(type="pump", shape="pump", growth="full"),
        _zone(type="decor", shape="shrub", growth="full"),
        _zone(type="controller", shape="trellis", growth="small"),
        _zone(type="building", shape="tree", growth="mid", roof={"kind": "shed", "rise": 2}),
        _zone(type="plant", shape="tree", growth="full", profile={"kind": "fence", "flute": "square"}),
        _zone(shape="trellis", profile={"kind": "grooves", "form": "rectangle", "depth": 0.08, "width": 0.1, "spacing": 0.4}),
        _zone(shape="trellis", uprights=1),
        _zone(shape="trellis", uprights=17),
        _zone(shape="trellis", uprights=True),
        _zone(shape="trellis", uprights=4.5),
        _zone(shape="tree", uprights=8),
        _zone(shape="box", uprights=8),
        _zone(shape="pot", uprights=4),
    ]
    for item in rejected:
        with pytest.raises(ValueError):
            layout_from_document({"revision": 0, "objects": [item]})


def test_pump_source_tanks_round_trip_and_reject_a_bad_list() -> None:
    """A pump stores tank ids. A bad list, and the field on any other type, is rejected."""
    tank = _zone(id="t1", type="tank", name="Main", colour="blue")
    other = _zone(id="t2", type="tank", name="Spare", colour="blue")
    pump = _zone(id="p1", type="pump", name="House", colour="amber", source_tank_ids=["t2", "t1"])
    loaded = layout_from_document({"revision": 1, "objects": [tank, other, pump]})
    assert loaded.objects[2].source_tank_ids == ("t2", "t1")
    stored = layout_document(loaded)["objects"]
    assert stored[2]["source_tank_ids"] == ["t2", "t1"]
    assert "source_tank_ids" not in stored[0]
    bare = _zone(id="p1", type="pump", name="House", colour="amber")
    quiet = layout_from_document({"revision": 1, "objects": [tank, bare]})
    assert quiet.objects[1].source_tank_ids == ()
    assert "source_tank_ids" not in layout_document(quiet)["objects"][1]
    cleared = layout_from_document(
        {"revision": 0, "objects": [tank, {**bare, "source_tank_ids": []}]}
    )
    assert cleared.objects[1].source_tank_ids == ()
    assert "source_tank_ids" not in layout_document(cleared)["objects"][1]
    rejected = [
        [tank, {**bare, "source_tank_ids": ["missing"]}],
        [tank, {**bare, "source_tank_ids": ["t1", "t1"]}],
        [tank, {**bare, "source_tank_ids": [""]}],
        [tank, {**bare, "source_tank_ids": "t1"}],
        [_zone(source_tank_ids=["t1"])],
    ]
    for objects in rejected:
        with pytest.raises(ValueError):
            layout_from_document({"revision": 0, "objects": objects})


def test_building_roof_round_trip_and_rejects_a_bad_roof() -> None:
    """A building stores a shed or a gable. The yard stays put unless it extends."""
    house = _zone(
        id="house",
        type="building",
        name="House",
        colour="slate",
        size={"x": 8, "y": 4, "z": 6},
        roof={"kind": "gable", "rise": 2.2},
        extends_yard=True,
    )
    loaded = layout_from_document({"revision": 1, "objects": [house]})
    stored = loaded.objects[0]
    assert stored.roof_kind == "gable"
    assert stored.roof_rise == 2
    assert stored.extends_yard is True
    document = layout_document(loaded)["objects"][0]
    assert document["roof"] == {"kind": "gable", "rise": 2}
    assert document["extends_yard"] is True
    quiet = layout_from_document(
        {"revision": 0, "objects": [_zone(id="shed", type="building", name="Shed", roof={"kind": "shed", "rise": 1})]}
    )
    assert quiet.objects[0].extends_yard is False
    assert quiet.objects[0].roof_kind == "shed"
    assert "extends_yard" not in layout_document(quiet)["objects"][0]
    rejected = [
        _zone(id="house", type="building", name="House", roof={"kind": "hip", "rise": 2}),
        _zone(id="house", type="building", name="House", roof={"kind": "shed", "rise": 0}),
        _zone(id="house", type="building", name="House", roof={"kind": "shed", "rise": 17}),
        _zone(id="house", type="building", name="House"),
        _zone(roof={"kind": "shed", "rise": 2}),
        _zone(extends_yard=True),
        _zone(id="house", type="building", name="House", roof={"kind": "shed", "rise": 2}, extends_yard="yes"),
        _zone(
            id="house",
            type="building",
            name="House",
            roof={"kind": "shed", "rise": 2},
            shape="cylinder",
        ),
        _zone(
            id="house",
            type="building",
            name="House",
            roof={"kind": "gable", "rise": 3},
            profile={"kind": "fence", "flute": "square"},
        ),
    ]
    for item in rejected:
        with pytest.raises(ValueError):
            layout_from_document({"revision": 0, "objects": [item]})


def test_building_plan_round_trip_and_rejects_a_bad_plan() -> None:
    """An L and an opening round-trip. A crossed plan does not."""
    house = _zone(
        id="house",
        type="building",
        name="House",
        colour="slate",
        size={"x": 8, "y": 4, "z": 6},
        roof={"kind": "gable", "rise": 2},
        outline=[
            {"x": 0, "z": 0},
            {"x": 8, "z": 0},
            {"x": 8, "z": 4},
            {"x": 5, "z": 4},
            {"x": 5, "z": 6},
            {"x": 0, "z": 6},
        ],
        open=[2],
    )
    loaded = layout_from_document({"revision": 1, "objects": [house]})
    stored = loaded.objects[0]
    assert stored.outline == ((0, 0), (8, 0), (8, 4), (5, 4), (5, 6), (0, 6))
    assert stored.open_edges == (2,)
    document = layout_document(loaded)["objects"][0]
    assert document["outline"] == house["outline"]
    assert document["open"] == [2]
    assert "pillars" not in document
    rectangle = _zone(
        id="house",
        type="building",
        name="House",
        size={"x": 4, "y": 4, "z": 4},
        roof={"kind": "shed", "rise": 1},
        outline=[{"x": 0, "z": 0}, {"x": 4, "z": 0}, {"x": 4, "z": 4}, {"x": 0, "z": 4}],
    )
    quiet = layout_from_document({"revision": 0, "objects": [rectangle]})
    assert quiet.objects[0].outline == ()
    assert quiet.objects[0].open_edges == ()
    bare = layout_document(quiet)["objects"][0]
    assert "outline" not in bare
    assert "open" not in bare
    assert "pillars" not in bare
    rejected = [
        _zone(outline=[{"x": 0, "z": 0}, {"x": 1, "z": 0}, {"x": 1, "z": 1}, {"x": 0, "z": 1}]),
        _zone(
            id="house",
            type="building",
            name="House",
            roof={"kind": "shed", "rise": 1},
            size={"x": 4, "y": 4, "z": 3},
            outline=[
                {"x": 0, "z": 0},
                {"x": 4, "z": 0},
                {"x": 4, "z": 2},
                {"x": 2, "z": 2},
                {"x": 2, "z": 1},
                {"x": 3, "z": 1},
                {"x": 3, "z": 3},
                {"x": 0, "z": 3},
            ],
        ),
        _zone(
            id="house",
            type="building",
            name="House",
            size={"x": 4, "y": 4, "z": 4},
            roof={"kind": "shed", "rise": 1},
            outline=[{"x": 0, "z": 0}, {"x": 4, "z": 1}, {"x": 4, "z": 4}, {"x": 0, "z": 4}],
        ),
        _zone(
            id="house",
            type="building",
            name="House",
            size={"x": 4, "y": 4, "z": 4},
            roof={"kind": "shed", "rise": 1},
            pillars=[{"x": 1, "z": 1}],
        ),
        _zone(id="house", type="building", name="House", roof={"kind": "shed", "rise": 1}, open=[4]),
        _zone(id="house", type="building", name="House", roof={"kind": "shed", "rise": 1}, open=[0, 0]),
        _zone(id="house", type="building", name="House", roof={"kind": "shed", "rise": 1}, open=[True]),
    ]
    for item in rejected:
        with pytest.raises(ValueError, match="bad plan"):
            layout_from_document({"revision": 0, "objects": [item]})


def test_layout_delete_conflicts_names_schedules_and_save_does_not() -> None:
    """Schedule references are reported beside save, which ignores them."""
    conflicts = layout_delete_conflicts(["z1", "p1"], {"z1": ["morning"]})
    assert [(item.object_id, item.schedule_ids) for item in conflicts] == [("z1", ("morning",))]
    current = layout_from_document({"revision": 1, "objects": [_zone()]})
    proposed = layout_from_document({"revision": 1, "objects": []})
    assert save_layout(current, proposed).objects == ()
