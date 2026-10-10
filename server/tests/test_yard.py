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


def test_layout_delete_conflicts_names_schedules_and_save_does_not() -> None:
    """Schedule references are reported beside save, which ignores them."""
    conflicts = layout_delete_conflicts(["z1", "p1"], {"z1": ["morning"]})
    assert [(item.object_id, item.schedule_ids) for item in conflicts] == [("z1", ("morning",))]
    current = layout_from_document({"revision": 1, "objects": [_zone()]})
    proposed = layout_from_document({"revision": 1, "objects": []})
    assert save_layout(current, proposed).objects == ()
