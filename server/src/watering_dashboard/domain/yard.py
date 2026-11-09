"""Yard layout: boxes, facing, and the optimistic revision.

The document is the operator's scene. It does not store bindings or
schedules. Callers pass the current and proposed documents. This module
does not open a database.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

_TYPES = frozenset({"decor", "plant", "tank", "pump", "zone", "controller", "building"})
_COLOURS = frozenset({"slate", "royal", "green", "blue", "amber", "soil"})
_FACINGS = frozenset({0, 90, 180, 270})
_NORTH = frozenset({0, 45, 90, 135, 180, 225, 270, 315})
_MAX_OBJECTS = 200
_MAX_NAME = 80
_MAX_ID = 64


class RevisionConflict(Exception):
    """The proposed revision is not the revision stored now.

    Args:
        current: The document that is still stored.
    """

    def __init__(self, current: YardLayout) -> None:
        """Remember the document the client should reload.

        Args:
            current: The stored layout.
        """
        super().__init__("revision_conflict")
        self.current = current


@dataclass(frozen=True)
class Vec3:
    """One integer point.

    Args:
        x: Grid unit.
        y: Grid unit. Up is positive.
        z: Grid unit.
    """

    x: int
    y: int
    z: int


@dataclass(frozen=True)
class SurfaceProfile:
    """How the outside of a block is drawn.

    Args:
        kind: ``flat``, ``fence``, ``grooves``, or ``cross``.
        flute: Fence rib. ``trapezoid``, ``square``, or ``sawtooth``.
            Empty unless the kind is ``fence``.
        form: Cut shape. ``rectangle`` or ``trapezoid``. Empty unless
            the kind is ``grooves`` or ``cross``.
        depth: Groove depth in yard units.
        width: Groove width in yard units.
        spacing: Groove pitch in yard units. Wider than ``width``.
    """

    kind: str
    flute: str = ""
    form: str = ""
    depth: float = 0.0
    width: float = 0.0
    spacing: float = 0.0


_FLAT = SurfaceProfile("flat")
_SHAPES = frozenset(
    {
        "box",
        "cylinder",
        "rounded-cylinder",
        "pump",
        "garden-bed",
        "pot",
        "thin-pots",
        "trellis",
        "tree",
        "shrub",
    }
)
_ROOFS = frozenset({"shed", "gable"})
_MAX_RISE = 16
_FINISHED = frozenset(
    {"pump", "garden-bed", "pot", "thin-pots", "trellis", "tree", "shrub"}
)
_PLANT_SHAPES = frozenset({"trellis", "tree", "shrub"})
_GROWTH = frozenset({"small", "mid", "full"})
_SHAPE_OWNERS = {
    "pump": frozenset({"pump"}),
    "garden-bed": frozenset({"zone"}),
    "pot": frozenset({"zone"}),
    "thin-pots": frozenset({"zone"}),
    "trellis": frozenset({"plant", "zone"}),
    "tree": frozenset({"plant", "zone"}),
    "shrub": frozenset({"plant", "zone"}),
}
_POTS_ACROSS = 16
_POT_ROWS = 12
_FLUTES = frozenset({"trapezoid", "square", "sawtooth"})
_GROOVE_FORMS = frozenset({"rectangle", "trapezoid"})


@dataclass(frozen=True)
class SceneObject:
    """One block in the yard.

    Args:
        id: Stable id, 1..64 characters, unique in the document.
        type: ``decor``, ``plant``, ``tank``, ``pump``, ``zone``,
            ``controller``, or ``building``.
        name: Operator label, 1..80 characters.
        position: Minimum corner, in grid units.
        size: Edge lengths, each 1..64.
        facing: Quarter turn about +Y. 0, 90, 180, or 270.
        colour: Closed palette token.
        capacity_litres: Tank capacity. None when unset. Tanks only.
        raw_empty: Raw count that means empty. Tanks only.
        raw_full: Raw count that means full. Tanks only. May be below
            ``raw_empty``.
        zero_litres: Litres subtracted from the calibrated reading before
            the clamp. Tanks only. Omitted, or 0, means no offset.
        shape: ``box``, ``cylinder``, ``rounded-cylinder``, ``pump``,
            ``garden-bed``, ``pot``, ``thin-pots``, ``trellis``, ``tree``,
            or ``shrub``. ``pump`` is legal only on a pump.
            ``garden-bed``, ``pot``, and ``thin-pots`` are legal only on
            a zone. ``trellis``, ``tree``, and ``shrub`` are legal on a
            plant or a zone. Those seven keep a flat face. An older
            object that omits the field means ``box``.
        profile: Surface treatment. An older object that omits it means
            a flat face.
        pots_across: Trays along the width of a thin-pot set, 1..16.
            Zero unless the shape is ``thin-pots``. A missing field is 4.
        pot_rows: Tray rows up the height of a thin-pot set, 1..12.
            Zero unless the shape is ``thin-pots``. A missing field is 3.
        growth: ``small``, ``mid``, or ``full`` on a trellis, a tree, or
            a shrub. Empty on every other shape. A missing field on a
            plant shape means ``full``.
        uprights: Poles on a trellis, 2..16. Zero unless the shape is
            ``trellis``. A missing field means 8.
        source_tank_ids: Tank ids this pump draws from, in stored order.
            Empty when the pump lists none. Only a pump may carry any.
        roof_kind: ``shed`` or ``gable`` on a building. Empty on every
            other type.
        roof_rise: Height of the roof above the walls, 1..16. Zero when
            the object is not a building.
        extends_yard: Whether a building joins the lawn. False omits the
            field. Other types are always false.
        outline: Local corners of a building. Empty means the rectangle
            of ``size``. Each corner is ``(x, z)`` relative to the
            unrotated minimum corner.
        open_edges: Edge indexes with no wall. Empty means every edge
            is a wall. The count is the outline, or 4 for a rectangle.
    """

    id: str
    type: str
    name: str
    position: Vec3
    size: Vec3
    facing: int
    colour: str
    capacity_litres: float | None = None
    raw_empty: int | None = None
    raw_full: int | None = None
    zero_litres: float = 0
    shape: str = "box"
    profile: SurfaceProfile = _FLAT
    pots_across: int = 0
    pot_rows: int = 0
    growth: str = ""
    uprights: int = 0
    source_tank_ids: tuple[str, ...] = ()
    roof_kind: str = ""
    roof_rise: int = 0
    extends_yard: bool = False
    outline: tuple[tuple[int, int], ...] = ()
    open_edges: tuple[int, ...] = ()


@dataclass(frozen=True)
class YardLayout:
    """One stored yard document.

    Args:
        revision: Optimistic concurrency integer.
        objects: Boxes in document order.
        north: Degrees clockwise from the default scene north, which is
            -Z. One of 0, 45, 90, 135, 180, 225, 270, 315. An older
            document that omits it means 0.
    """

    revision: int
    objects: tuple[SceneObject, ...]
    north: int = 0


@dataclass(frozen=True)
class LayoutDeleteConflict:
    """A schedule that still names an object a layout edit would drop.

    Args:
        object_id: Object present in the stored layout and absent from
            the proposed one.
        schedule_ids: Schedules that store that id.
    """

    object_id: str
    schedule_ids: tuple[str, ...]


def layout_from_document(document: Mapping[str, object]) -> YardLayout:
    """Snap and validate a layout document.

    Args:
        document: ``revision``, optional ``north``, and ``objects``.
            Position and size components are rounded to integers. Facing
            is not rounded. A missing ``north`` is 0.

    Returns:
        The snapped layout. ``revision`` is unchanged.

    Raises:
        ValueError: The revision, north, a type, a facing, a size, a
            colour, an id, a name, the object count, or a pump's source
            tanks are illegal.
    """
    revision = document.get("revision")
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
        raise ValueError("bad revision")
    raw_objects = document.get("objects")
    if not isinstance(raw_objects, list):
        raise ValueError("bad objects")
    if len(raw_objects) > _MAX_OBJECTS:
        raise ValueError("too many objects")
    objects: list[SceneObject] = []
    seen: set[str] = set()
    for raw in raw_objects:
        if not isinstance(raw, Mapping):
            raise ValueError("bad object")
        obj = _object(raw)
        if obj.id in seen:
            raise ValueError("duplicate id")
        seen.add(obj.id)
        objects.append(obj)
    _require_known_tanks(objects)
    return YardLayout(revision=revision, objects=tuple(objects), north=_north(document))


def layout_document(layout: YardLayout) -> dict:
    """Serialise a layout for JSON.

    Args:
        layout: Snapped layout.

    Returns:
        ``revision``, ``north``, and ``objects``. Tank calibration fields
        are present on tanks and absent on other types.
    """
    return {
        "revision": layout.revision,
        "north": layout.north,
        "objects": [_object_document(item) for item in layout.objects],
    }


def save_layout(current: YardLayout, proposed: YardLayout) -> YardLayout:
    """Accept a yard edit under optimistic concurrency.

    Does not look at schedules. Call ``layout_delete_conflicts`` before
    this when the proposed document drops object ids.

    Args:
        current: Stored document.
        proposed: Client document, including the revision it loaded.

    Returns:
        The snapped document with revision incremented by one.

    Raises:
        RevisionConflict: Revisions differ. Carries the current document.
        ValueError: Type, facing, size, colour, id, or object count is illegal.
    """
    if proposed.revision != current.revision:
        raise RevisionConflict(current)
    checked = layout_from_document(layout_document(proposed))
    return YardLayout(revision=current.revision + 1, objects=checked.objects, north=checked.north)


def layout_delete_conflicts(
    removed_ids: Sequence[str],
    schedule_refs: Mapping[str, Sequence[str]],
) -> list[LayoutDeleteConflict]:
    """Report schedules that still name an object the layout would drop.

    Args:
        removed_ids: Object ids present in the stored layout and absent
            from the proposed one.
        schedule_refs: Object id to the schedule ids that store it.
            Empty when nothing is scheduled.

    Returns:
        One conflict per removed id that is still referenced. Empty when
        the delete may proceed. Does not write.
    """
    conflicts: list[LayoutDeleteConflict] = []
    for object_id in removed_ids:
        refs = tuple(schedule_refs.get(object_id, ()))
        if refs:
            conflicts.append(LayoutDeleteConflict(object_id, refs))
    return conflicts


def starter_layout() -> YardLayout:
    """Return the household scene a new database shows.

    Returns:
        Revision 1 with one tank, zone, pump, controller, plant, and path.
        Nothing is bound. The operator links channels from the status page.
    """
    return layout_from_document(
        {
            "revision": 1,
            "objects": [
                {
                    "id": "tank-main",
                    "type": "tank",
                    "name": "Main tank",
                    "position": {"x": -8, "y": 0, "z": -6},
                    "size": {"x": 4, "y": 3, "z": 4},
                    "facing": 0,
                    "colour": "blue",
                    "capacity_litres": 1000,
                    "raw_empty": 4000,
                    "raw_full": 20000,
                },
                {
                    "id": "zone-garden",
                    "type": "zone",
                    "name": "Garden",
                    "position": {"x": -2, "y": 0, "z": -2},
                    "size": {"x": 8, "y": 1, "z": 6},
                    "facing": 0,
                    "colour": "green",
                },
                {
                    "id": "pump-house",
                    "type": "pump",
                    "name": "Pump",
                    "position": {"x": -8, "y": 0, "z": 2},
                    "size": {"x": 2, "y": 2, "z": 2},
                    "facing": 0,
                    "colour": "amber",
                },
                {
                    "id": "controller-board",
                    "type": "controller",
                    "name": "Controller",
                    "position": {"x": 8, "y": 0, "z": -6},
                    "size": {"x": 2, "y": 1, "z": 3},
                    "facing": 0,
                    "colour": "slate",
                },
                {
                    "id": "plant-shrub",
                    "type": "plant",
                    "name": "Shrub",
                    "position": {"x": 6, "y": 0, "z": 2},
                    "size": {"x": 1, "y": 2, "z": 1},
                    "facing": 0,
                    "colour": "green",
                },
                {
                    "id": "decor-path",
                    "type": "decor",
                    "name": "Path",
                    "position": {"x": -2, "y": 0, "z": 4},
                    "size": {"x": 8, "y": 1, "z": 2},
                    "facing": 0,
                    "colour": "soil",
                },
            ],
        }
    )


def layout_blob(layout: YardLayout) -> dict:
    """Return the object stored in the layout text column.

    Args:
        layout: Snapped layout. The revision lives in its own column.

    Returns:
        ``north`` and ``objects``. An older database row is a bare list
        of objects and is read by ``layout_from_blob``.
    """
    document = layout_document(layout)
    return {"north": document["north"], "objects": document["objects"]}


def layout_from_blob(revision: int, stored: object) -> YardLayout:
    """Read one layout row.

    Args:
        revision: The revision column. It wins over anything in the JSON.
        stored: Parsed JSON. A list is an older row and means north 0.
            A mapping carries ``objects`` and optional ``north``.

    Returns:
        The snapped layout.

    Raises:
        ValueError: The JSON is not a list or a layout object, or a field
            inside it is illegal.
    """
    if isinstance(stored, list):
        body: dict[str, object] = {"revision": revision, "objects": stored}
    elif isinstance(stored, Mapping) and isinstance(stored.get("objects"), list):
        body = {"revision": revision, "objects": stored["objects"]}
        if "north" in stored:
            body["north"] = stored["north"]
    else:
        raise ValueError("bad layout blob")
    return layout_from_document(body)


def _north(document: Mapping[str, object]) -> int:
    """Read the yard heading.

    Args:
        document: Layout mapping. A missing ``north`` is 0.

    Returns:
        Degrees clockwise from -Z, one of the eight allowed steps.

    Raises:
        ValueError: The value is present and is not one of those steps.
    """
    if "north" not in document:
        return 0
    value = document.get("north")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("bad north")
    if isinstance(value, float) and not value.is_integer():
        raise ValueError("bad north")
    north = int(value)
    if north not in _NORTH:
        raise ValueError("bad north")
    return north


def _object(raw: Mapping[str, object]) -> SceneObject:
    """Validate one object and snap its grid fields.

    Args:
        raw: One object mapping.

    Returns:
        The snapped object.

    Raises:
        ValueError: A field is missing or illegal.
    """
    object_id = _text(raw.get("id"), _MAX_ID, "bad id")
    kind = raw.get("type")
    if kind not in _TYPES:
        raise ValueError("bad type")
    name = _text(raw.get("name"), _MAX_NAME, "bad name")
    position = _vec(raw.get("position"), limited=False)
    size = _vec(raw.get("size"), limited=True)
    facing = _facing(raw.get("facing"))
    colour = raw.get("colour")
    if colour not in _COLOURS:
        raise ValueError("bad colour")
    capacity, raw_empty, raw_full = _calibration(kind, raw)
    zero_litres = _zero_litres(kind, raw)
    shape = _shape(raw, str(kind))
    profile = _profile(raw)
    if shape in _FINISHED and profile.kind != "flat":
        raise ValueError("bad shape")
    pots_across, pot_rows = _pot_grid(shape, raw)
    growth = _growth(shape, raw)
    if kind == "building" and (shape != "box" or profile.kind != "flat"):
        raise ValueError("bad shape")
    roof_kind, roof_rise = _roof(kind, raw)
    outline, open_edges = _plan(kind, raw, size)
    return SceneObject(
        id=object_id,
        type=str(kind),
        name=name,
        position=position,
        size=size,
        facing=facing,
        colour=str(colour),
        capacity_litres=capacity,
        raw_empty=raw_empty,
        raw_full=raw_full,
        zero_litres=zero_litres,
        shape=shape,
        profile=profile,
        pots_across=pots_across,
        pot_rows=pot_rows,
        growth=growth,
        uprights=_uprights(shape, raw),
        source_tank_ids=_sources(kind, raw),
        roof_kind=roof_kind,
        roof_rise=roof_rise,
        extends_yard=_extends_yard(kind, raw),
        outline=outline,
        open_edges=open_edges,
    )


def _object_document(item: SceneObject) -> dict:
    """Serialise one object.

    Args:
        item: Snapped object.

    Returns:
        JSON-ready mapping.
    """
    document = {
        "id": item.id,
        "type": item.type,
        "name": item.name,
        "position": {"x": item.position.x, "y": item.position.y, "z": item.position.z},
        "size": {"x": item.size.x, "y": item.size.y, "z": item.size.z},
        "facing": item.facing,
        "colour": item.colour,
    }
    if item.shape != "box":
        document["shape"] = item.shape
    if item.shape == "thin-pots":
        document["pots_across"] = item.pots_across
        document["pot_rows"] = item.pot_rows
    if item.growth:
        document["growth"] = item.growth
    if item.shape == "trellis":
        document["uprights"] = item.uprights
    if item.profile.kind == "fence":
        document["profile"] = {"kind": "fence", "flute": item.profile.flute}
    elif item.profile.kind in ("grooves", "cross"):
        document["profile"] = {
            "kind": item.profile.kind,
            "form": item.profile.form,
            "depth": item.profile.depth,
            "width": item.profile.width,
            "spacing": item.profile.spacing,
        }
    if item.type == "tank":
        document["capacity_litres"] = item.capacity_litres
        document["raw_empty"] = item.raw_empty
        document["raw_full"] = item.raw_full
        if item.zero_litres != 0:
            document["zero_litres"] = item.zero_litres
    if item.type == "pump" and item.source_tank_ids:
        document["source_tank_ids"] = list(item.source_tank_ids)
    if item.type == "building":
        document["roof"] = {"kind": item.roof_kind, "rise": item.roof_rise}
        if item.extends_yard:
            document["extends_yard"] = True
        if item.outline:
            document["outline"] = [{"x": x, "z": z} for x, z in item.outline]
        if item.open_edges:
            document["open"] = list(item.open_edges)
    return document


def _roof(kind: object, raw: Mapping[str, object]) -> tuple[str, int]:
    """Read the roof on a building.

    Args:
        kind: Object type.
        raw: Object mapping. A building must name a shed or a gable
            and a rise of 1..16. Any other type rejects the field.

    Returns:
        The roof kind and its rise. Both are empty when the object
        is not a building.

    Raises:
        ValueError: The roof is missing, unknown, or out of range, or
            a non-building carries one.
    """
    if kind != "building":
        if "roof" in raw:
            raise ValueError("bad roof")
        return "", 0
    value = raw.get("roof")
    if not isinstance(value, Mapping):
        raise ValueError("bad roof")
    roof_kind = value.get("kind")
    if roof_kind not in _ROOFS:
        raise ValueError("bad roof")
    rise = _snap(value.get("rise"))
    if rise < 1 or rise > _MAX_RISE:
        raise ValueError("bad roof")
    return str(roof_kind), rise


def _extends_yard(kind: object, raw: Mapping[str, object]) -> bool:
    """Read whether a building joins the lawn.

    Args:
        kind: Object type.
        raw: Object mapping. A missing field means false.

    Returns:
        True when a building stores the flag.

    Raises:
        ValueError: The flag is not a boolean, or another type carries it.
    """
    if "extends_yard" not in raw:
        return False
    if kind != "building":
        raise ValueError("bad roof")
    value = raw.get("extends_yard")
    if not isinstance(value, bool):
        raise ValueError("bad roof")
    return value


def _plan(
    kind: object, raw: Mapping[str, object], size: Vec3
) -> tuple[tuple[tuple[int, int], ...], tuple[int, ...]]:
    """Read a building outline and its openings.

    Args:
        kind: Object type. Only a building may carry these fields.
        raw: Object mapping. A missing outline means the rectangle of
            ``size``. A missing opening list means every edge is a wall.
            A ``pillars`` field is rejected.
        size: Snapped edge lengths. The outline's box must match the
            ground edges.

    Returns:
        The corners and the open edge indexes. A rectangle is stored
        as an empty corner list.

    Raises:
        ValueError: The plan crosses itself, leaves the size box, or
            carries posts, or another type carries a field.
    """
    if "pillars" in raw:
        raise ValueError("bad plan")
    present = "outline" in raw or "open" in raw
    if kind != "building":
        if present:
            raise ValueError("bad plan")
        return (), ()
    corners = _outline(raw, size)
    return corners, _open_edges(raw, len(corners) if corners else 4)


def _outline(raw: Mapping[str, object], size: Vec3) -> tuple[tuple[int, int], ...]:
    """Read local corners, treating a missing field as the rectangle.

    Args:
        raw: Object mapping.
        size: Snapped edge lengths.

    Returns:
        Snapped corners. Empty when the field is missing or it is the
        rectangle of ``size``.

    Raises:
        ValueError: The outline is not a closed orthogonal plan of this size.
    """
    if "outline" not in raw:
        return ()
    value = raw.get("outline")
    if not isinstance(value, list) or len(value) < 4:
        raise ValueError("bad plan")
    corners: list[tuple[int, int]] = []
    for item in value:
        if not isinstance(item, Mapping):
            raise ValueError("bad plan")
        corners.append((_snap(item.get("x")), _snap(item.get("z"))))
    if not _orthogonal(corners, size.x, size.z):
        raise ValueError("bad plan")
    rectangle = ((0, 0), (size.x, 0), (size.x, size.z), (0, size.z))
    if tuple(corners) == rectangle:
        return ()
    return tuple(corners)


def _orthogonal(corners: Sequence[tuple[int, int]], width: int, depth: int) -> bool:
    """Whether corners are a simple counter-clockwise plan of this size.

    Args:
        corners: Local corners, already snapped.
        width: ``size.x``.
        depth: ``size.z``.

    Returns:
        True when every edge changes one axis, the box is the size,
        the area is positive, and non-adjacent edges do not meet.
    """
    if len(corners) < 4:
        return False
    min_x = min(x for x, _z in corners)
    min_z = min(z for _x, z in corners)
    max_x = max(x for x, _z in corners)
    max_z = max(z for _x, z in corners)
    if (min_x, min_z, max_x, max_z) != (0, 0, width, depth):
        return False
    area = 0
    count = len(corners)
    for index, (x, z) in enumerate(corners):
        nx, nz = corners[(index + 1) % count]
        if (x == nx) == (z == nz):
            return False
        area += x * nz - nx * z
    if area <= 0:
        return False
    for left in range(count):
        for right in range(left + 1, count):
            if right == left + 1 or (left == 0 and right == count - 1):
                continue
            if _segments_meet(corners[left], corners[(left + 1) % count], corners[right], corners[(right + 1) % count]):
                return False
    return True


def _segments_meet(
    start: tuple[int, int],
    end: tuple[int, int],
    other: tuple[int, int],
    other_end: tuple[int, int],
) -> bool:
    """Whether two non-adjacent edges touch, overlap, or cross.

    Args:
        start: First edge start.
        end: First edge end.
        other: Second edge start.
        other_end: Second edge end.

    Returns:
        True when an endpoint lies on the other edge, or the edges cross.
    """
    if (
        _on_segment(start, other, other_end)
        or _on_segment(end, other, other_end)
        or _on_segment(other, start, end)
        or _on_segment(other_end, start, end)
    ):
        return True
    return _cross(other, other_end, start) * _cross(other, other_end, end) < 0 and _cross(start, end, other) * _cross(
        start, end, other_end
    ) < 0


def _on_segment(point: tuple[int, int], start: tuple[int, int], end: tuple[int, int]) -> bool:
    """Whether a point lies on a segment, including the ends.

    Args:
        point: Point being tested.
        start: Segment start.
        end: Segment end.

    Returns:
        True when the point is on the segment.
    """
    px, pz = point
    sx, sz = start
    ex, ez = end
    if (ex - sx) * (pz - sz) - (ez - sz) * (px - sx) != 0:
        return False
    dot = (px - sx) * (ex - sx) + (pz - sz) * (ez - sz)
    if dot < 0:
        return False
    return dot <= (ex - sx) ** 2 + (ez - sz) ** 2


def _cross(origin: tuple[int, int], end: tuple[int, int], point: tuple[int, int]) -> int:
    """Twice the signed area of three points.

    Args:
        origin: First point.
        end: Second point.
        point: Third point.

    Returns:
        Positive when ``point`` is left of ``origin`` to ``end``.
    """
    return (end[0] - origin[0]) * (point[1] - origin[1]) - (end[1] - origin[1]) * (point[0] - origin[0])


def _open_edges(raw: Mapping[str, object], count: int) -> tuple[int, ...]:
    """Read the edges that have no wall.

    Args:
        raw: Object mapping. A missing field means every edge is a wall.
        count: How many edges the plan has.

    Returns:
        The open indexes, in stored order.

    Raises:
        ValueError: An index is out of range, repeated, or not an integer.
    """
    if "open" not in raw:
        return ()
    value = raw.get("open")
    if not isinstance(value, list):
        raise ValueError("bad plan")
    seen: list[int] = []
    for item in value:
        if isinstance(item, bool) or not isinstance(item, int) or item < 0 or item >= count or item in seen:
            raise ValueError("bad plan")
        seen.append(item)
    return tuple(seen)


def _shape(raw: Mapping[str, object], kind: str) -> str:
    """Read the solid, treating a missing field as a rectangle.

    Args:
        raw: One object mapping.
        kind: Object type. ``pump`` is legal only on a pump.
            ``garden-bed``, ``pot``, and ``thin-pots`` are legal only
            on a zone. ``trellis``, ``tree``, and ``shrub`` are legal
            on a plant or a zone.

    Returns:
        ``box``, ``cylinder``, ``rounded-cylinder``, ``pump``,
        ``garden-bed``, ``pot``, ``thin-pots``, ``trellis``, ``tree``,
        or ``shrub``.

    Raises:
        ValueError: The field is present and not one of those solids,
            or a finished solid is set on the wrong type.
    """
    if "shape" not in raw:
        return "box"
    value = raw.get("shape")
    if not isinstance(value, str) or value not in _SHAPES:
        raise ValueError("bad shape")
    owners = _SHAPE_OWNERS.get(value)
    if owners is not None and kind not in owners:
        raise ValueError("bad shape")
    return value


def _growth(shape: str, raw: Mapping[str, object]) -> str:
    """Read the growth stage of a trellis, a tree, or a shrub.

    Args:
        shape: Solid named on the block.
        raw: One object mapping. Another shape rejects the field. A
            missing field on a plant shape is ``full``.

    Returns:
        ``small``, ``mid``, or ``full``. Empty when the shape is not a
        trellis, a tree, or a shrub.

    Raises:
        ValueError: The field is present on the wrong shape, or the
            stage is not one of those three.
    """
    if shape not in _PLANT_SHAPES:
        if "growth" in raw:
            raise ValueError("bad shape")
        return ""
    if "growth" not in raw:
        return "full"
    value = raw.get("growth")
    if not isinstance(value, str) or value not in _GROWTH:
        raise ValueError("bad shape")
    return value


def _uprights(shape: str, raw: Mapping[str, object]) -> int:
    """Read how many poles a trellis draws.

    Args:
        shape: Solid named on the block.
        raw: One object mapping. Another shape rejects the field. A
            missing field on a trellis is 8.

    Returns:
        An integer from 2 to 16. Zero when the shape is not a trellis.

    Raises:
        ValueError: The field is present on the wrong shape, or the
            count is not an integer from 2 to 16.
    """
    if shape != "trellis":
        if "uprights" in raw:
            raise ValueError("bad shape")
        return 0
    if "uprights" not in raw:
        return 8
    value = raw.get("uprights")
    if isinstance(value, bool) or not isinstance(value, int) or value < 2 or value > 16:
        raise ValueError("bad shape")
    return value


def _pot_grid(shape: str, raw: Mapping[str, object]) -> tuple[int, int]:
    """Read the tray counts for a thin-pot set.

    Args:
        shape: Solid named on the block.
        raw: One object mapping. Another shape rejects either count.
            A missing count on a thin-pot set is 4 across and 3 rows.

    Returns:
        The across count and the row count. Both are zero when the
        shape is not ``thin-pots``.

    Raises:
        ValueError: A count is present on the wrong shape, or a
            thin-pot count is not an integer in range.
    """
    if shape != "thin-pots":
        if "pots_across" in raw or "pot_rows" in raw:
            raise ValueError("bad shape")
        return 0, 0
    return (
        _pot_count(raw, "pots_across", 4, _POTS_ACROSS),
        _pot_count(raw, "pot_rows", 3, _POT_ROWS),
    )


def _pot_count(raw: Mapping[str, object], key: str, default: int, high: int) -> int:
    """Read one thin-pot count.

    Args:
        raw: One object mapping.
        key: Field name.
        default: Value used when the field is absent.
        high: Largest allowed count.

    Returns:
        The count.

    Raises:
        ValueError: The field is present and is not an integer from 1 to ``high``.
    """
    if key not in raw:
        return default
    value = raw.get(key)
    if isinstance(value, bool) or not isinstance(value, int) or value < 1 or value > high:
        raise ValueError("bad shape")
    return value


def _profile(raw: Mapping[str, object]) -> SurfaceProfile:
    """Read the surface treatment, treating a missing field as flat.

    Args:
        raw: One object mapping.

    Returns:
        A flat face, a fence flute, a groove, or a cross.

    Raises:
        ValueError: The field is present and not one of those treatments,
            or a groove measurement is out of range.
    """
    if "profile" not in raw:
        return _FLAT
    value = raw.get("profile")
    if not isinstance(value, Mapping):
        raise ValueError("bad profile")
    kind = value.get("kind")
    if kind == "flat":
        return _FLAT
    if kind == "fence":
        flute = value.get("flute")
        if flute not in _FLUTES:
            raise ValueError("bad profile")
        return SurfaceProfile(kind="fence", flute=str(flute))
    if kind not in ("grooves", "cross"):
        raise ValueError("bad profile")
    form = value.get("form")
    if form not in _GROOVE_FORMS:
        raise ValueError("bad profile")
    depth = _unit(value.get("depth"), 0.01, 0.5)
    width = _unit(value.get("width"), 0.02, 2.0)
    spacing = _unit(value.get("spacing"), 0.04, 4.0)
    if spacing <= width:
        raise ValueError("bad profile")
    return SurfaceProfile(kind=str(kind), form=str(form), depth=depth, width=width, spacing=spacing)


def _unit(value: object, low: float, high: float) -> float:
    """Read one groove measurement.

    Args:
        value: Candidate number.
        low: Smallest allowed value.
        high: Largest allowed value.

    Returns:
        The number.

    Raises:
        ValueError: The value is not a finite number in range.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("bad profile")
    number = float(value)
    if not math.isfinite(number) or number < low or number > high:
        raise ValueError("bad profile")
    return number


def _text(value: object, limit: int, message: str) -> str:
    """Return a short non-empty string.

    Args:
        value: Candidate.
        limit: Maximum length.
        message: Error text.

    Returns:
        The string.

    Raises:
        ValueError: The value is not a string of the allowed length.
    """
    if not isinstance(value, str) or not 1 <= len(value) <= limit:
        raise ValueError(message)
    return value


def _vec(value: object, limited: bool) -> Vec3:
    """Snap one vector.

    Args:
        value: Mapping with ``x``, ``y``, and ``z``.
        limited: When true, each snapped component must be 1..64.

    Returns:
        Integer components.

    Raises:
        ValueError: A component is missing, not finite, or out of range.
    """
    if not isinstance(value, Mapping):
        raise ValueError("bad vector")
    snapped = Vec3(_snap(value.get("x")), _snap(value.get("y")), _snap(value.get("z")))
    if limited and any(component < 1 or component > 64 for component in (snapped.x, snapped.y, snapped.z)):
        raise ValueError("bad size")
    return snapped


def _snap(value: object) -> int:
    """Round one grid component to an integer.

    Args:
        value: A finite number. Booleans are rejected.

    Returns:
        The rounded integer.

    Raises:
        ValueError: The value is not a finite number.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("bad number")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("bad number")
    return int(round(value))


def _facing(value: object) -> int:
    """Accept a quarter turn.

    Args:
        value: 0, 90, 180, or 270. Other numbers are rejected.

    Returns:
        The facing.

    Raises:
        ValueError: The value is not one of those four.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("bad facing")
    if isinstance(value, float) and not value.is_integer():
        raise ValueError("bad facing")
    facing = int(value)
    if facing not in _FACINGS:
        raise ValueError("bad facing")
    return facing


def _sources(kind: object, raw: Mapping[str, object]) -> tuple[str, ...]:
    """Read the tanks a pump draws from.

    Args:
        kind: Object type.
        raw: Object mapping. A missing list means none.

    Returns:
        Tank ids in the stored order. Empty when the pump lists none.

    Raises:
        ValueError: A non-pump carries the field, or a pump list is not
            unique ids of 1..64 characters.
    """
    if "source_tank_ids" not in raw:
        return ()
    if kind != "pump":
        raise ValueError("source tanks on a non-pump")
    value = raw.get("source_tank_ids")
    if not isinstance(value, list):
        raise ValueError("bad_source")
    ids: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not 1 <= len(item) <= _MAX_ID:
            raise ValueError("bad_source")
        if item in seen:
            raise ValueError("bad_source")
        seen.add(item)
        ids.append(item)
    return tuple(ids)


def _require_known_tanks(objects: Sequence[SceneObject]) -> None:
    """Reject a source id that is not a tank in this document.

    Args:
        objects: Snapped objects.

    Raises:
        ValueError: A listed id is missing or is not a tank.
    """
    tanks = {item.id for item in objects if item.type == "tank"}
    for item in objects:
        for tank_id in item.source_tank_ids:
            if tank_id not in tanks:
                raise ValueError("bad_source")


def _calibration(
    kind: object,
    raw: Mapping[str, object],
) -> tuple[float | None, int | None, int | None]:
    """Read tank calibration, or reject it on other types.

    Args:
        kind: Object type.
        raw: Object mapping.

    Returns:
        Capacity, raw empty, and raw full. Missing tank fields are None.

    Raises:
        ValueError: A non-tank carries calibration, or a tank field is illegal.
    """
    present = [name for name in ("capacity_litres", "raw_empty", "raw_full") if name in raw]
    if kind != "tank":
        if present:
            raise ValueError("calibration on a non-tank")
        return None, None, None
    capacity = _capacity(raw.get("capacity_litres")) if "capacity_litres" in raw else None
    raw_empty = _raw_point(raw.get("raw_empty")) if "raw_empty" in raw else None
    raw_full = _raw_point(raw.get("raw_full")) if "raw_full" in raw else None
    return capacity, raw_empty, raw_full


def _zero_litres(kind: object, raw: Mapping[str, object]) -> float:
    """Read the tank zero offset, or reject it on other types.

    Args:
        kind: Object type.
        raw: Object mapping. A missing field means 0.

    Returns:
        The offset in litres. Zero is stored by omitting the field.

    Raises:
        ValueError: A non-tank carries the field, or the value is not a
            finite number or null.
    """
    if "zero_litres" not in raw:
        return 0.0
    if kind != "tank":
        raise ValueError("calibration on a non-tank")
    return _offset(raw.get("zero_litres"))


def _offset(value: object) -> float:
    """Accept a finite litre offset, including a negative one.

    Args:
        value: Number, or None. None means 0.

    Returns:
        The offset.

    Raises:
        ValueError: The value is not a finite number or null.
    """
    if value is None:
        return 0.0
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("bad zero")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("bad zero")
    return float(value)


def _capacity(value: object) -> float | None:
    """Accept a positive capacity or null.

    Args:
        value: Number, or None.

    Returns:
        The capacity.

    Raises:
        ValueError: The value is not a positive finite number or null.
    """
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("bad capacity")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("bad capacity")
    if value <= 0:
        raise ValueError("bad capacity")
    return float(value)


def _raw_point(value: object) -> int | None:
    """Accept an integer raw count or null.

    Args:
        value: Integer, or None.

    Returns:
        The raw count.

    Raises:
        ValueError: The value is not an integer or null.
    """
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("bad raw point")
    return value
