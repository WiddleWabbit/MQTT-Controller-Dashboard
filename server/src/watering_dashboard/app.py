"""Composition root. Builds the watcher and, outside tests, the MQTT task."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

import uvicorn
from fastapi import FastAPI

from watering_dashboard.api import SnapshotHub, build_api
from watering_dashboard.auth import Accounts, ArgonHasher
from watering_dashboard.clock import SystemClock
from watering_dashboard.config import AppConfig, config_path, load_config
from watering_dashboard.domain.codec import (
    DeviceTopic,
    parse_device_topic,
    parse_pump_cycle,
    parse_pump_now,
    parse_pump_payload,
    parse_pump_totals,
    parse_sensor_payload,
    parse_slot_line,
    parse_solenoid_cycle,
    parse_solenoid_payload,
    parse_solenoid_totals,
    solenoid_command_topic,
)
from watering_dashboard.domain.bindings import Binding, pump_kind_conflicts, solenoid_kind_conflicts
from watering_dashboard.domain.calibration import tank_level
from watering_dashboard.domain.yard import SceneObject, YardLayout
from watering_dashboard.command_service import CommandOutcome
from watering_dashboard.domain.desired import ChannelId, DesiredState
from watering_dashboard.domain.live import LiveState, online_channel_kind
from watering_dashboard.domain.mqtt_log import object_for_message, outbound_command
from watering_dashboard.domain.advisors import NoSun
from watering_dashboard.domain.rain import RainWindowAdvisor
from watering_dashboard.domain.history import DELETE_BATCH, SamplePoint
from watering_dashboard.domain.report import LevelReading, measured_run, measured_tank_ids
from watering_dashboard.domain.retention import history_cutoff
from watering_dashboard.domain.runs import FinishedRun
from watering_dashboard.domain.schedule import (
    Schedule,
    ScheduleRuntime,
    Site,
    active_ids,
    idle_runtime,
    persisted_key,
    site_document,
)
from watering_dashboard.domain.weather import StoredWeather, view_weather
from watering_dashboard.domain.repeater import (
    Discovery,
    inventory_queries_due,
    keeping_repeated_off,
    matching_sensor_commands,
    periodic_due,
    pump_heartbeats_due,
    sensor_commands_due,
    sensor_queries_due,
    solenoid_masks_due,
)
from watering_dashboard.domain.subscriptions import matching_prefix
from watering_dashboard.page import default_page_dist, install_page
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository
from watering_dashboard.schedule_service import advance_plan, due_outbounds, release_one
from watering_dashboard.snapshot import compose_snapshot
from watering_dashboard.weather_client import ForecastReply, OpenMeteoClient
from watering_dashboard.weather_refresh import ForecastSource, WeatherRefresh, refresh_weather
from watering_dashboard.write_routes import install_write_routes

_LOG = logging.getLogger(__name__)


class _Connection:
    """Mutable broker flag shared by the session and the health route."""

    def __init__(self) -> None:
        """Start disconnected."""
        self.mqtt_connected = False

    def get(self) -> bool:
        """Return whether the MQTT session is up.

        Returns:
            True after subscribe has succeeded and before the session drops.
        """
        return self.mqtt_connected

    def set(self, connected: bool) -> None:
        """Record a session change.

        Args:
            connected: New flag.
        """
        self.mqtt_connected = connected


class RecordingPublisher:
    """Test publisher. Records commands and does not open a socket."""

    def __init__(self) -> None:
        """Start with nothing sent."""
        self.outbounds: list = []
        self.subscriptions: list[str] = []
        self.unsubscriptions: list[str] = []

    def submit(self, outbounds: list) -> None:
        """Record publishes.

        Args:
            outbounds: Command messages.
        """
        self.outbounds.extend(outbounds)

    def subscribe_prefix(self, prefix: str) -> None:
        """Record a subscribe.

        Args:
            prefix: Controller topic prefix.
        """
        self.subscriptions.append(prefix)

    def unsubscribe_prefix(self, prefix: str) -> None:
        """Record an unsubscribe.

        Args:
            prefix: Controller topic prefix.
        """
        self.unsubscriptions.append(prefix)


class _PublisherGate:
    """Forwards publishes to a live session, then stores each one in the MQTT log."""

    def __init__(
        self,
        inner: RecordingPublisher,
        repositories: dict[str, Repository | None],
        yard: dict[str, object],
        clock_now: Callable[[], datetime],
        broker_up: Callable[[], bool] | None = None,
    ) -> None:
        """Start forwarding to the recorder.

        Args:
            inner: Publisher used until the MQTT thread replaces it.
            repositories: Holds the open repository once startup has run.
            yard: In-memory bindings. The object id is taken from here.
            clock_now: UTC clock for the log line.
            broker_up: Live MQTT session flag. None means this is an HTTP
                test and every command is recorded. False drops the batch
                without forwarding or logging.
        """
        self.inner: RecordingPublisher | object = inner
        self._repositories = repositories
        self._yard = yard
        self._now = clock_now
        self._broker_up = broker_up

    def submit(self, outbounds: list) -> None:
        """Forward publishes, then record each command.

        Args:
            outbounds: Command messages. Ignored while the broker is down.
        """
        if self._broker_up is not None and not self._broker_up():
            return
        self.inner.submit(outbounds)  # type: ignore[attr-defined]
        repository = self._repositories.get("repo")
        if repository is None:
            return
        stored = self._yard.get("items")
        bindings = stored if isinstance(stored, list) else []
        when = self._now()
        for item in outbounds:
            topic = getattr(item, "topic", None)
            payload = getattr(item, "payload", None)
            if not isinstance(topic, str) or not isinstance(payload, str):
                continue
            parsed = outbound_command(topic, payload)
            if parsed is None:
                continue
            prefix, slot, kind, channel = parsed
            object_id = object_for_message(bindings, prefix, slot, kind, channel)
            repository.append_mqtt_log(prefix, slot, "out", topic, payload, object_id, when)

    def subscribe_prefix(self, prefix: str) -> None:
        """Forward a subscribe.

        Args:
            prefix: Controller topic prefix.
        """
        self.inner.subscribe_prefix(prefix)  # type: ignore[attr-defined]

    def unsubscribe_prefix(self, prefix: str) -> None:
        """Forward an unsubscribe.

        Args:
            prefix: Controller topic prefix.
        """
        self.inner.unsubscribe_prefix(prefix)  # type: ignore[attr-defined]


class _IdleWeatherClient:
    """Forecast client that refuses the network.

    Tests pass their own client. The process entry point passes the
    Open-Meteo client.
    """

    def fetch(self, latitude: float, longitude: float, timezone_name: str) -> ForecastReply:
        """Refuse the call.

        Args:
            latitude: Unused site latitude.
            longitude: Unused site longitude.
            timezone_name: Unused site time zone.

        Returns:
            Nothing. The call raises before a request is made.

        Raises:
            RuntimeError: A fetch was attempted without a client.
        """
        del latitude, longitude, timezone_name
        raise RuntimeError("weather client is not open")


class _Cadence:
    """Separate clocks for pump, solenoid, and sensor repeats.

    Immediate publishes do not move a clock. Sensor commands stay on
    60 seconds. Pump and solenoid intervals come from the site.
    """

    def __init__(self) -> None:
        """No periodic pass has run."""
        self._last: dict[str, datetime | None] = {
            "pump": None,
            "solenoid": None,
            "sensor": None,
        }

    def take(self, name: str, now: datetime, interval: timedelta) -> bool:
        """Return whether this clock should publish, and record it.

        Args:
            name: ``pump``, ``solenoid``, or ``sensor``.
            now: Comparison instant.
            interval: How long this clock waits.

        Returns:
            True when a pass is due.
        """
        last = self._last.get(name)
        if not periodic_due(last, now, interval):
            return False
        self._last[name] = now
        return True


def create_app(
    config: AppConfig,
    *,
    clock_now: Callable[[], datetime] | None = None,
    live: LiveState | None = None,
    start_mqtt: bool = True,
    hasher: object | None = None,
    login_delay: Callable[[float], Awaitable[None]] | None = None,
    weather_client: ForecastSource | None = None,
    start_weather: bool = False,
    page_dist: Path | None = None,
) -> FastAPI:
    """Build the watcher application.

    Args:
        config: Bind address, broker, and prefixes.
        clock_now: UTC clock. Defaults to the system clock.
        live: Cache. Defaults to an empty cache for ``config.prefixes``.
        start_mqtt: When False, tests drive ``ingest`` and no broker is opened.
        hasher: Password hasher. Defaults to argon2id. Tests pass a stand-in.
        login_delay: Wait after repeated login failures. Defaults to sleep.
        weather_client: Forecast request. None refuses to call the network.
            The process entry point passes the Open-Meteo client.
        start_weather: When True, a task fetches on startup and once a
            minute thereafter. Tests call ``refresh_weather`` themselves.
        page_dist: Built page directory. None leaves ``/`` unserved, which
            is what the tests use. The process entry point passes
            ``web/dist``.

    Returns:
        A FastAPI app with ``ingest`` on ``app.state``.
    """
    now = clock_now if clock_now is not None else SystemClock().now
    cache = live if live is not None else LiveState(config.prefixes)
    desired = DesiredState()
    advisor = RainWindowAdvisor(Site(), lambda _day: None)
    sun = NoSun()
    discovery = Discovery(config.prefixes)
    hub = SnapshotHub()
    connection = _Connection()
    recorder = RecordingPublisher()
    cadence = _Cadence()
    inventory_asked: dict[tuple[str, int], datetime] = {}
    sensor_asked: dict[tuple[str, int], datetime] = {}
    password_hasher = hasher if hasher is not None else ArgonHasher()
    delay = login_delay if login_delay is not None else asyncio.sleep
    loop_box: dict[str, asyncio.AbstractEventLoop] = {}
    repo_box: dict[str, Repository | None] = {"repo": None}
    yard_box: dict[str, object] = {"layout": None, "revision": 0, "items": []}
    names_box: dict[str, list[tuple[str, str]]] = {"rows": []}
    publisher = _PublisherGate(
        recorder,
        repo_box,
        yard_box,
        now,
        connection.get if start_mqtt else None,
    )
    plan_box: dict[str, object] = {
        "schedules": [],
        "runtime": {},
        "site": Site(),
        "retiring": set(),
        "active": [],
    }
    weather_box: dict[str, object] = {"stored": None, "last_failure": None, "last_reason": None}
    forecast_client = weather_client if weather_client is not None else _IdleWeatherClient()

    def refresh_yard() -> None:
        """Copy the yard out of SQLite for the live document.

        The connection is only used on this event-loop thread.
        """
        repository = repo_box.get("repo")
        if repository is None:
            return
        revision, items = repository.load_bindings()
        yard_box["layout"] = repository.load_layout()
        yard_box["revision"] = revision
        yard_box["items"] = items

    def refresh_names() -> None:
        """Copy controller display names out of SQLite.

        The live document reads this list. A sync read does not touch
        the connection.
        """
        repository = repo_box.get("repo")
        if repository is None:
            return
        names_box["rows"] = repository.controller_records()

    def _failure_fields() -> tuple[str | None, str | None]:
        """Return the last failed attempt for the live document.

        Returns:
            The ISO time and the short reason. Both are None when the
            last attempt was accepted, or no attempt has failed.
        """
        failed = weather_box.get("last_failure")
        reason = weather_box.get("last_reason")
        when = failed.isoformat() if isinstance(failed, datetime) else None
        text = reason if isinstance(reason, str) else None
        return when, text

    def document() -> dict:
        """Build the current live document.

        Returns:
            Reported state, desired bits, tank levels, the sun, and
            cutoff alarms. The yard and the site come from memory so a
            sync read does not touch SQLite.
        """
        layout = yard_box.get("layout")
        items = yard_box.get("items")
        active = plan_box.get("active")
        site = plan_box.get("site")
        site_row = site if isinstance(site, Site) else Site()
        stored_weather = weather_box.get("stored")
        forecast = stored_weather if isinstance(stored_weather, StoredWeather) else None
        document_body = compose_snapshot(
            cache,
            desired,
            discovery,
            now(),
            connection.get(),
            layout if isinstance(layout, YardLayout) else None,
            items if isinstance(items, list) else [],
            active if isinstance(active, list) else [],
            site_row.latitude,
            site_row.longitude,
            view_weather(site_row, forecast, now()),
            None if forecast is None else forecast.fetched_at.isoformat(),
            *_failure_fields(),
        )
        by_name = {prefix: label for prefix, label in names_box["rows"]}
        by_revision = {
            item["prefix"]: item
            for item in document_body.get("revisions", [])
            if isinstance(item, dict)
        }
        controllers = []
        for prefix in document_body["prefixes"]:
            row = {"prefix": prefix, "name": by_name.get(prefix, prefix)}
            revision = by_revision.get(prefix)
            if isinstance(revision, dict):
                row["board"] = revision["board"]
                row["firmware"] = revision["firmware"]
            controllers.append(row)
        document_body["controllers"] = controllers
        document_body.pop("revisions", None)
        return document_body

    def site_body() -> dict[str, object]:
        """Return the site document, including when the forecast was accepted.

        Returns:
            Settings, and ``weather_fetched_at`` or None.
        """
        site = plan_box.get("site")
        site_row = site if isinstance(site, Site) else Site()
        stored_weather = weather_box.get("stored")
        forecast = stored_weather if isinstance(stored_weather, StoredWeather) else None
        fetched = None if forecast is None else forecast.fetched_at.isoformat()
        failed_at, failure = _failure_fields()
        return site_document(
            site_row,
            weather_fetched_at=fetched,
            weather_failed_at=failed_at,
            weather_failure=failure,
        )

    def commit_weather(result: WeatherRefresh) -> None:
        """Store an accepted forecast and wake listeners when the yard changes.

        Args:
            result: The merge result. The caller fetched it.
        """
        repository = repo_box.get("repo")
        previous = view_weather(_site_row(), _forecast(), now())
        previous_failure = weather_box.get("last_failure")
        previous_reason = weather_box.get("last_reason")
        if result.changed and result.stored is not None and repository is not None:
            repository.save_weather(result.stored)
        weather_box["stored"] = result.stored
        weather_box["last_failure"] = result.last_failure
        weather_box["last_reason"] = result.failure_reason
        current = view_weather(_site_row(), result.stored, now())
        if (
            result.changed
            or current != previous
            or result.last_failure != previous_failure
            or result.failure_reason != previous_reason
        ):
            hub.notify()

    def refresh_forecast() -> None:
        """Fetch when one is due, on this thread.

        Tests call this. The weather task uses the same merge after its
        own request, so SQLite stays on the asyncio thread.
        """
        site_row = _site_row()
        stored = _forecast()
        failure = weather_box.get("last_failure")
        reason = weather_box.get("last_reason")
        commit_weather(
            refresh_weather(
                site_row,
                stored,
                now(),
                forecast_client,
                failure if isinstance(failure, datetime) else None,
                reason if isinstance(reason, str) else None,
            )
        )

    def _site_row() -> Site:
        """Return the site held in memory.

        Returns:
            The stored site, or the household default.
        """
        site = plan_box.get("site")
        return site if isinstance(site, Site) else Site()

    def _forecast() -> StoredWeather | None:
        """Return the forecast held in memory.

        Returns:
            The accepted forecast, or None.
        """
        stored = weather_box.get("stored")
        return stored if isinstance(stored, StoredWeather) else None

    app = build_api(cache, now, connection.get, hub, document)
    app.state.site_body = site_body
    app.state.refresh_weather = refresh_forecast

    def publish_inventory() -> None:
        """Ask slots that have not reported an output list or a sensor count."""
        due = [
            *inventory_queries_due(discovery, inventory_asked, now()),
            *sensor_queries_due(discovery, sensor_asked, now()),
        ]
        if due:
            publisher.submit(due)

    def publish_periodic() -> None:
        """Publish each command kind on its own repeat.

        A change is published by the tick, not here. This pass only
        repeats a command that is still wanted. An off is left out when
        the site says to send that off once.
        """
        moment = now()
        site = plan_box["site"] if isinstance(plan_box["site"], Site) else Site()
        solenoid_due = cadence.take(
            "solenoid",
            moment,
            timedelta(seconds=site.solenoid_repeat_seconds),
        )
        pump_due = cadence.take("pump", moment, timedelta(seconds=site.pump_repeat_seconds))
        sensor_due = cadence.take("sensor", moment, timedelta(seconds=60))
        if not solenoid_due and not pump_due and not sensor_due:
            return
        stored_items = yard_box.get("items")
        items = stored_items if isinstance(stored_items, list) else []
        outbounds = []
        if solenoid_due:
            masks = solenoid_masks_due(
                discovery,
                desired.solenoid_bits(),
                solenoid_kind_conflicts(items, discovery),
                moment,
            )
            outbounds.extend(keeping_repeated_off(masks, site.solenoid_repeat_off))
        if pump_due:
            beats = pump_heartbeats_due(
                discovery,
                desired.pump_bits(),
                desired.suppress_auto_on(),
                pump_kind_conflicts(items, discovery),
            )
            outbounds.extend(keeping_repeated_off(beats, site.pump_repeat_off))
        if sensor_due:
            outbounds.extend(sensor_commands_due(discovery, desired.sensor_overrides()))
        if outbounds:
            publisher.submit(outbounds)

    def _follow_sensor(topic: str) -> None:
        """Publish a sensor query or command the moment a report disagrees.

        Args:
            topic: The status topic just applied. Solenoid and pump lines
                do not publish sensor commands.
        """
        prefix = matching_prefix(cache.prefixes(), topic)
        if prefix is None:
            return
        device = parse_device_topic(prefix, topic)
        if device is None:
            return
        if device.kind == "slot":
            if discovery.module_kind(prefix, device.slot) != "Sensor":
                return
            due = sensor_queries_due(discovery, sensor_asked, now())
            if due:
                publisher.submit(due)
            return
        if device.kind not in ("sensor", "sensor_inventory"):
            return
        due = [
            *sensor_queries_due(discovery, sensor_asked, now()),
            *sensor_commands_due(discovery, desired.sensor_overrides()),
        ]
        if due:
            publisher.submit(due)

    def _binding_items() -> list:
        """Return the binding rows kept in memory.

        Returns:
            Binding rows. Empty before the yard is loaded.
        """
        stored = yard_box.get("items")
        return stored if isinstance(stored, list) else []

    def _persist_changed(changed: tuple[ChannelId, ...] | list[ChannelId]) -> None:
        """Write desired rows that a tick changed.

        Args:
            changed: Channels whose stored bit changed.
        """
        repository = repo_box.get("repo")
        if repository is None:
            return
        for channel in changed:
            if channel.kind == "solenoid" and channel.channel is not None:
                row = desired.solenoid_row(channel.prefix, channel.slot, channel.channel)
                if row is None:
                    continue
                repository.save_solenoid(
                    channel.prefix,
                    channel.slot,
                    channel.channel,
                    row.on,
                    row.manual_hold,
                    row.updated_at,
                )
            elif channel.kind == "pump":
                row = desired.pump_row(channel.prefix, channel.slot)
                if row is None:
                    continue
                repository.save_pump(
                    channel.prefix,
                    channel.slot,
                    row.on,
                    row.manual_hold,
                    row.suppress_auto_on,
                    row.updated_at,
                )

    def advance(at: datetime, synthesize: bool = False) -> None:
        """Tick schedules, persist changes, and publish only what changed.

        Args:
            at: Timezone-aware UTC instant.
            synthesize: True before the first publish of an MQTT session.
        """
        repository = repo_box.get("repo")
        if repository is None:
            return
        items = _binding_items()
        before = due_outbounds(discovery, desired, items, at)
        previous = dict(plan_box["runtime"])  # type: ignore[arg-type]
        schedules = plan_box["schedules"]
        site = plan_box["site"] if isinstance(plan_box["site"], Site) else Site()
        advisor = _rain_advisor(repo_box.get("repo"), site)
        advanced = advance_plan(
            schedules if isinstance(schedules, list) else [],
            previous,
            desired,
            cache,
            discovery,
            items,
            site,
            at,
            synthesize=synthesize,
            advisor=advisor,
        )
        plan_box["runtime"] = advanced.result.runtime
        plan_box["active"] = active_ids(advanced.result.runtime)
        _persist_changed(advanced.changed)
        for prefix, slot, channel in advanced.cleared_sensors:
            repository.delete_sensor_override(prefix, slot, channel)
        if advanced.cleared_sensors:
            turned_on = matching_sensor_commands(
                sensor_commands_due(discovery, desired.sensor_overrides()),
                set(advanced.cleared_sensors),
            )
            if turned_on:
                publisher.submit(turned_on)
        schedules_list = schedules if isinstance(schedules, list) else []
        runtime = advanced.result.runtime
        for schedule in schedules_list:
            row = runtime.get(schedule.id)
            if row is not None and row.phase == "running" and row.running_since is None:
                runtime[schedule.id] = replace(row, running_since=at)
        layout = yard_box.get("layout")
        stored_items = yard_box.get("items")
        _note_runs(
            repository,
            schedules_list,
            previous,
            runtime,
            at,
            layout if isinstance(layout, YardLayout) else None,
            stored_items if isinstance(stored_items, list) else [],
        )
        changed_runtime = False
        for schedule in schedules_list:
            row = runtime.get(schedule.id)
            if row is None:
                continue
            prior = previous.get(schedule.id, idle_runtime())
            if persisted_key(row) != persisted_key(prior):
                repository.save_runtime(schedule.id, row)
                changed_runtime = True
        for warning in advanced.result.warnings:
            _LOG.warning("%s", warning)
        retiring = plan_box["retiring"]
        if isinstance(retiring, set):
            for schedule_id in list(retiring):
                row = runtime.get(schedule_id)
                if row is None or row.phase == "idle":
                    repository.delete_schedule(str(schedule_id))
                    retiring.discard(schedule_id)
        current = repository.list_schedules()
        current_ids = {item.id for item in current}
        known_ids = {item.id for item in schedules_list}
        removed = current_ids != known_ids
        if removed:
            plan_box["schedules"] = current
            plan_box["runtime"] = {
                schedule_id: row
                for schedule_id, row in runtime.items()
                if schedule_id in current_ids
            }
            plan_box["active"] = active_ids(plan_box["runtime"])  # type: ignore[arg-type]
        after = due_outbounds(discovery, desired, items, at)
        seen = {(item.topic, item.payload) for item in before}
        fresh = [item for item in after if (item.topic, item.payload) not in seen]
        if fresh:
            publisher.submit(fresh)
        if (
            fresh
            or changed_runtime
            or removed
            or advanced.changed
            or advanced.cleared_sensors
            or active_ids(previous) != plan_box["active"]
        ):
            hub.notify()

    def reapply(channel: ChannelId) -> CommandOutcome:
        """Clear one hold and return the publish for that control.

        Args:
            channel: Zone solenoid or pump.

        Returns:
            204 and the mask or heartbeat, or 202 when it cannot be formed.
            A zone release does not include a pump topic.
        """
        items = _binding_items()
        schedules = plan_box["schedules"]
        runtime = plan_box["runtime"]
        refreshed, _changed = release_one(
            channel,
            schedules if isinstance(schedules, list) else [],
            runtime if isinstance(runtime, dict) else {},
            desired,
            cache,
            discovery,
            items,
            plan_box["site"] if isinstance(plan_box["site"], Site) else Site(),
            now(),
        )
        plan_box["runtime"] = refreshed
        if channel.kind == "solenoid":
            masks = [
                item
                for item in due_outbounds(discovery, desired, items, now())
                if item.topic == solenoid_command_topic(channel.prefix)
                and item.payload.startswith(f"{channel.slot} ")
            ]
            if not masks:
                return CommandOutcome(202, {"pending_hardware": True}, ())
            return CommandOutcome(204, None, tuple(masks))
        online = {slot for slot in discovery.online_pumps()}
        if (channel.prefix, channel.slot) not in online:
            return CommandOutcome(202, {"pending_hardware": True}, ())
        beats = [
            item
            for item in due_outbounds(discovery, desired, items, now())
            if item.topic == f"{channel.prefix}/pump"
            and item.payload.startswith(f"{channel.slot} ")
        ]
        if not beats:
            return CommandOutcome(202, {"pending_hardware": True}, ())
        return CommandOutcome(204, None, tuple(beats))

    def on_session_connected() -> None:
        """Tick before the first publish of this MQTT session."""
        discovery.begin_session()
        advance(now(), synthesize=True)
        publish_inventory()
        publish_periodic()

    def on_mqtt_connected() -> None:
        """Schedule the startup heartbeat on the HTTP loop."""
        loop = loop_box.get("loop")
        if loop is None:
            return
        loop.call_soon_threadsafe(on_session_connected)

    def ingest(
        topic: str,
        payload: str,
        received_at: datetime | None = None,
        *,
        retained: bool = False,
    ) -> None:
        """Apply one message, store it, and wake open sockets.

        Args:
            topic: Full MQTT topic.
            payload: Raw payload text.
            received_at: When the message was handled. Defaults to the clock.
            retained: True when this delivery is a retained broker message.
                The first retained delivery does not start a pump.
        """
        when = now() if received_at is None else received_at

        def _apply() -> None:
            changed = cache.apply(topic, payload, when)
            view_refresh = cache.take_view_refresh()
            discovery.observe(topic, payload, when, retained=retained)
            repository = repo_box.get("repo")
            released = False
            if repository is not None:
                stored_items = yard_box.get("items")
                bindings = stored_items if isinstance(stored_items, list) else []
                released = _persist_status(
                    repository, cache, desired, topic, payload, when, bindings
                )
            if released:
                refresh_yard()
            _follow_sensor(topic)
            if changed:
                advance(when)
                hub.notify()
            elif view_refresh:
                hub.notify()

        loop = loop_box.get("loop")
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if loop is None or running is loop:
            _apply()
            return
        loop.call_soon_threadsafe(_apply)

    app.state.ingest = ingest
    app.state.yard = yard_box
    app.state.refresh_yard = refresh_yard
    app.state.connection = connection
    app.state.publisher = recorder
    app.state.desired = desired
    app.state.advisor = advisor
    app.state.sun = sun
    app.state.discovery = discovery
    app.state.plan = plan_box

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        """Open the database, arm setup, and start MQTT unless this is a test.

        Args:
            _app: The application being started.
        """
        loop_box["loop"] = asyncio.get_running_loop()
        app.state.loop = loop_box["loop"]
        connection_db = connect(config.sqlite_path)
        repository = Repository(connection_db)
        version = repository.migrate()
        shown = config.sqlite_path if config.sqlite_path else "(memory)"
        _LOG.info("database %s schema %s", shown, version)
        repository.seed_controllers_if_empty(config.prefixes, now())
        prefixes = repository.controllers()
        cache.replace_prefixes(prefixes)
        discovery.set_prefixes(prefixes)
        _load_store(repository, cache, desired, discovery)
        accounts = Accounts(repository)
        accounts.arm_setup()
        repo_box["repo"] = repository
        refresh_yard()
        refresh_names()
        plan_box["schedules"] = repository.list_schedules()
        plan_box["runtime"] = repository.load_runtime()
        plan_box["site"] = repository.load_site()
        weather_box["stored"] = repository.load_weather()
        plan_box["active"] = active_ids(plan_box["runtime"])  # type: ignore[arg-type]
        app.state.accounts = accounts
        app.state.refresh_yard = refresh_yard
        install_write_routes(
            app,
            accounts,
            password_hasher,  # type: ignore[arg-type]
            delay,
            desired,
            discovery,
            repository,
            publisher,
            cache,
            now,
            config.cookie_secure,
            hub.notify,
            reapply,
            refresh_names,
        )
        from watering_dashboard.yard_routes import install_yard_routes

        install_yard_routes(
            app,
            accounts,
            desired,
            discovery,
            repository,
            publisher,
            now,
            document,
            hub.notify,
        )
        from watering_dashboard.schedule_routes import install_schedule_routes

        install_schedule_routes(
            app,
            accounts,
            repository,
            now,
            lambda at: advance(at, False),
            hub.notify,
        )
        from watering_dashboard.history_routes import install_history_routes

        install_history_routes(app, repository)
        from watering_dashboard.report_routes import install_report_routes

        install_report_routes(app, repository, now, _forecast)
        from watering_dashboard.database_routes import install_database_routes
        from watering_dashboard.persistence.browser import DatabaseBrowser

        install_database_routes(app, accounts, DatabaseBrowser(connection_db), now)
        if page_dist is not None:
            install_page(app, page_dist)

        async def _retain() -> None:
            while True:
                try:
                    cutoff = history_cutoff(now(), repository.load_site().history_years)
                    while repository.delete_samples_before(cutoff, DELETE_BATCH) >= DELETE_BATCH:
                        await asyncio.sleep(0)
                    repository.delete_runs_before(cutoff)
                    repository.delete_forecasts_before(cutoff)
                    repository.delete_superseded_without_runs()
                except Exception:
                    _LOG.exception("history retention failed")
                await asyncio.sleep(3600)

        retain = asyncio.create_task(_retain())
        forecast_task: asyncio.Task[None] | None = None

        async def _forecast_loop() -> None:
            while True:
                try:
                    site_row = _site_row()
                    stored = _forecast()
                    failure = weather_box.get("last_failure")
                    reason = weather_box.get("last_reason")
                    result = await asyncio.to_thread(
                        refresh_weather,
                        site_row,
                        stored,
                        now(),
                        forecast_client,
                        failure if isinstance(failure, datetime) else None,
                        reason if isinstance(reason, str) else None,
                    )
                    commit_weather(result)
                except Exception:
                    _LOG.exception("weather fetch failed")
                await asyncio.sleep(60)

        if start_weather:
            forecast_task = asyncio.create_task(_forecast_loop())
        from watering_dashboard.mqtt_adapter.session import MqttWatchThread

        mqtt: MqttWatchThread | None = None
        beat: asyncio.Task[None] | None = None
        if start_mqtt:
            mqtt = MqttWatchThread(
                config,
                ingest,
                now,
                connection.set,
                cache.prefixes,
                on_mqtt_connected,
            )
            publisher.inner = mqtt
            mqtt.start()

            async def _beat() -> None:
                while True:
                    await asyncio.sleep(1)
                    advance(now())
                    publish_inventory()
                    publish_periodic()

            beat = asyncio.create_task(_beat())
        try:
            yield
        finally:
            retain.cancel()
            if forecast_task is not None:
                forecast_task.cancel()
            try:
                await retain
            except asyncio.CancelledError:
                pass
            if forecast_task is not None:
                try:
                    await forecast_task
                except asyncio.CancelledError:
                    pass
            if beat is not None:
                beat.cancel()
                try:
                    await beat
                except asyncio.CancelledError:
                    pass
            if mqtt is not None:
                await asyncio.to_thread(mqtt.close)
            connection_db.close()

    app.router.lifespan_context = lifespan
    return app


def _load_store(
    repository: Repository,
    live: LiveState,
    desired: DesiredState,
    discovery: Discovery,
) -> None:
    """Fill memory from the database without confirming a solenoid count.

    Args:
        repository: Open repository.
        live: Reported cache.
        desired: Desired bits.
        discovery: Poll memory. Slot kinds and payloads are restored.
            Poll cycles are not.
    """
    for slot in repository.load_slots():
        live.restore_slot(
            slot.prefix,
            slot.slot,
            slot.state,
            slot.kind,
            slot.address,
            slot.type_id,
            slot.reason,
            slot.received_at,
        )
        discovery.restore_slot_kind(slot.prefix, slot.slot, slot.state, slot.kind)
    for channel in repository.load_channels():
        live.restore_channel(
            channel.prefix,
            channel.slot,
            channel.kind,
            channel.channel,
            channel.payload,
            channel.received_at,
            channel.fault_reason,
        )
        discovery.restore_payload(
            channel.prefix,
            channel.slot,
            channel.kind,
            channel.channel,
            channel.payload,
        )
    for sample in repository.load_pump_samples():
        live.restore_pump_sample(
            sample.prefix,
            sample.slot,
            sample.now_payload,
            sample.now_at,
            sample.cycle_payload,
            sample.cycle_at,
            sample.totals_payload,
            sample.totals_at,
        )
    for sample in repository.load_solenoid_samples():
        live.restore_solenoid_sample(
            sample.prefix,
            sample.slot,
            sample.channel,
            sample.cycle_payload,
            sample.cycle_at,
            sample.totals_payload,
            sample.totals_at,
        )
    for row in repository.load_solenoids():
        desired.restore_solenoid(
            row.prefix,
            row.slot,
            row.channel,
            row.on,
            row.manual_hold,
            row.updated_at,
        )
    for row in repository.load_pumps():
        desired.restore_pump(
            row.prefix,
            row.slot,
            row.on,
            row.manual_hold,
            row.suppress_auto_on,
            row.updated_at,
        )
    for row in repository.load_sensors():
        desired.restore_sensor(row.prefix, row.slot, row.channel, row.updated_at)
    _reconcile_online_modules(repository, live, desired)
    _reconcile_empty_slots(repository, live, desired)


def _reconcile_online_modules(
    repository: Repository,
    live: LiveState,
    desired: DesiredState,
) -> None:
    """Drop cache and desired rows left by a module this slot no longer is.

    Args:
        repository: Open repository.
        live: Reported cache. Online module kinds come from here.
        desired: Desired bits. A hold for the previous kind is removed.
    """
    for prefix, slot, keep in live.online_modules():
        live.drop_other_channels(prefix, slot, keep)
        desired.forget_other_kinds(prefix, slot, keep)
        repository.forget_other_module(prefix, slot, keep)


def _rain_advisor(repository: Repository | None, site: Site) -> RainWindowAdvisor:
    """Build the advisor for one tick from the stored forecasts.

    Args:
        repository: Open repository. None allows every rain window.
        site: Time zone, place, and rainfall minimum.

    Returns:
        An advisor that reads the newest stored total for each date.
    """

    def precipitation(day: str) -> float | None:
        """Return the stored millimetres for one local date.

        Args:
            day: ``YYYY-MM-DD`` in the site time zone.

        Returns:
            The newest total for this place, or None when the place
            is unset or that date was never stored.
        """
        if repository is None or site.latitude is None or site.longitude is None:
            return None
        return repository.precipitation_on(site.latitude, site.longitude, site.timezone, day)

    return RainWindowAdvisor(site, precipitation)


def _reconcile_empty_slots(
    repository: Repository,
    live: LiveState,
    desired: DesiredState,
) -> None:
    """Drop channels, desired bits, and yard links on slots stored as empty.

    Args:
        repository: Open repository.
        live: Reported cache. Empty slots come from here.
        desired: Desired bits for those slots are removed.
    """
    for prefix, slot in live.empty_slots():
        live.drop_all_channels(prefix, slot)
        desired.forget_slot(prefix, slot)
        repository.forget_slot(prefix, slot)
        repository.unlink_slot(prefix, slot)


_RUN_PHASES = frozenset({"starting", "running", "stopping"})


def _note_runs(
    repository: Repository,
    schedules: Sequence[object],
    previous: dict[str, ScheduleRuntime],
    runtime: dict[str, ScheduleRuntime],
    at: datetime,
    layout: YardLayout | None,
    bindings: Sequence[object],
) -> None:
    """Store a run when an occurrence finishes or is skipped.

    Args:
        repository: Open repository.
        schedules: Definitions ticked on this pass, including one that
            is finishing on an older id.
        previous: Phase before the tick.
        runtime: Phase after the tick. ``running_since`` is already set
            on a row that just entered ``running``.
        at: Timezone-aware UTC instant of the tick.
        layout: Yard used to choose the tanks a pump draws from.
        bindings: Links at this moment. A zone or pump with no link
            stores a null hardware id.
    """
    objects = () if layout is None else layout.objects
    tanks = [item for item in objects if item.type == "tank"]
    pumps = {item.id: item for item in objects if item.type == "pump"}
    linked = {
        item.object_id: item
        for item in bindings
        if isinstance(item, Binding)
    }
    for schedule in schedules:
        if not isinstance(schedule, Schedule):
            continue
        row = runtime.get(schedule.id)
        if row is None:
            continue
        prior = previous.get(schedule.id, idle_runtime())
        if prior.phase in _RUN_PHASES and row.phase == "idle" and prior.occurrence_start is not None:
            _store_ran(repository, schedule, prior, at, tanks, pumps, linked)
        elif (
            prior.phase == "idle"
            and row.phase == "idle"
            and row.occurrence_start is not None
            and row.occurrence_start != prior.occurrence_start
        ):
            _store_skipped(repository, schedule, row.occurrence_start, at, linked)


def _store_ran(
    repository: Repository,
    schedule: Schedule,
    prior: ScheduleRuntime,
    at: datetime,
    tanks: Sequence[SceneObject],
    pumps: dict[str, SceneObject],
    linked: dict[str, Binding],
) -> None:
    """Snapshot one occurrence that returned to idle.

    Args:
        repository: Open repository.
        schedule: Definition that just finished.
        prior: Phase before the tick. ``occurrence_start`` is set.
        at: When the tick saw idle.
        tanks: Yard tanks.
        pumps: Yard pumps by id.
        linked: Object id to its hardware link.
    """
    start = prior.occurrence_start
    if start is None:
        return
    pump = pumps.get(schedule.pump_id)
    sources = () if pump is None else pump.source_tank_ids
    measured = measured_tank_ids(sources, [tank.id for tank in tanks])
    readings: dict[str, list[LevelReading]] = {}
    for tank in tanks:
        if tank.id not in measured:
            continue
        points, earlier = _device_points(repository, linked.get(tank.id), "sensor", start, at)
        rows: list[LevelReading] = []
        if earlier is not None:
            rows.append(_tank_reading(earlier, tank))
        rows.extend(_tank_reading(point, tank) for point in points)
        readings[tank.id] = rows
    points, earlier = _device_points(repository, linked.get(schedule.pump_id), "pump", start, at)
    water, cycles, seconds = measured_run(points, earlier, readings, measured, start, at)
    repository.insert_run(
        FinishedRun(
            schedule_id=schedule.id,
            occurrence_start=start,
            started_at=prior.running_since,
            ended_at=at,
            duration_seconds=schedule.duration_seconds,
            pump_object_id=schedule.pump_id,
            pump_device_id=_linked_device(repository, linked.get(schedule.pump_id), "pump"),
            pump_started=prior.pump_started,
            outcome="ran",
            water_l=water,
            cycles=cycles,
            on_seconds=seconds,
            zones=_zone_links(repository, schedule, linked),
        )
    )


def _store_skipped(
    repository: Repository,
    schedule: Schedule,
    occurrence_start: datetime,
    at: datetime,
    linked: dict[str, Binding],
) -> None:
    """Store one occurrence that stayed idle.

    Args:
        repository: Open repository.
        schedule: Definition that skipped.
        occurrence_start: The occurrence that will not run.
        at: When the tick recorded the skip.
        linked: Object id to its hardware link.
    """
    repository.insert_run(
        FinishedRun(
            schedule_id=schedule.id,
            occurrence_start=occurrence_start,
            started_at=None,
            ended_at=at,
            duration_seconds=schedule.duration_seconds,
            pump_object_id=schedule.pump_id,
            pump_device_id=_linked_device(repository, linked.get(schedule.pump_id), "pump"),
            pump_started=False,
            outcome="skipped",
            water_l=0.0,
            cycles=0,
            on_seconds=0,
            zones=_zone_links(repository, schedule, linked),
        )
    )


def _zone_links(
    repository: Repository,
    schedule: Schedule,
    linked: dict[str, Binding],
) -> tuple[tuple[str, int | None], ...]:
    """Pair each zone with the solenoid row linked then.

    Args:
        repository: Open repository.
        schedule: Definition whose zones are copied onto the run.
        linked: Object id to its hardware link.

    Returns:
        Zone id and solenoid id. The id is None when the zone is unbound.
    """
    return tuple(
        (zone_id, _linked_device(repository, linked.get(zone_id), "solenoid"))
        for zone_id in schedule.zone_ids
    )


def _linked_device(repository: Repository, binding: Binding | None, kind: str) -> int | None:
    """Return the hardware id for one link.

    Args:
        repository: Open repository.
        binding: The object's link, or None.
        kind: ``sensor``, ``solenoid``, or ``pump``.

    Returns:
        The device id, or None when the link is missing or a different kind.
    """
    if binding is None or binding.slot is None or binding.kind != kind:
        return None
    channel = None if kind == "pump" else binding.channel
    return repository.device_id(kind, binding.prefix, binding.slot, channel)


def _device_points(
    repository: Repository,
    binding: Binding | None,
    kind: str,
    start: datetime,
    end: datetime,
) -> tuple[list[SamplePoint], SamplePoint | None]:
    """Load one device's reports for a finished window.

    Args:
        repository: Open repository.
        binding: Hardware link, or None.
        kind: ``sensor`` or ``pump``.
        start: Inclusive start.
        end: Exclusive end.

    Returns:
        Points inside the window, and the sample before it. Both are
        empty when the object is unbound.
    """
    if binding is None or binding.slot is None or binding.kind != kind:
        return [], None
    channel = None if kind == "pump" else binding.channel
    earlier = repository.sample_before(binding.prefix, binding.slot, kind, channel, start)
    points = repository.samples_between(binding.prefix, binding.slot, kind, channel, start, end)
    return points, earlier


def _tank_reading(point: SamplePoint, tank: SceneObject) -> LevelReading:
    """Map one stored sensor payload to litres with the tank's calibration.

    Args:
        point: Stored sample.
        tank: Tank whose current calibration interprets the raw value.

    Returns:
        The instant and the litres. A sample with no level has null litres.
    """
    sample = parse_sensor_payload(point.payload)
    litres = None
    if sample is not None:
        litres = tank_level(
            sample.value,
            sample.status,
            tank.capacity_litres,
            tank.raw_empty,
            tank.raw_full,
            tank.zero_litres,
        ).litres
    return LevelReading(point.received_at, litres)


def _persist_status(
    repository: Repository,
    live: LiveState,
    desired: DesiredState,
    topic: str,
    payload: str,
    received_at: datetime,
    bindings: list,
) -> bool:
    """Write one accepted status message into the hardware cache.

    A slot that is online as one module deletes the other kinds' channel
    rows and desired bits. An empty slot deletes every channel and desired
    row for that slot, and unlinks yard objects that named it. A channel
    message for a kind the slot is not, or any channel while the slot is
    empty, is deleted instead of stored, so a retained replay cannot put
    it back. History samples are left in place. The MQTT log keeps the
    line, including a rejected channel payload and the empty report. A
    controller identity line is kept too, with no slot and no yard
    object, and it does not change the hardware cache.

    Args:
        repository: Open repository.
        live: Reported cache, already updated with this message.
        desired: Desired bits.
        topic: Full MQTT topic.
        payload: Raw payload text.
        received_at: When the message was handled.
        bindings: Yard links at this moment. A channel line stores the
            object that was linked then.

    Returns:
        True when an empty slot removed at least one yard link.
    """
    prefix = matching_prefix(live.prefixes(), topic)
    if prefix is None:
        return False
    device = parse_device_topic(prefix, topic)
    if device is None:
        return False
    if device.kind == "controller":
        repository.append_mqtt_log(
            prefix, None, "in", topic, payload.strip(), None, received_at
        )
        return False
    if device.kind in ("pump_now", "pump_cycle", "pump_totals"):
        _persist_pump_sample(repository, live, prefix, device, topic, payload, received_at, bindings)
        return False
    if device.kind in ("solenoid_cycle", "solenoid_totals"):
        _persist_solenoid_sample(
            repository, live, prefix, device, topic, payload, received_at, bindings
        )
        return False
    log_kind = "pump" if device.kind == "pump_fault" else device.kind
    channel_kind = log_kind if log_kind in ("sensor", "solenoid", "pump") else None
    object_id = object_for_message(bindings, prefix, device.slot, channel_kind, device.channel)
    repository.append_mqtt_log(
        prefix,
        device.slot,
        "in",
        topic,
        payload.strip(),
        object_id,
        received_at,
    )
    if device.kind == "slot":
        parsed = parse_slot_line(payload)
        repository.save_slot(
            prefix,
            device.slot,
            parsed.state,
            parsed.kind,
            parsed.address,
            parsed.type_id,
            parsed.reason,
            received_at,
        )
        repository.remember_sample(
            prefix, device.slot, "slot", None, payload.strip(), received_at, object_id
        )
        if parsed.state == "empty":
            desired.forget_slot(prefix, device.slot)
            repository.forget_slot(prefix, device.slot)
            return repository.unlink_slot(prefix, device.slot) > 0
        keep = online_channel_kind(parsed.state, parsed.kind)
        if keep is not None:
            desired.forget_other_kinds(prefix, device.slot, keep)
            repository.forget_other_module(prefix, device.slot, keep)
        return False
    if device.kind in ("pump_fault", "sensor_fault", "solenoid_fault"):
        _store_fault_reasons(repository, live, prefix, device)
        return False
    text = _channel_text(device.kind, payload)
    if text is None:
        return False
    if not live.keeps_channel(prefix, device.slot, device.kind):
        repository.delete_channel(prefix, device.slot, device.kind, device.channel)
        return False
    reason = live.fault_reason(prefix, device.slot, device.kind, device.channel)
    repository.save_channel(
        prefix, device.slot, device.kind, device.channel, text, received_at, reason
    )
    repository.remember_sample(
        prefix, device.slot, device.kind, device.channel, text, received_at, object_id
    )
    return False


def _persist_pump_sample(
    repository: Repository,
    live: LiveState,
    prefix: str,
    device: DeviceTopic,
    topic: str,
    payload: str,
    received_at: datetime,
    bindings: list,
) -> None:
    """Log one pump sample and keep the latest accepted text.

    The line is stored even when the text is repeated or rejected.
    A rejected sample does not replace the last good one. An empty
    slot, or a slot online as another module, drops the stored sample.
    History is not touched, and this does not publish a command.

    Args:
        repository: Open repository.
        live: Reported cache, already updated with this message.
        prefix: Controller topic prefix.
        device: Parsed now, cycle, or totals topic.
        topic: Full MQTT topic.
        payload: Raw payload text.
        received_at: When the message was handled.
        bindings: Yard links at this moment.
    """
    object_id = object_for_message(bindings, prefix, device.slot, "pump", None)
    repository.append_mqtt_log(
        prefix, device.slot, "in", topic, payload.strip(), object_id, received_at
    )
    part = {"pump_now": "now", "pump_cycle": "cycle", "pump_totals": "totals"}[device.kind]
    parser = {"now": parse_pump_now, "cycle": parse_pump_cycle, "totals": parse_pump_totals}[part]
    text = payload.strip()
    keeps = live.keeps_channel(prefix, device.slot, "pump")
    if parser(text) is None or not keeps:
        if not keeps:
            repository.delete_pump_sample(prefix, device.slot)
        return
    repository.save_pump_sample(prefix, device.slot, part, text, received_at)


def _persist_solenoid_sample(
    repository: Repository,
    live: LiveState,
    prefix: str,
    device: DeviceTopic,
    topic: str,
    payload: str,
    received_at: datetime,
    bindings: list,
) -> None:
    """Log one solenoid sample and keep the latest accepted text.

    The line is stored even when the text is repeated or rejected.
    A rejected sample does not replace the last good one. An empty
    slot, or a slot online as another module, drops every stored
    sample on that slot. History is not touched, and this does not
    publish a command or change the wanted bit.

    Args:
        repository: Open repository.
        live: Reported cache, already updated with this message.
        prefix: Controller topic prefix.
        device: Parsed cycle or totals topic.
        topic: Full MQTT topic.
        payload: Raw payload text.
        received_at: When the message was handled.
        bindings: Yard links at this moment.
    """
    object_id = object_for_message(bindings, prefix, device.slot, "solenoid", device.channel)
    repository.append_mqtt_log(
        prefix, device.slot, "in", topic, payload.strip(), object_id, received_at
    )
    part = {"solenoid_cycle": "cycle", "solenoid_totals": "totals"}[device.kind]
    parser = {"cycle": parse_solenoid_cycle, "totals": parse_solenoid_totals}[part]
    text = payload.strip()
    keeps = live.keeps_channel(prefix, device.slot, "solenoid")
    if device.channel is None or parser(text) is None or not keeps:
        if not keeps:
            repository.delete_solenoid_samples(prefix, device.slot)
        return
    repository.save_solenoid_sample(prefix, device.slot, device.channel, part, text, received_at)


def _store_fault_reasons(
    repository: Repository,
    live: LiveState,
    prefix: str,
    device: DeviceTopic,
) -> None:
    """Write the reasons live just stored onto existing channel rows.

    A missing channel row is left absent. The next channel payload
    writes the reason it finds in the cache. History is not touched.

    Args:
        repository: Open repository.
        live: Reported cache, already updated with this message.
        prefix: Controller topic prefix.
        device: Parsed pump-fault, sensor-fault, or solenoid-fault topic.
    """
    if device.kind == "pump_fault":
        repository.set_fault_reasons(
            prefix,
            device.slot,
            "pump",
            [(None, live.fault_reason(prefix, device.slot, "pump", None))],
        )
        return
    if device.kind == "solenoid_fault":
        repository.set_fault_reasons(
            prefix,
            device.slot,
            "solenoid",
            [
                (channel, live.fault_reason(prefix, device.slot, "solenoid", channel))
                for channel in range(1, 17)
            ],
        )
        return
    repository.set_fault_reasons(
        prefix,
        device.slot,
        "sensor",
        [
            (channel, live.fault_reason(prefix, device.slot, "sensor", channel))
            for channel in range(1, 17)
        ],
    )


def _channel_text(kind: str, payload: str) -> str | None:
    """Parse a channel payload into canonical text.

    Args:
        kind: ``sensor``, ``solenoid``, or ``pump``.
        payload: Raw MQTT text.

    Returns:
        Canonical text, or None when the firmware would ignore it.
    """
    if kind == "sensor":
        sample = parse_sensor_payload(payload)
        if sample is None:
            return None
        if sample.status == "connected":
            return f"connected {sample.value}"
        return sample.status
    if kind == "solenoid":
        return parse_solenoid_payload(payload)
    if kind == "pump":
        return parse_pump_payload(payload)
    return None


def app_from_env() -> FastAPI:
    """Build the app from ``WATERING_CONFIG`` or ``./config.toml``.

    Returns:
        The process application, including the MQTT task.
    """
    logging.basicConfig(level=logging.INFO)
    return create_app(
        load_config(config_path()),
        weather_client=OpenMeteoClient(),
        start_weather=True,
        page_dist=default_page_dist(),
    )


def main() -> None:
    """Run uvicorn with the bind address from the config file."""
    config = load_config(config_path())
    _LOG.info("watching prefixes %s", ", ".join(config.prefixes) or "(none)")
    uvicorn.run(
        app_from_env,
        factory=True,
        host=config.bind,
        port=config.port,
    )
