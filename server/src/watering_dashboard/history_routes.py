"""History reads. Writes happen when a report arrives, not from this route."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

from watering_dashboard.domain.bindings import Binding
from watering_dashboard.domain.calibration import tank_level
from watering_dashboard.domain.codec import parse_sensor_payload
from watering_dashboard.domain.history import SamplePoint, on_seconds, points_for_read
from watering_dashboard.domain.yard import SceneObject, YardLayout
from watering_dashboard.persistence.repository import Repository


def install_history_routes(app: FastAPI, repository: Repository) -> None:
    """Register the history read.

    Args:
        app: FastAPI application. The yard copy lives on ``app.state.yard``.
        repository: Open repository. Used on the event-loop thread.
    """
    if getattr(app.state, "history_installed", False):
        return
    app.state.history_installed = True

    @app.get("/api/history")
    async def get_history(
        object_id: str = "",
        range_from: str = Query(default="", alias="from"),
        range_to: str = Query(default="", alias="to"),
    ) -> JSONResponse:
        """Return one object's samples for a window.

        Args:
            object_id: Yard object id.
            range_from: Inclusive start, timezone-aware ISO.
            range_to: Exclusive end, timezone-aware ISO.

        Returns:
            200 with points. 400 when the window is not two instants with
            the end after the start. 404 when the object is unknown.
        """
        try:
            start = _instant(range_from)
            end = _instant(range_to)
        except ValueError:
            return JSONResponse({"error": "bad_query"}, status_code=400)
        if end <= start:
            return JSONResponse({"error": "bad_query"}, status_code=400)
        layout, items = _yard(app)
        obj = next((item for item in layout.objects if item.id == object_id), None)
        if obj is None:
            return JSONResponse({"error": "not_found"}, status_code=404)
        binding = next((item for item in items if item.object_id == object_id), None)
        key = None if binding is None else _series_key(obj, binding)
        if key is None:
            raw: list[SamplePoint] = []
            earlier = None
        else:
            raw = repository.samples_between(*key, start, end)
            earlier = repository.sample_before(*key, start)
        plotted = points_for_read(raw, start, end)
        seconds = on_seconds(raw, earlier, start, end) if obj.type in ("zone", "pump") else None
        return JSONResponse(
            {
                "object_id": obj.id,
                "kind": obj.type,
                "from": start.isoformat(),
                "to": end.isoformat(),
                "on_seconds": seconds,
                "points": [_point_document(point, obj) for point in plotted],
            }
        )


def _instant(text: str) -> datetime:
    """Parse a timezone-aware ISO instant.

    Args:
        text: ``from`` or ``to`` query value. A trailing ``Z`` is UTC.

    Returns:
        An aware UTC datetime.

    Raises:
        ValueError: The text is empty, naive, or not an instant.
    """
    if text == "":
        raise ValueError("instant")
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        raise ValueError("instant")
    return parsed.astimezone(timezone.utc)


def _yard(app: FastAPI) -> tuple[YardLayout, list[Binding]]:
    """Read the in-memory yard.

    Args:
        app: Application whose ``state.yard`` was filled at startup.

    Returns:
        The layout and the binding rows. A missing layout is empty.
    """
    yard = app.state.yard
    layout = yard.get("layout")
    items = yard.get("items")
    if not isinstance(layout, YardLayout):
        layout = YardLayout(revision=0, objects=())
    if not isinstance(items, list):
        items = []
    return layout, items


def _series_key(
    obj: SceneObject,
    binding: Binding,
) -> tuple[str, int, str, int | None] | None:
    """Map a linked object to the series that records it.

    Args:
        obj: Yard object.
        binding: Its hardware link.

    Returns:
        Prefix, slot, kind, and channel. A pump series has no channel.
        None when the link cannot feed this object.
    """
    if binding.slot is None:
        return None
    if obj.type == "tank" and binding.kind == "sensor" and binding.channel is not None:
        return (binding.prefix, binding.slot, "sensor", binding.channel)
    if obj.type == "zone" and binding.kind == "solenoid" and binding.channel is not None:
        return (binding.prefix, binding.slot, "solenoid", binding.channel)
    if obj.type == "pump" and binding.kind == "pump":
        return (binding.prefix, binding.slot, "pump", None)
    return None


def _point_document(point: SamplePoint, obj: SceneObject) -> dict:
    """Shape one plotted point, with litres for a tank.

    Args:
        point: Stored sample.
        obj: The object being read. Calibration is the tank's current one.

    Returns:
        ``received_at``, ``payload``, ``litres``, and ``fill_fraction``.
        Non-tanks and samples with no level use null for the two numbers.
    """
    litres = None
    fill = None
    if obj.type == "tank":
        sample = parse_sensor_payload(point.payload)
        if sample is not None:
            level = tank_level(
                sample.value,
                sample.status,
                obj.capacity_litres,
                obj.raw_empty,
                obj.raw_full,
                obj.zero_litres,
            )
            litres = level.litres
            fill = None if level.litres is None else level.fill_fraction
    return {
        "received_at": point.received_at.isoformat(),
        "payload": point.payload,
        "litres": litres,
        "fill_fraction": fill,
    }
