"""Schedule and site routes.

Reads are open. Writes require a session. A schedule stores zone and pump
object ids. Deleting a yard object those ids still name is rejected by the
layout route.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from watering_dashboard.auth import Accounts
from watering_dashboard.domain.schedule import (
    Schedule,
    covering_start,
    idle_runtime,
    new_schedule_id,
    parse_schedule,
    parse_site,
    schedule_document,
)
from watering_dashboard.domain.schedule_edit import forks_schedule
from watering_dashboard.domain.yard import YardLayout
from watering_dashboard.persistence.repository import Repository


def install_schedule_routes(
    app: FastAPI,
    accounts: Accounts,
    repository: Repository,
    clock_now: Callable[[], datetime],
    advance: Callable[[datetime], None],
    notify: Callable[[], None],
) -> None:
    """Attach schedule and site routes.

    Args:
        app: Application whose lifespan loaded the yard.
        accounts: Session lookup.
        repository: Schedule and site rows.
        clock_now: UTC clock.
        advance: Run one schedule tick and persist the result.
        notify: Wakes open sockets.
    """
    if getattr(app.state, "schedules_installed", False):
        return
    app.state.schedules_installed = True

    def _authorized(request: Request) -> bool:
        """Return whether the session cookie is live.

        Args:
            request: Current request.

        Returns:
            True when ``wd_session`` matches an unexpired row.
        """
        return accounts.authenticated(request.cookies.get("wd_session"), clock_now())

    @app.get("/api/schedules")
    def get_schedules() -> dict:
        """List schedules with phase and the next edge.

        Returns:
            ``schedules``. A disabled schedule has a null next edge.
        """
        plan = app.state.plan
        site = plan["site"]
        zone = ZoneInfo(site.timezone)
        at = clock_now()
        documents = [
            schedule_document(
                schedule,
                plan["runtime"].get(schedule.id),
                at,
                zone,
                latitude=site.latitude,
                longitude=site.longitude,
            )
            for schedule in plan["schedules"]
        ]
        return {"schedules": documents}

    @app.post("/api/schedules")
    async def post_schedule(request: Request) -> Response:
        """Store a schedule and tick once.

        Args:
            request: JSON schedule. The server chooses the id.

        Returns:
            204, 400 when the body is illegal, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        body = await _object(request)
        if body is None:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        try:
            schedule = parse_schedule(body, schedule_id=_fresh_id(repository), kinds=_kinds(app))
        except ValueError:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        repository.insert_schedule(schedule)
        _reload(app, repository)
        advance(clock_now())
        notify()
        return Response(status_code=204)

    @app.put("/api/schedules/{schedule_id}")
    async def put_schedule(schedule_id: str, request: Request) -> Response:
        """Replace one schedule and tick once.

        Args:
            schedule_id: Schedule id.
            request: JSON schedule.

        Returns:
            204, 404 when the id is unknown, 400, or 401.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        if not _known(app, schedule_id):
            return JSONResponse({"error": "not_found"}, status_code=404)
        body = await _object(request)
        if body is None:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        try:
            schedule = parse_schedule(body, schedule_id=schedule_id, kinds=_kinds(app))
        except ValueError:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        current = _find(app, schedule_id)
        if current is not None and forks_schedule(current, schedule):
            forked = replace(schedule, id=_fresh_id(repository))
            repository.insert_schedule(forked, supersedes=schedule_id)
            repository.supersede_schedule(schedule_id, clock_now())
            _reload(app, repository)
            site = app.state.plan["site"]
            zone = ZoneInfo(site.timezone)
            start = covering_start(
                forked,
                clock_now(),
                zone,
                latitude=site.latitude,
                longitude=site.longitude,
            )
            if start is not None:
                seeded = replace(
                    idle_runtime(),
                    occurrence_start=start,
                    suppressed_occurrence_start=start,
                )
                app.state.plan["runtime"][forked.id] = seeded
                repository.save_runtime(forked.id, seeded)
        else:
            repository.update_schedule(schedule)
            _reload(app, repository)
        advance(clock_now())
        notify()
        return Response(status_code=204)

    @app.delete("/api/schedules/{schedule_id}")
    async def delete_schedule(schedule_id: str, request: Request) -> Response:
        """Stop a schedule if it is active, then supersede it.

        Args:
            schedule_id: Schedule id.
            request: Current request.

        Returns:
            204, 404 when the id is unknown, or 401 when logged out.
            An active schedule is disabled and ticked first. It remains
            until the pump-off wait reaches idle, then the row is
            superseded. Finished runs keep the id.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        current = _find(app, schedule_id)
        if current is None:
            return JSONResponse({"error": "not_found"}, status_code=404)
        phase = app.state.plan["runtime"].get(schedule_id)
        if phase is None or phase.phase == "idle":
            repository.delete_schedule(schedule_id)
            _reload(app, repository)
            notify()
            return Response(status_code=204)
        repository.update_schedule(
            Schedule(
                id=current.id,
                name=current.name,
                enabled=False,
                days=current.days,
                start_minute=current.start_minute,
                duration_seconds=current.duration_seconds,
                zone_ids=current.zone_ids,
                pump_id=current.pump_id,
                colour=current.colour,
                rain_window=current.rain_window,
                anchor=current.anchor,
                sun_offset_minutes=current.sun_offset_minutes,
            )
        )
        app.state.plan["retiring"].add(schedule_id)
        _reload(app, repository)
        advance(clock_now())
        notify()
        return Response(status_code=204)

    @app.get("/api/site")
    def get_site() -> dict:
        """Return the site timezone, coordinates, and command settings.

        Returns:
            The site document.
        """
        return app.state.site_body()

    @app.put("/api/site")
    async def put_site(request: Request) -> Response:
        """Replace the site timezone, coordinates, and command settings.

        Command fields the body omits stay as stored. A schedules-page
        save of the time zone therefore keeps the repeater settings.

        Args:
            request: JSON site. Latitude and longitude are both null or
                both set.

        Returns:
            204, 400 when a field is not allowed, or 401 when logged out.
        """
        if not _authorized(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        body = await _object(request)
        if body is None:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        try:
            site = parse_site(body, app.state.plan["site"])
        except ValueError:
            return JSONResponse({"error": "bad_body"}, status_code=400)
        repository.save_site(site)
        _reload(app, repository)
        advance(clock_now())
        notify()
        return Response(status_code=204)


def _reload(app: FastAPI, repository: Repository) -> None:
    """Copy schedules and the site into memory.

    Args:
        app: Application plan box.
        repository: Schedule and site rows.

    Runtime phase is left as the box has it, except ids that disappeared.
    """
    plan = app.state.plan
    retiring = plan.get("retiring", set())
    plan["schedules"] = repository.list_schedules()
    plan["site"] = repository.load_site()
    known = {schedule.id for schedule in plan["schedules"]}
    plan["runtime"] = {
        schedule_id: row
        for schedule_id, row in plan["runtime"].items()
        if schedule_id in known
    }
    plan["retiring"] = {schedule_id for schedule_id in retiring if schedule_id in known}


def _kinds(app: FastAPI) -> dict[str, str]:
    """Return yard object id to type.

    Args:
        app: Application yard box.

    Returns:
        The types currently stored.
    """
    layout = app.state.yard.get("layout")
    if not isinstance(layout, YardLayout):
        return {}
    return {item.id: item.type for item in layout.objects}


def _known(app: FastAPI, schedule_id: str) -> bool:
    """Return whether a schedule id is stored.

    Args:
        app: Application plan box.
        schedule_id: Schedule id.

    Returns:
        True when the id is in memory.
    """
    return _find(app, schedule_id) is not None


def _find(app: FastAPI, schedule_id: str) -> Schedule | None:
    """Find one schedule.

    Args:
        app: Application plan box.
        schedule_id: Schedule id.

    Returns:
        The schedule, or None.
    """
    for schedule in app.state.plan["schedules"]:
        if schedule.id == schedule_id:
            return schedule
    return None


def _fresh_id(repository: Repository) -> str:
    """Return a schedule id that is not stored.

    Args:
        repository: Schedule rows.

    Returns:
        Sixteen hex characters.
    """
    taken = repository.schedule_ids()
    schedule_id = new_schedule_id()
    while schedule_id in taken:
        schedule_id = new_schedule_id()
    return schedule_id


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
