"""Long-running MQTT session.

Imports of the MQTT library stay in this module so tests that never open a
broker do not need a connection. The session subscribes to status topics
and publishes command messages from the HTTP thread.

The session runs on its own thread. Uvicorn on Windows uses a proactor loop,
and that loop refuses the socket callbacks paho-mqtt uses. A selector loop
accepts them.
"""

from __future__ import annotations

import asyncio
import logging
import sys
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime

import aiomqtt

from watering_dashboard.config import AppConfig
from watering_dashboard.domain.repeater import Outbound
from watering_dashboard.mqtt_adapter.subscribe import subscribe_status

_LOG = logging.getLogger(__name__)


def loop_for_mqtt() -> asyncio.AbstractEventLoop:
    """Create the loop the MQTT client can register sockets on.

    Returns:
        A selector loop on Windows. The process default elsewhere.
        ``ProactorEventLoop.remove_writer`` raises ``NotImplementedError``,
        which is the failure seen when aiomqtt runs on uvicorn's loop.
    """
    if sys.platform == "win32":
        return asyncio.SelectorEventLoop()
    return asyncio.new_event_loop()


@dataclass(frozen=True)
class _Publish:
    """A batch of command publishes."""

    outbounds: tuple[Outbound, ...]


@dataclass(frozen=True)
class _Filter:
    """Subscribe or unsubscribe one controller."""

    prefix: str
    remove: bool


class MqttWatchThread:
    """MQTT session beside the HTTP server thread."""

    def __init__(
        self,
        config: AppConfig,
        ingest: Callable[[str, str, datetime], None],
        clock_now: Callable[[], datetime],
        set_connected: Callable[[bool], None],
        prefixes: Callable[[], Sequence[str]],
        on_connected: Callable[[], None],
    ) -> None:
        """Store the session arguments. The thread starts on ``start``.

        Args:
            config: Broker address and credentials.
            ingest: Called with topic, text, and the receive time.
            clock_now: UTC now, read in this adapter rather than in the domain.
            set_connected: Updates the flag ``GET /api/health`` reports.
            prefixes: Registered controller prefixes at connect time.
            on_connected: Called on the MQTT thread after subscribe. The
                HTTP side hops back to its own loop before publishing.
        """
        self._config = config
        self._ingest = ingest
        self._clock_now = clock_now
        self._set_connected = set_connected
        self._prefixes = prefixes
        self._on_connected = on_connected
        self._stop = threading.Event()
        self._pending_lock = threading.Lock()
        self._pending: list[_Publish | _Filter] = []
        self._loop: asyncio.AbstractEventLoop | None = None
        self._queue: asyncio.Queue[_Publish | _Filter] | None = None
        self._stopped: asyncio.Future[None] | None = None
        self._thread = threading.Thread(
            target=self._run,
            name="mqtt-watch",
            daemon=True,
        )

    def start(self) -> None:
        """Start the session thread."""
        self._thread.start()

    def close(self) -> None:
        """Ask the session to disconnect and wait for the thread.

        Nothing is published from here. The firmware clocks are the
        fail-safe after the process stops.
        """
        self._stop.set()
        loop = self._loop
        if loop is not None and loop.is_running():
            loop.call_soon_threadsafe(self._signal_stop)
        self._thread.join(timeout=10)

    def submit(self, outbounds: list[Outbound]) -> None:
        """Queue command publishes.

        Args:
            outbounds: Messages already checked by the repeater.
        """
        if outbounds:
            self._send(_Publish(tuple(outbounds)))

    def subscribe_prefix(self, prefix: str) -> None:
        """Subscribe to one more controller when the session is up.

        Args:
            prefix: Controller topic prefix.
        """
        self._send(_Filter(prefix, False))

    def unsubscribe_prefix(self, prefix: str) -> None:
        """Unsubscribe one controller.

        Args:
            prefix: Controller topic prefix.
        """
        self._send(_Filter(prefix, True))

    def _send(self, item: _Publish | _Filter) -> None:
        """Hand one command to the MQTT loop, or hold it until the loop exists.

        Args:
            item: Publish batch or subscription change.
        """
        with self._pending_lock:
            loop = self._loop
            queue = self._queue
            if loop is not None and queue is not None and loop.is_running():
                loop.call_soon_threadsafe(queue.put_nowait, item)
                return
            self._pending.append(item)

    def _signal_stop(self) -> None:
        """Finish the wait inside the MQTT loop.

        Called on that loop.
        """
        stopped = self._stopped
        if stopped is not None and not stopped.done():
            stopped.set_result(None)

    def _run(self) -> None:
        """Own the selector loop until ``close``."""
        loop = loop_for_mqtt()
        self._loop = loop
        asyncio.set_event_loop(loop)
        try:
            loop.run_until_complete(self._serve())
        except Exception:
            _LOG.exception("mqtt thread stopped")
        finally:
            try:
                loop.run_until_complete(loop.shutdown_asyncgens())
            except Exception:
                _LOG.exception("mqtt loop shutdown failed")
            loop.close()

    async def _serve(self) -> None:
        """Run the session until ``close``.

        If ``close`` won the race before this wait existed, return without
        connecting.
        """
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[_Publish | _Filter] = asyncio.Queue()
        with self._pending_lock:
            self._queue = queue
            pending = list(self._pending)
            self._pending.clear()
        for item in pending:
            queue.put_nowait(item)
        self._stopped = loop.create_future()
        if self._stop.is_set():
            return
        task = asyncio.create_task(
            run_watch_session(
                self._config,
                self._ingest,
                self._clock_now,
                self._set_connected,
                self._prefixes,
                self._on_connected,
                queue,
            )
        )
        try:
            await self._stopped
        finally:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass


async def run_watch_session(
    config: AppConfig,
    ingest: Callable[[str, str, datetime], None],
    clock_now: Callable[[], datetime],
    set_connected: Callable[[bool], None],
    prefixes: Callable[[], Sequence[str]],
    on_connected: Callable[[], None],
    commands: asyncio.Queue[_Publish | _Filter],
) -> None:
    """Subscribe, publish commands, and apply messages until cancelled.

    Args:
        config: Broker address and credentials.
        ingest: Called on the MQTT task with topic, text, and the receive time.
        clock_now: UTC now, read in this adapter rather than in the domain.
        set_connected: Updates the flag ``GET /api/health`` reports.
        prefixes: Registered prefixes. Read again on each reconnect.
        on_connected: Notifies the HTTP side that a heartbeat may be sent.
        commands: Publishes and subscription changes from the HTTP side.
    """
    while True:
        try:
            async with aiomqtt.Client(
                hostname=config.mqtt_host,
                port=config.mqtt_port,
                username=config.mqtt_username or None,
                password=config.mqtt_password or None,
            ) as client:
                await subscribe_status(client, prefixes())
                set_connected(True)
                _LOG.info("mqtt connected to %s:%s", config.mqtt_host, config.mqtt_port)
                on_connected()
                reader = asyncio.create_task(_read(client, ingest, clock_now))
                writer = asyncio.create_task(_write(client, commands))
                try:
                    done, _pending = await asyncio.wait(
                        {reader, writer},
                        return_when=asyncio.FIRST_EXCEPTION,
                    )
                    for finished in done:
                        error = finished.exception()
                        if error is not None:
                            raise error
                finally:
                    reader.cancel()
                    writer.cancel()
                    await asyncio.gather(reader, writer, return_exceptions=True)
        except asyncio.CancelledError:
            set_connected(False)
            raise
        except aiomqtt.MqttError:
            set_connected(False)
            _LOG.warning("mqtt disconnected; retrying")
            await asyncio.sleep(5)
        finally:
            set_connected(False)


async def _read(
    client: aiomqtt.Client,
    ingest: Callable[[str, str, datetime], None],
    clock_now: Callable[[], datetime],
) -> None:
    """Apply inbound status messages.

    Args:
        client: Connected MQTT client.
        ingest: Status callback.
        clock_now: UTC now.
    """
    async for message in client.messages:
        text = _payload_text(message.payload)
        if text is None:
            continue
        ingest(
            str(message.topic),
            text,
            clock_now(),
            retained=bool(getattr(message, "retain", False)),
        )


async def _write(client: aiomqtt.Client, commands: asyncio.Queue[_Publish | _Filter]) -> None:
    """Publish commands and apply subscription changes.

    Args:
        client: Connected MQTT client.
        commands: Work from the HTTP side. The task ends when the session
            task is cancelled.
    """
    while True:
        command = await commands.get()
        if isinstance(command, _Publish):
            for outbound in command.outbounds:
                _LOG.info("mqtt publish %s %s", outbound.topic, outbound.payload)
                await client.publish(
                    outbound.topic,
                    outbound.payload,
                    qos=outbound.qos,
                    retain=outbound.retain,
                )
            continue
        slot_topic = f"{command.prefix}/slot/#"
        controller_topic = f"{command.prefix}/controller"
        if command.remove:
            await client.unsubscribe(slot_topic)
            await client.unsubscribe(controller_topic)
        else:
            await client.subscribe(slot_topic, qos=0)
            await client.subscribe(controller_topic, qos=0)


def _payload_text(payload: object) -> str | None:
    """Decode an MQTT payload as UTF-8 text.

    Args:
        payload: Bytes or str from the client.

    Returns:
        The text, or None when the bytes are not UTF-8.
    """
    if isinstance(payload, str):
        return payload
    if isinstance(payload, bytes):
        try:
            return payload.decode("utf-8")
        except UnicodeDecodeError:
            return None
    return None
