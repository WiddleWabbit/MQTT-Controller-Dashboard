"""Bindings from a yard object to one discovered channel or prefix.

A binding set is checked as a whole. An object may stay unbound. A row
that is present has to match the object type. This module does not open
a database.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.repeater import Discovery
from watering_dashboard.domain.subscriptions import valid_prefix
from watering_dashboard.domain.yard import SceneObject

_MODULE = {"sensor": "Sensor", "solenoid": "Solenoid", "pump": "Pump"}


class BindingError(Exception):
    """The proposed binding set is not legal.

    Args:
        code: Stable error name for the HTTP body.
    """

    def __init__(self, code: str) -> None:
        """Store the error name.

        Args:
            code: Stable error name.
        """
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Binding:
    """One object linked to hardware.

    Args:
        object_id: Yard object id.
        prefix: Registered controller prefix.
        slot: Motherboard slot, or None for a controller block.
        channel: 1-based channel, or None for a controller block.
            A pump channel is 1.
        kind: ``sensor``, ``solenoid``, ``pump``, or ``controller``.
    """

    object_id: str
    prefix: str
    slot: int | None
    channel: int | None
    kind: str


def validate_bindings(
    objects: Sequence[SceneObject],
    bindings: Sequence[Binding],
    discovery: Discovery,
    controllers: set[str],
) -> None:
    """Type-check the whole binding set.

    An unbound tank, zone, pump, or controller is allowed. A row that
    exists must be the kind that object can use. Decor, plant, and building
    objects cannot have a row. A slot that discovery has not seen is allowed.

    Args:
        objects: Yard objects the bindings point at.
        bindings: Every binding in the proposed set.
        discovery: Latest online module kinds. A slot that is not online
            does not reject.
        controllers: Registered prefixes.

    Returns:
        None.

    Raises:
        BindingError: A decor, plant, or building has a row, a row does not match
            its object, the prefix is unknown, an index is outside 1..4
            or 1..16, two objects share one channel, two controller
            blocks share one prefix, or the online module kind contradicts
            the row.
    """
    by_id = {item.id: item for item in objects}
    seen_objects: set[str] = set()
    channels: set[tuple[str, int, int]] = set()
    prefixes: set[str] = set()
    for binding in bindings:
        obj = by_id.get(binding.object_id)
        if obj is None:
            raise BindingError("unknown_object")
        if binding.object_id in seen_objects:
            raise BindingError("duplicate_object")
        seen_objects.add(binding.object_id)
        if not valid_prefix(binding.prefix) or binding.prefix not in controllers:
            raise BindingError("unknown_prefix")
        _check_shape(obj, binding)
        if binding.kind == "controller":
            if binding.prefix in prefixes:
                raise BindingError("duplicate_prefix")
            prefixes.add(binding.prefix)
            continue
        assert binding.slot is not None and binding.channel is not None
        key = (binding.prefix, binding.slot, binding.channel)
        if key in channels:
            raise BindingError("duplicate_channel")
        channels.add(key)
        seen = discovery.module_kind(binding.prefix, binding.slot)
        expected = _MODULE[binding.kind]
        if seen is not None and seen != expected:
            raise BindingError("contradictory_kind")


def release_orphan_channels(
    previous: Sequence[Binding],
    proposed: Sequence[Binding],
    desired: DesiredState,
) -> DesiredState:
    """Turn off channels that a rebind or unbind just abandoned.

    Args:
        previous: Bindings before the write.
        proposed: Bindings after the write.
        desired: Desired bits and manual holds.

    Returns:
        A copy of ``desired`` where every solenoid or pump channel whose
        object changed or disappeared is off and has no manual hold.
        A channel that gained an object keeps the bit it already had.
        The caller publishes a legal mask or pump ``off`` when the length
        can be formed.
    """
    result = desired.copy()
    proposed_owners = _owners(proposed)
    for key, object_id in _owners(previous).items():
        if proposed_owners.get(key) == object_id:
            continue
        kind, prefix, slot, channel = key
        if kind == "solenoid" and channel is not None:
            result.clear_solenoid(prefix, slot, channel)
        elif kind == "pump":
            result.clear_pump(prefix, slot)
    return result


def solenoid_kind_conflicts(
    bindings: Sequence[Binding],
    discovery: Discovery,
) -> set[tuple[str, int, int]]:
    """List solenoid channels whose slot is online as another module.

    Args:
        bindings: Stored bindings.
        discovery: Latest online module kinds.

    Returns:
        ``(prefix, slot, channel)`` triples. The repeater writes ``off``
        for each of them inside the full mask. An unseen slot is absent.
    """
    conflicts: set[tuple[str, int, int]] = set()
    for binding in bindings:
        if binding.kind != "solenoid" or binding.slot is None or binding.channel is None:
            continue
        seen = discovery.module_kind(binding.prefix, binding.slot)
        if seen is not None and seen != "Solenoid":
            conflicts.add((binding.prefix, binding.slot, binding.channel))
    return conflicts


def pump_kind_conflicts(
    bindings: Sequence[Binding],
    discovery: Discovery,
) -> set[tuple[str, int]]:
    """List pump slots whose slot is online as another module.

    Args:
        bindings: Stored bindings.
        discovery: Latest online module kinds.

    Returns:
        ``(prefix, slot)`` pairs whose heartbeat is ``off``.
    """
    conflicts: set[tuple[str, int]] = set()
    for binding in bindings:
        if binding.kind != "pump" or binding.slot is None:
            continue
        seen = discovery.module_kind(binding.prefix, binding.slot)
        if seen is not None and seen != "Pump":
            conflicts.add((binding.prefix, binding.slot))
    return conflicts


def binding_document(revision: int, items: Sequence[Binding]) -> dict:
    """Serialise a binding set.

    Args:
        revision: ``binding_set.revision``.
        items: Rows in stored order.

    Returns:
        ``revision`` and ``items``.
    """
    return {
        "revision": revision,
        "items": [
            {
                "object_id": item.object_id,
                "prefix": item.prefix,
                "slot": item.slot,
                "channel": item.channel,
                "kind": item.kind,
            }
            for item in items
        ],
    }


def bindings_from_items(items: object) -> list[Binding]:
    """Parse binding rows.

    Args:
        items: JSON list.

    Returns:
        The rows. Shape and discovery checks are ``validate_bindings``.

    Raises:
        BindingError: A row is not an object or a field has the wrong type.
            The code is ``bad_body``.
    """
    if not isinstance(items, list):
        raise BindingError("bad_body")
    parsed: list[Binding] = []
    for raw in items:
        if not isinstance(raw, dict):
            raise BindingError("bad_body")
        parsed.append(_binding(raw))
    return parsed


def binding_matches_object(obj: SceneObject, binding: Binding) -> bool:
    """Return whether one stored row still fits this object's type.

    Args:
        obj: Yard object after the layout edit.
        binding: Row stored for that object id.

    Returns:
        True when the kind and indexes fit. False for decor, plant,
        building, or a row that belongs to a different type.
    """
    try:
        _check_shape(obj, binding)
    except BindingError:
        return False
    return True


def _binding(raw: dict) -> Binding:
    """Parse one binding row.

    Args:
        raw: JSON object.

    Returns:
        The row.

    Raises:
        BindingError: A field has the wrong JSON type.
    """
    object_id = raw.get("object_id")
    prefix = raw.get("prefix")
    kind = raw.get("kind")
    if not isinstance(object_id, str) or not isinstance(prefix, str) or not isinstance(kind, str):
        raise BindingError("bad_body")
    return Binding(
        object_id=object_id,
        prefix=prefix,
        slot=_optional_int(raw.get("slot")),
        channel=_optional_int(raw.get("channel")),
        kind=kind,
    )


def _optional_int(value: object) -> int | None:
    """Accept an integer or null.

    Args:
        value: JSON value.

    Returns:
        The integer, or None.

    Raises:
        BindingError: The value is a boolean, a string, or a float.
    """
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise BindingError("bad_body")
    return value


def _check_shape(obj: SceneObject, binding: Binding) -> None:
    """Reject a row whose kind or indexes do not fit the object.

    Args:
        obj: Yard object.
        binding: Proposed row for that object.

    Raises:
        BindingError: The row is the wrong shape.
    """
    if obj.type in ("decor", "plant", "building"):
        raise BindingError("binding_type")
    if obj.type == "controller":
        if binding.kind != "controller" or binding.slot is not None or binding.channel is not None:
            raise BindingError("binding_type")
        return
    expected = {"tank": "sensor", "zone": "solenoid", "pump": "pump"}[obj.type]
    if binding.kind != expected or binding.slot is None or binding.channel is None:
        raise BindingError("binding_type")
    if binding.slot < 1 or binding.slot > 4:
        raise BindingError("bad_index")
    if binding.kind == "pump":
        if binding.channel != 1:
            raise BindingError("bad_index")
        return
    if binding.channel < 1 or binding.channel > 16:
        raise BindingError("bad_index")


def _owners(
    bindings: Sequence[Binding],
) -> dict[tuple[str, str, int, int | None], str]:
    """Map a hardware channel to the object bound to it.

    Args:
        bindings: Binding rows.

    Returns:
        Keys are kind, prefix, slot, and channel. Controller rows are
        omitted. The value is the object id.
    """
    owners: dict[tuple[str, str, int, int | None], str] = {}
    for binding in bindings:
        if binding.kind == "solenoid" and binding.slot is not None and binding.channel is not None:
            owners[("solenoid", binding.prefix, binding.slot, binding.channel)] = binding.object_id
        elif binding.kind == "pump" and binding.slot is not None:
            owners[("pump", binding.prefix, binding.slot, None)] = binding.object_id
    return owners
