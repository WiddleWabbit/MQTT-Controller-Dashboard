"""Yard reads, the layout editor save, and the binding dropdown write.

A logged-in operator replaces the yard with ``PUT /api/layout`` and
attaches a discovered channel with ``PUT /api/bindings``. Removing an
object a schedule still names is 409 ``schedule_ref`` and writes nothing.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import datetime

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from watering_dashboard.auth import Accounts
from watering_dashboard.domain.calibration import zero_offset
from watering_dashboard.domain.codec import parse_sensor_payload
from watering_dashboard.domain.bindings import (
    BindingError,
    binding_document,
    binding_matches_object,
    bindings_from_items,
    pump_kind_conflicts,
    release_orphan_channels,
    solenoid_kind_conflicts,
    validate_bindings,
)
from watering_dashboard.domain.desired import DesiredState
from watering_dashboard.domain.repeater import (
    Discovery,
    pump_heartbeats_due,
    solenoid_masks_due,
)
from watering_dashboard.domain.yard import (
    RevisionConflict,
    YardLayout,
    layout_delete_conflicts,
    layout_document,
    layout_from_document,
    save_layout,
)
from watering_dashboard.persistence.repository import (
    PumpDesiredRow,
    Repository,
    SolenoidDesiredRow,
)
from watering_dashboard.write_routes import Publisher


def install_yard_routes(
    app: FastAPI,
    accounts: Accounts,
    desired: DesiredState,
    discovery: Discovery,
    repository: Repository,
    publisher: Publisher,
    clock_now: Callable[[], datetime],
    document: Callable[[], dict],
    notify: Callable[[], None],
) -> None:
    """Attach bootstrap, layout, and binding routes.

    Args:
        app: Application that already serves the watch API.
        accounts: Session lookup.
        desired: In-memory holds. A rebind clears an abandoned channel here
            after the database commit.
        discovery: Online module kinds.
        repository: Layout and binding rows.
        publisher: Hands a legal mask to MQTT.
        clock_now: UTC clock.
        document: Current live snapshot, including tank levels.
        notify: Wakes open sockets.
    """
    if getattr(app.state, "yard_installed", False):
        return
    app.state.yard_installed = True

    def _authorized(request: Request) -> bool:
        """Return whether the session cookie is live.

        Args:
            request: Current request.

        Returns:
            True when ``wd_session`` matches an unexpired row.
        """
        return accounts.authenticated(request.cookies.get("wd_session"), clock_now())

    @app.get("/api/bootstrap")
    def get_bootstrap() -> dict:
        """Return the yard, the bindings, the site, and the live snapshot.

        Returns:
            The first-paint document. Site coordinates stay empty until
            the site slice. The yard is the copy kept in memory.
        """
        layout, revision, items = _cached(app)
        site = app.state.plan["site"]
        return {
            "layout": layout_document(layout),
            "bindings": binding_document(revision, items),
            "site": {
                "timezone": site.timezone,
                "latitude": site.latitude,
                "longitude": site.longitude,
            },
            "live": document(),
        }

    @app.get("/api/layout")
    def get_layout() -> dict:
        """Return the yard document.

        Returns:
            ``revision`` and ``objects``.
        """
        layout, _revision, _items = _cached(app)
        return layout_document(layout)

    @app.get("/api/bindings")
    def get_bindings() -> dict:
        """Return every binding and the one shared revision.

        Returns:
            ``revision`` and ``items``.
        """
        _layout, revision, items = _cached(app)
        return binding_document(revision, items)

    @app.put("/api/bindings")
    async def put_bindings(request: Request) -> Response:
        """Replace the binding set.

        Args:
            request: JSON ``revision`` and ``items``.

        Returns:
            204 when the rows are stored, 409 when the revision is stale,
            400 when a row is illegal, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        body = await _object(request)
        if body is None or isinstance(body.get("revision"), bool) or not isinstance(body.get("revision"), int):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        try:
            proposed = bindings_from_items(body.get("items"))
        except BindingError:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        layout = repository.load_layout()
        try:
            validate_bindings(
                layout.objects,
                proposed,
                discovery,
                set(repository.controllers()),
            )
        except BindingError as exc:
            return JSONResponse({"error": exc.code}, status_code=400)
        revision = int(body["revision"])
        current_revision, previous = repository.load_bindings()
        if revision != current_revision:
            return _conflict(current_revision, previous)
        released = release_orphan_channels(previous, proposed, desired)
        solenoids, pumps = _changed_rows(desired, released)
        if not repository.replace_bindings(revision, proposed, solenoids, pumps):
            latest_revision, latest = repository.load_bindings()
            return _conflict(latest_revision, latest)
        desired.adopt(released)
        app.state.refresh_yard()
        _publish_abandoned(previous, proposed)
        notify()
        return Response(status_code=204)

    @app.post("/api/tanks/{object_id}/zero")
    async def zero_tank(object_id: str, request: Request) -> Response:
        """Set this tank's zero so the current reading shows 0 L.

        Args:
            object_id: Tank id.
            request: The body is ignored.

        Returns:
            204 when ``zero_litres`` is the unclamped calibrated litres.
            409 ``no_level`` when there is no connected calibrated reading.
            404 when the id is missing or is not a tank. 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        current = repository.load_layout()
        tank = next(
            (item for item in current.objects if item.id == object_id and item.type == "tank"),
            None,
        )
        if tank is None:
            return JSONResponse({"error": "not_found"}, status_code=404)
        _binding_revision, bindings = repository.load_bindings()
        binding = next(
            (item for item in bindings if item.object_id == object_id and item.kind == "sensor"),
            None,
        )
        payload = _linked_sensor_payload(document(), binding)
        sample = parse_sensor_payload(payload) if payload is not None else None
        offset = None
        if sample is not None:
            offset = zero_offset(
                sample.value,
                sample.status,
                tank.capacity_litres,
                tank.raw_empty,
                tank.raw_full,
            )
        if offset is None:
            return JSONResponse({"error": "no_level"}, status_code=409)
        proposed = YardLayout(
            revision=current.revision,
            objects=tuple(
                replace(item, zero_litres=offset) if item.id == object_id else item
                for item in current.objects
            ),
            north=current.north,
        )
        try:
            saved = save_layout(current, proposed)
        except RevisionConflict as exc:
            return _layout_conflict(exc.current)
        except ValueError:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        if not repository.replace_layout(current.revision, saved, [], [], []):
            return _layout_conflict(repository.load_layout())
        app.state.refresh_yard()
        notify()
        return Response(status_code=204)

    @app.put("/api/layout")
    async def put_layout(request: Request) -> Response:
        """Replace the yard document.

        Args:
            request: JSON ``revision``, optional ``north``, and ``objects``.

        Returns:
            204 when the document is stored. 409 ``revision_conflict``
            carries the document still stored. 400 when the document is
            illegal. 401 when logged out. A removed zone or pump, or a
            block changed to a type that cannot keep its binding, drops
            that row and stores the channel off in the same transaction.
            Removing an object a schedule still names is 409
            ``schedule_ref`` and does not write.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        body = await _object(request)
        if body is None:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        try:
            proposed = layout_from_document(body)
            current = repository.load_layout()
            saved = save_layout(current, proposed)
        except RevisionConflict as exc:
            return _layout_conflict(exc.current)
        except ValueError:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        kept_ids = {item.id for item in saved.objects}
        removed = [item.id for item in current.objects if item.id not in kept_ids]
        conflicts = layout_delete_conflicts(removed, repository.schedule_refs())
        if conflicts:
            schedule_ids: list[str] = []
            for conflict in conflicts:
                for schedule_id in conflict.schedule_ids:
                    if schedule_id not in schedule_ids:
                        schedule_ids.append(schedule_id)
            return JSONResponse(
                {"error": "schedule_ref", "schedule_ids": schedule_ids},
                status_code=409,
            )
        _binding_revision, previous = repository.load_bindings()
        saved_by_id = {item.id: item for item in saved.objects}
        kept = []
        retyped = []
        for item in previous:
            obj = saved_by_id.get(item.object_id)
            if obj is None:
                continue
            if binding_matches_object(obj, item):
                kept.append(item)
            else:
                retyped.append(item.object_id)
        released = release_orphan_channels(previous, kept, desired)
        solenoids, pumps = _changed_rows(desired, released)
        if not repository.replace_layout(
            current.revision, saved, [*removed, *retyped], solenoids, pumps
        ):
            return _layout_conflict(repository.load_layout())
        desired.adopt(released)
        app.state.refresh_yard()
        _publish_abandoned(previous, kept)
        notify()
        return Response(status_code=204)

    def _publish_abandoned(previous: list, proposed: list) -> None:
        """Publish the mask or pump off for a channel that lost its object.

        Args:
            previous: Bindings before the write.
            proposed: Bindings after the write.
        """
        owners_before = _channel_owners(previous)
        owners_after = _channel_owners(proposed)
        changed_solenoid_slots: set[tuple[str, int]] = set()
        changed_pumps: set[tuple[str, int]] = set()
        for key, object_id in owners_before.items():
            if owners_after.get(key) == object_id:
                continue
            kind, prefix, slot, _channel = key
            if kind == "solenoid":
                changed_solenoid_slots.add((prefix, slot))
            elif kind == "pump":
                changed_pumps.add((prefix, slot))
        outbounds = []
        if changed_solenoid_slots:
            for item in solenoid_masks_due(
                discovery,
                desired.solenoid_bits(),
                solenoid_kind_conflicts(proposed, discovery),
                clock_now(),
            ):
                prefix = item.topic[: -len("/solenoids")]
                slot = int(item.payload.split(" ", 1)[0])
                if (prefix, slot) in changed_solenoid_slots:
                    outbounds.append(item)
        if changed_pumps:
            for item in pump_heartbeats_due(
                discovery,
                desired.pump_bits(),
                desired.suppress_auto_on(),
                pump_kind_conflicts(proposed, discovery),
            ):
                prefix = item.topic[: -len("/pump")]
                slot = int(item.payload.split(" ", 1)[0])
                if (prefix, slot) in changed_pumps:
                    outbounds.append(item)
        if outbounds:
            publisher.submit(outbounds)


def _cached(app: FastAPI) -> tuple:
    """Return the in-memory yard.

    Args:
        app: Application whose lifespan copied the tables.

    Returns:
        The layout, the binding revision, and the binding rows.

    Raises:
        RuntimeError: Startup has not loaded the yard yet.
    """
    yard = app.state.yard
    layout = yard.get("layout")
    items = yard.get("items")
    if layout is None or not isinstance(items, list):
        raise RuntimeError("yard is not loaded")
    return layout, int(yard["revision"]), items


def _linked_sensor_payload(snapshot: dict, binding: object) -> str | None:
    """Return the reported payload for one sensor binding.

    Args:
        snapshot: Live document. ``reported`` is the channel list.
        binding: A sensor binding, or None.

    Returns:
        The payload text, or None when the tank is unbound or the
        channel has not reported.
    """
    prefix = getattr(binding, "prefix", None)
    slot = getattr(binding, "slot", None)
    channel = getattr(binding, "channel", None)
    if not isinstance(prefix, str) or slot is None:
        return None
    reported = snapshot.get("reported")
    if not isinstance(reported, list):
        return None
    for row in reported:
        if not isinstance(row, dict):
            continue
        if (
            row.get("kind") == "sensor"
            and row.get("prefix") == prefix
            and row.get("slot") == slot
            and row.get("channel") == channel
        ):
            payload = row.get("payload")
            if isinstance(payload, str):
                return payload
    return None


def _layout_conflict(layout: YardLayout) -> JSONResponse:
    """Build the stale-layout response.

    Args:
        layout: Document still stored.

    Returns:
        409 ``revision_conflict`` with that document.
    """
    return JSONResponse(
        {
            "error": "revision_conflict",
            "revision": layout.revision,
            "layout": layout_document(layout),
        },
        status_code=409,
    )


def _conflict(revision: int, items: list) -> JSONResponse:
    """Build the stale-binding response.

    Args:
        revision: Revision still stored.
        items: Rows still stored.

    Returns:
        409 ``binding_revision_conflict``.
    """
    return JSONResponse(
        {
            "error": "binding_revision_conflict",
            "revision": revision,
            "bindings": binding_document(revision, items),
        },
        status_code=409,
    )


def _changed_rows(
    before: DesiredState,
    after: DesiredState,
) -> tuple[list[SolenoidDesiredRow], list[PumpDesiredRow]]:
    """List desired rows a rebind changed.

    Args:
        before: Desired bits before the release.
        after: Desired bits after the release.

    Returns:
        Solenoid and pump rows to write in the binding transaction.
    """
    previous = {
        (row["kind"], row["prefix"], row["slot"], row["channel"]): row
        for row in before.snapshot_rows()
    }
    solenoids: list[SolenoidDesiredRow] = []
    pumps: list[PumpDesiredRow] = []
    for row in after.snapshot_rows():
        key = (row["kind"], row["prefix"], row["slot"], row["channel"])
        if previous.get(key) == row:
            continue
        if row["kind"] == "solenoid":
            stored = after.solenoid_row(row["prefix"], row["slot"], row["channel"])
            if stored is None:
                continue
            solenoids.append(
                SolenoidDesiredRow(
                    prefix=row["prefix"],
                    slot=row["slot"],
                    channel=row["channel"],
                    on=stored.on,
                    manual_hold=stored.manual_hold,
                    updated_at=stored.updated_at,
                )
            )
        elif row["kind"] == "pump":
            stored_pump = after.pump_row(row["prefix"], row["slot"])
            if stored_pump is None:
                continue
            pumps.append(
                PumpDesiredRow(
                    prefix=row["prefix"],
                    slot=row["slot"],
                    on=stored_pump.on,
                    manual_hold=stored_pump.manual_hold,
                    suppress_auto_on=stored_pump.suppress_auto_on,
                    updated_at=stored_pump.updated_at,
                )
            )
    return solenoids, pumps


def _channel_owners(items: list) -> dict[tuple[str, str, int, int | None], str]:
    """Map a solenoid or pump channel to its object id.

    Args:
        items: Binding rows.

    Returns:
        Keys of kind, prefix, slot, and channel.
    """
    owners: dict[tuple[str, str, int, int | None], str] = {}
    for item in items:
        if item.kind == "solenoid" and item.slot is not None and item.channel is not None:
            owners[("solenoid", item.prefix, item.slot, item.channel)] = item.object_id
        elif item.kind == "pump" and item.slot is not None:
            owners[("pump", item.prefix, item.slot, None)] = item.object_id
    return owners


async def _object(request: Request) -> dict | None:
    """Read a JSON object body.

    Args:
        request: Current request.

    Returns:
        The object, or None when the body is not a JSON object.
    """
    try:
        body = await request.json()
    except Exception:
        return None
    if not isinstance(body, dict):
        return None
    return body
