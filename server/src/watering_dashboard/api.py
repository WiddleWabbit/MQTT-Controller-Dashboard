"""HTTP and WebSocket surface for the read-only watcher.

There are no command routes. A client frame on the socket is ignored.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Callable
from datetime import datetime
from urllib.parse import urlparse

from fastapi import FastAPI, WebSocket
from fastapi.responses import JSONResponse

from watering_dashboard.domain.live import LiveState


class SnapshotHub:
    """Fan-out of live snapshots to open WebSocket queues."""

    def __init__(self) -> None:
        """Start with no listeners."""
        self._queues: list[asyncio.Queue[None]] = []

    def register(self) -> asyncio.Queue[None]:
        """Add a listener.

        Returns:
            A queue that receives one item each time the cache changes.
        """
        queue: asyncio.Queue[None] = asyncio.Queue()
        self._queues.append(queue)
        return queue

    def unregister(self, queue: asyncio.Queue[None]) -> None:
        """Drop a listener.

        Args:
            queue: Queue returned by ``register``.
        """
        if queue in self._queues:
            self._queues.remove(queue)

    def notify(self) -> None:
        """Wake every listener. The handler reads a fresh snapshot itself."""
        for queue in list(self._queues):
            queue.put_nowait(None)


def origin_allowed(origin: str | None, host: str | None) -> bool:
    """Decide whether a browser ``Origin`` may open the status socket.

    Args:
        origin: ``Origin`` header. None or empty is a non-browser client.
        host: Request ``Host`` header, including the port when present.

    Returns:
        True when the origin is absent or its host equals ``Host``.
    """
    if origin is None or origin == "":
        return True
    if host is None or host == "":
        return False
    return urlparse(origin).netloc == host


def build_api(
    live: LiveState,
    clock_now: Callable[[], datetime],
    mqtt_connected: Callable[[], bool],
    hub: SnapshotHub,
    document: Callable[[], dict],
) -> FastAPI:
    """Build the read API over an existing live cache.

    Args:
        live: Reported-state cache.
        clock_now: UTC now for stale checks. Kept for callers that share
            the clock with the document.
        mqtt_connected: Current broker session flag.
        hub: Wakes sockets after the cache changes.
        document: Builds the live JSON, including desired state.

    Returns:
        The FastAPI application. It does not start MQTT.
    """
    del clock_now
    app = FastAPI(title="Watering dashboard")
    app.state.live = live
    app.state.hub = hub

    def frame() -> dict:
        """Take a snapshot and mark it as a WebSocket frame when sent.

        Returns:
            The live document.
        """
        return document()

    @app.get("/api/health")
    def health() -> dict:
        """Report process and broker liveness.

        Returns:
            ``ok`` and whether MQTT is connected. No tank readings.
        """
        return {"ok": True, "mqtt_connected": mqtt_connected()}

    @app.get("/api/live")
    def get_live() -> dict:
        """Return the current watch snapshot.

        Returns:
            Slots, reported channels, desired bits, and cutoff alarms.
        """
        return frame()

    @app.get("/api/controllers")
    def get_controllers() -> dict:
        """Return registered prefixes with the slots and channels last seen.

        Returns:
            One entry per configured prefix.
        """
        snapshot = frame()
        controllers = []
        named = {
            item["prefix"]: item["name"]
            for item in snapshot.get("controllers", [])
            if isinstance(item, dict)
        }
        for prefix in snapshot["prefixes"]:
            controllers.append(
                {
                    "prefix": prefix,
                    "name": named.get(prefix, prefix),
                    "slots": [
                        slot for slot in snapshot["slots"] if slot["prefix"] == prefix
                    ],
                    "channels": [
                        channel
                        for channel in snapshot["reported"]
                        if channel["prefix"] == prefix
                    ],
                }
            )
        return {"controllers": controllers}

    @app.websocket("/api/ws")
    async def watch_socket(websocket: WebSocket) -> None:
        """Push snapshots. Ignore every client frame except disconnect.

        Args:
            websocket: The upgrade request.
        """
        origin = websocket.headers.get("origin")
        host = websocket.headers.get("host")
        if not origin_allowed(origin, host):
            await websocket.send_denial_response(
                JSONResponse({"error": "origin"}, status_code=403)
            )
            return
        await websocket.accept()
        queue = hub.register()
        pump = asyncio.create_task(_pump(websocket, queue, frame))
        try:
            await websocket.send_json({"type": "snapshot", **frame()})
            await _drain(websocket)
        finally:
            pump.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await pump
            hub.unregister(queue)

    return app


async def _pump(
    websocket: WebSocket,
    queue: asyncio.Queue[None],
    frame: Callable[[], dict],
) -> None:
    """Send a fresh snapshot each time the cache changes.

    Args:
        websocket: Accepted socket.
        queue: Wakeups from the hub.
        frame: Builds the current snapshot.
    """
    while True:
        await queue.get()
        await websocket.send_json({"type": "snapshot", **frame()})


async def _drain(websocket: WebSocket) -> None:
    """Read and drop client frames until the browser disconnects.

    Args:
        websocket: Accepted socket.
    """
    while True:
        message = await websocket.receive()
        if message["type"] == "websocket.disconnect":
            return
