"""Setup, login, and the command routes.

Reads stay in ``api.py``. These routes are added to that application.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Protocol

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from watering_dashboard.auth import Accounts
from watering_dashboard.command_service import CommandOutcome
from watering_dashboard.command_service import (
    command_pump,
    command_sensor,
    command_sensor_read,
    command_zone,
)
from watering_dashboard.domain.bindings import pump_kind_conflicts, solenoid_kind_conflicts
from watering_dashboard.domain.desired import ChannelId, DesiredState, parse_pump_id, parse_zone_id
from watering_dashboard.domain.live import LiveState
from watering_dashboard.domain.repeater import Discovery
from watering_dashboard.domain.subscriptions import controller_name, valid_prefix
from watering_dashboard.persistence.repository import MqttLogRow, Repository

_MAX_AGE = 30 * 24 * 60 * 60


class PasswordCheck(Protocol):
    """Hash and verify an operator password."""

    def hash(self, password: str) -> str:
        """Hash a password.

        Args:
            password: Operator password.

        Returns:
            Encoded hash.
        """

    def verify(self, stored: str, password: str) -> bool:
        """Check a password.

        Args:
            stored: Encoded hash.
            password: Presented password.

        Returns:
            True when the password matches.
        """


class Publisher(Protocol):
    """What a command route needs from the MQTT thread or a test fake."""

    def submit(self, outbounds: list) -> None:
        """Queue command publishes.

        Args:
            outbounds: QoS-1 retain-false messages.
        """

    def subscribe_prefix(self, prefix: str) -> None:
        """Subscribe to one more controller.

        Args:
            prefix: Controller topic prefix.
        """

    def unsubscribe_prefix(self, prefix: str) -> None:
        """Drop one controller's status subscription.

        Args:
            prefix: Controller topic prefix.
        """


def install_write_routes(
    app: FastAPI,
    accounts: Accounts,
    hasher: PasswordCheck,
    delay: Callable[[float], Awaitable[None]],
    desired: DesiredState,
    discovery: Discovery,
    repository: Repository,
    publisher: Publisher,
    live: LiveState,
    clock_now: Callable[[], datetime],
    cookie_secure: bool,
    notify: Callable[[], None],
    reapply: Callable[[ChannelId], CommandOutcome],
    refresh_names: Callable[[], None],
) -> None:
    """Attach setup, session, controller, and command routes.

    Args:
        reapply: Clear one manual hold and publish the schedule result.
            ``state`` ``schedule`` uses this instead of a new hold.
        refresh_names: Copy display names into the live document.
    """
    if getattr(app.state, "writes_installed", False):
        return
    app.state.writes_installed = True

    def _secure(request: Request) -> bool:
        """Return whether the session cookie should set ``Secure``.

        Args:
            request: Current request.

        Returns:
            True on HTTPS or when the config forces it.
        """
        return cookie_secure or request.url.scheme == "https"

    def _authorized(request: Request) -> bool:
        """Return whether the session cookie is live.

        Args:
            request: Current request.

        Returns:
            True when ``wd_session`` matches an unexpired row.
        """
        return accounts.authenticated(request.cookies.get("wd_session"), clock_now())

    def _kind_conflicts() -> tuple[set[tuple[str, int, int]], set[tuple[str, int]]]:
        """Read binding rows that no longer match the online module.

        Returns:
            Solenoid channels forced off, and pump slots forced off.
        """
        _revision, items = repository.load_bindings()
        return solenoid_kind_conflicts(items, discovery), pump_kind_conflicts(items, discovery)

    @app.get("/api/session")
    async def get_session(request: Request) -> dict:
        """Report whether this browser has a live session.

        Args:
            request: Current request.

        Returns:
            ``authenticated`` and ``setup_required``. The second is true
            while the operator table is empty.
        """
        return {
            "authenticated": _authorized(request),
            "setup_required": accounts.password_hash() is None,
        }

    @app.post("/api/setup")
    async def setup(request: Request) -> Response:
        """Create the operator account once.

        Args:
            request: JSON ``password`` and optional ``setup_token``.

        Returns:
            201 and a session cookie, or a refusal with no row and no cookie.
        """
        body = await _object(request)
        if body is None:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        password = body.get("password")
        if not isinstance(password, str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        supplied = body.get("setup_token")
        if supplied is not None and not isinstance(supplied, str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        host = request.client.host if request.client is not None else None
        refusal = accounts.begin_setup(password, supplied, host)
        if refusal is not None:
            return JSONResponse({"error": refusal.error}, status_code=refusal.status)
        password_hash = await asyncio.to_thread(hasher.hash, password)
        created = accounts.finish_setup(password_hash, clock_now())
        if created.session_token is None:
            return JSONResponse({"error": created.error}, status_code=created.status)
        response = Response(status_code=201)
        _set_cookie(response, created.session_token, _secure(request))
        return response

    @app.post("/api/login")
    async def login(request: Request) -> Response:
        """Open a session.

        Args:
            request: JSON ``password``.

        Returns:
            204 and a cookie, 401 for a wrong password, or 409 when setup
            has not been done.
        """
        body = await _object(request)
        if body is None or not isinstance(body.get("password"), str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        stored = accounts.password_hash()
        if stored is None:
            return JSONResponse({"error": "setup_required"}, status_code=409)
        if accounts.throttle.must_wait():
            await delay(2)
        password_ok = await asyncio.to_thread(hasher.verify, stored, body["password"])
        if not password_ok:
            accounts.throttle.fail()
            return JSONResponse({"error": "login_failed"}, status_code=401)
        accounts.throttle.succeed()
        opened = accounts.open_login(clock_now())
        if opened.session_token is None:
            return JSONResponse({"error": opened.error}, status_code=opened.status)
        response = Response(status_code=204)
        _set_cookie(response, opened.session_token, _secure(request))
        return response

    @app.post("/api/logout")
    async def logout(request: Request) -> Response:
        """Delete this session.

        Args:
            request: Current request.

        Returns:
            204, or 401 when the cookie is missing or expired.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        accounts.logout(request.cookies.get("wd_session"))
        response = Response(status_code=204)
        response.delete_cookie("wd_session", path="/")
        return response

    @app.post("/api/controllers")
    async def add_controller(request: Request) -> Response:
        """Register a prefix and subscribe to its status topics.

        Args:
            request: JSON ``prefix`` and optional ``name``. When the name
                is omitted, the prefix is the display name.

        Returns:
            204, 400 when the pattern or the name fails, 409 when the
            prefix already exists, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        body = await _object(request)
        if body is None or not isinstance(body.get("prefix"), str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        prefix = body["prefix"]
        if not valid_prefix(prefix):
            return JSONResponse({"error": "bad_prefix"}, status_code=400)
        raw_name = body.get("name", prefix)
        if not isinstance(raw_name, str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        label = controller_name(raw_name)
        if label is None:
            return JSONResponse({"error": "bad_name"}, status_code=400)
        if not repository.add_controller(prefix, clock_now(), label):
            return JSONResponse({"error": "prefix_exists"}, status_code=409)
        live.add_prefix(prefix)
        discovery.add_prefix(prefix)
        publisher.subscribe_prefix(prefix)
        refresh_names()
        notify()
        return Response(status_code=204)

    @app.patch("/api/controllers/{prefix}")
    async def rename_controller(prefix: str, request: Request) -> Response:
        """Replace the display name. The MQTT prefix stays.

        Args:
            prefix: Controller topic prefix.
            request: JSON ``name``.

        Returns:
            204, 400 when the name is blank or too long, 404 when the
            prefix is unknown, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        body = await _object(request)
        if body is None or not isinstance(body.get("name"), str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        label = controller_name(body["name"])
        if label is None:
            return JSONResponse({"error": "bad_name"}, status_code=400)
        if not repository.rename_controller(prefix, label):
            return JSONResponse({"error": "not_found"}, status_code=404)
        refresh_names()
        notify()
        return Response(status_code=204)

    @app.get("/api/controllers/{prefix}/slots/{slot}/log")
    async def slot_log(prefix: str, slot: int) -> JSONResponse:
        """Return one bay's MQTT lines, newest first.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot, 1..4.

        Returns:
            200 with at most 200 messages. 400 when the slot is outside
            1..4. 404 when the prefix is not registered. No login.
        """
        if slot < 1 or slot > 4:
            return JSONResponse({"error": "bad_slot"}, status_code=400)
        if prefix not in repository.controllers():
            return JSONResponse({"error": "not_found"}, status_code=404)
        rows = repository.mqtt_log(prefix, slot)
        return JSONResponse({"messages": [_log_document(row) for row in rows]})

    @app.get("/api/controllers/{prefix}/log")
    async def controller_log(prefix: str, request: Request) -> JSONResponse:
        """Return one controller's MQTT lines, newest first.

        Args:
            prefix: Controller topic prefix.
            request: Current request. ``slot`` is optional and is 1..4.

        Returns:
            200 with at most 200 messages. Without ``slot``, the lines
            come from every bay and from the controller topic. With
            ``slot``, only that bay. 400 ``bad_slot`` when ``slot`` is
            present and not 1..4. 404 when the prefix is not registered.
            No login.
        """
        raw = request.query_params.get("slot")
        slot: int | None = None
        if raw is not None:
            if raw not in {"1", "2", "3", "4"}:
                return JSONResponse({"error": "bad_slot"}, status_code=400)
            slot = int(raw)
        if prefix not in repository.controllers():
            return JSONResponse({"error": "not_found"}, status_code=404)
        rows = repository.mqtt_log_for_prefix(prefix, slot)
        return JSONResponse({"messages": [_log_document(row) for row in rows]})

    @app.get("/api/objects/{object_id}/log")
    async def object_log(object_id: str) -> JSONResponse:
        """Return MQTT lines that named one yard object, newest first.

        Args:
            object_id: Yard object id.

        Returns:
            200 with at most 200 messages. 404 when the object is not in
            the current layout. No login. A pump that moved slots keeps
            both, because each line stored the object id then.
        """
        layout = repository.load_layout()
        if not any(item.id == object_id for item in layout.objects):
            return JSONResponse({"error": "not_found"}, status_code=404)
        rows = repository.mqtt_log_for_object(object_id)
        return JSONResponse({"messages": [_log_document(row) for row in rows]})

    @app.delete("/api/controllers/{prefix}")
    async def delete_controller(prefix: str, request: Request) -> Response:
        """Unregister a prefix and unsubscribe.

        Args:
            prefix: Controller topic prefix.
            request: Current request.

        Returns:
            204, 404 when the prefix is unknown, 409 when a binding still
            names it, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        if repository.prefix_is_bound(prefix):
            return JSONResponse({"error": "binding"}, status_code=409)
        if not repository.delete_controller(prefix):
            return JSONResponse({"error": "not_found"}, status_code=404)
        live.remove_prefix(prefix)
        discovery.drop_prefix(prefix)
        desired.drop_prefix(prefix)
        publisher.unsubscribe_prefix(prefix)
        refresh_names()
        notify()
        return Response(status_code=204)

    @app.post("/api/zones/{zone_id}/command")
    async def zone_command(zone_id: str, request: Request) -> Response:
        """Hold a solenoid on or off, or reset a fault.

        Args:
            zone_id: ``prefix:slot:channel`` until yard objects exist.
            request: JSON ``state``.

        Returns:
            204 when a publish was handed to the publisher, 202 when an
            on or off was stored but the mask is not legal, 409 when On
            meets a fault or Reset is not in fault, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        parsed = parse_zone_id(zone_id)
        if parsed is None or parsed[0] not in repository.controllers():
            return JSONResponse({"error": "not_found"}, status_code=404)
        body = await _object(request)
        if body is None or not isinstance(body.get("state"), str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        prefix, slot, channel = parsed
        if body["state"] == "schedule":
            outcome = reapply(ChannelId(prefix, slot, "solenoid", channel))
            return _finish_command(outcome, prefix, slot, channel, None)
        solenoid_conflicts, _pump_conflicts = _kind_conflicts()
        outcome = command_zone(
            desired,
            discovery,
            prefix,
            slot,
            channel,
            body["state"],
            clock_now(),
            solenoid_conflicts,
        )
        return _finish_command(outcome, prefix, slot, channel, None)

    @app.post("/api/pumps/{pump_id}/command")
    async def pump_command(pump_id: str, request: Request) -> Response:
        """Hold a pump, or reset a fault.

        Args:
            pump_id: ``prefix:slot`` until yard objects exist.
            request: JSON ``state``.

        Returns:
            204 when publishes were handed over, 409 when On meets a fault
            or Reset is not in fault, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        parsed = parse_pump_id(pump_id)
        if parsed is None or parsed[0] not in repository.controllers():
            return JSONResponse({"error": "not_found"}, status_code=404)
        body = await _object(request)
        if body is None or not isinstance(body.get("state"), str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        prefix, slot = parsed
        if body["state"] == "schedule":
            outcome = reapply(ChannelId(prefix, slot, "pump"))
            return _finish_command(outcome, prefix, slot, None, slot)
        _solenoid_conflicts, pump_conflicts = _kind_conflicts()
        outcome = command_pump(
            desired,
            discovery,
            prefix,
            slot,
            body["state"],
            clock_now(),
            pump_conflicts,
        )
        return _finish_command(outcome, prefix, slot, None, slot)

    @app.post("/api/sensors/{sensor_id}/command")
    async def sensor_command(sensor_id: str, request: Request) -> Response:
        """Turn one sensor input on or off, or reset a fault.

        Args:
            sensor_id: ``prefix:slot:channel``.
            request: JSON ``state`` of ``on``, ``off``, or ``reset``.

        Returns:
            204 when a publish was handed over, 202 when an on or off was
            stored but the module is not online, 409 when On meets a fault
            or Reset is not in fault, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        parsed = parse_zone_id(sensor_id)
        if parsed is None or parsed[0] not in repository.controllers():
            return JSONResponse({"error": "not_found"}, status_code=404)
        body = await _object(request)
        if body is None or not isinstance(body.get("state"), str):
            return JSONResponse({"error": "bad_body"}, status_code=400)
        prefix, slot, channel = parsed
        outcome = command_sensor(
            desired,
            discovery,
            prefix,
            slot,
            channel,
            body["state"],
            clock_now(),
        )
        return _finish_sensor(outcome, prefix, slot, channel, body["state"])

    @app.post("/api/sensors/{sensor_id}/read")
    async def sensor_read(sensor_id: str, request: Request) -> Response:
        """Ask one sensor input for a sample.

        Args:
            sensor_id: ``prefix:slot:channel``.
            request: The body is ignored. The page sends ``state``.

        Returns:
            204 and one read publish, including while the slot is still
            coming online. 401 when logged out. The override is unchanged.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        parsed = parse_zone_id(sensor_id)
        if parsed is None or parsed[0] not in repository.controllers():
            return JSONResponse({"error": "not_found"}, status_code=404)
        prefix, slot, channel = parsed
        outcome = command_sensor_read(prefix, slot, channel)
        return _finish_sensor(outcome, prefix, slot, channel, "read")

    def _finish_sensor(
        outcome: CommandOutcome,
        prefix: str,
        slot: int,
        channel: int,
        state: str,
    ) -> Response:
        """Persist a sensor override and hand publishes to MQTT.

        Args:
            outcome: Result from the command service.
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Sensor index.
            state: ``on``, ``off``, ``reset``, or ``read``. Only on and
                off change the override row.

        Returns:
            The HTTP response. 409 and 400 publish nothing.
        """
        status = outcome.status
        if status in (204, 202):
            if state == "off":
                when = desired.sensor_override_at(prefix, slot, channel)
                if when is not None:
                    repository.save_sensor_override(prefix, slot, channel, when)
            elif state == "on":
                repository.delete_sensor_override(prefix, slot, channel)
            if outcome.outbounds:
                publisher.submit(list(outcome.outbounds))
            notify()
        if status == 204:
            return Response(status_code=204)
        return JSONResponse(outcome.body, status_code=status)

    def _finish_command(
        outcome: CommandOutcome,
        prefix: str,
        slot: int,
        channel: int | None,
        pump_slot: int | None,
    ) -> Response:
        """Persist a successful mutation and hand publishes to MQTT.

        Args:
            outcome: Result from the command service.
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            channel: Solenoid index when this was a zone command.
            pump_slot: Pump slot when this was a pump command.

        Returns:
            The HTTP response. 409 and 400 publish nothing.
        """
        status = outcome.status
        body = outcome.body
        outbounds = outcome.outbounds
        if status in (204, 202):
            now = clock_now()
            if channel is not None:
                row = _solenoid_row(desired, prefix, slot, channel)
                if row is not None:
                    repository.save_solenoid(
                        prefix,
                        slot,
                        channel,
                        bool(row["on"]),
                        bool(row["manual_hold"]),
                        now,
                    )
            if pump_slot is not None:
                stored = desired.pump_row(prefix, pump_slot)
                if stored is not None:
                    repository.save_pump(
                        prefix,
                        pump_slot,
                        stored.on,
                        stored.manual_hold,
                        stored.suppress_auto_on,
                        stored.updated_at,
                    )
            if outbounds:
                publisher.submit(list(outbounds))
            notify()
        if status == 204:
            return Response(status_code=204)
        return JSONResponse(body, status_code=status)


def _set_cookie(response: Response, token: str, secure: bool) -> None:
    """Set the host-only session cookie.

    Args:
        response: Response that will carry the cookie.
        token: Raw cookie value.
        secure: ``Secure`` flag.
    """
    response.set_cookie(
        "wd_session",
        token,
        max_age=_MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


def _solenoid_row(desired: DesiredState, prefix: str, slot: int, channel: int) -> dict | None:
    """Find one solenoid row in the snapshot.

    Args:
        desired: Desired bits.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Solenoid index.

    Returns:
        The row, or None.
    """
    for row in desired.snapshot_rows():
        if (
            row["prefix"] == prefix
            and row["slot"] == slot
            and row["kind"] == "solenoid"
            and row["channel"] == channel
        ):
            return row
    return None


def _log_document(row: MqttLogRow) -> dict:
    """Turn one stored line into the log JSON.

    Args:
        row: Stored MQTT line.

    Returns:
        Time in unix milliseconds, direction, topic, payload, and the
        yard object id when one was linked.
    """
    return {
        "received_at": int(row.received_at.timestamp() * 1000),
        "direction": row.direction,
        "topic": row.topic,
        "payload": row.payload,
        "object_id": row.object_id,
        "slot": row.slot,
    }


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
