"""Read API and WebSocket for the watcher."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from watering_dashboard.api import origin_allowed
from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig, load_config
from watering_dashboard.mqtt_adapter.subscribe import subscribe_status

_T0 = datetime(2026, 9, 26, 12, 0, tzinfo=timezone.utc)


class _Clock:
    """Manual clock for stale checks."""

    def __init__(self) -> None:
        """Start at the fixture instant."""
        self.instant = _T0

    def now(self) -> datetime:
        """Return the pinned instant.

        Returns:
            The current test time.
        """
        return self.instant


class _FakeMqtt:
    """Records subscribe calls and has no publish method the watcher uses."""

    def __init__(self) -> None:
        """Start with an empty subscription list."""
        self.subscriptions: list[tuple[str, int]] = []
        self.publishes: list[object] = []

    async def subscribe(self, topic: str, qos: int = 0) -> None:
        """Record one filter.

        Args:
            topic: MQTT filter.
            qos: Subscription QoS.
        """
        self.subscriptions.append((topic, qos))

    async def publish(self, *args: object) -> None:
        """Record a publish the watcher must not make.

        Args:
            args: Ignored publish arguments.
        """
        self.publishes.append(args)


def _config(sqlite_path: str = "") -> AppConfig:
    """Return a config that subscribes to the stock firmware prefix.

    Args:
        sqlite_path: Database file. Empty uses a private memory database.

    Returns:
        Settings with no real broker connection.
    """
    return AppConfig(
        bind="127.0.0.1",
        port=8080,
        cookie_secure=False,
        mqtt_host="127.0.0.1",
        mqtt_port=1883,
        mqtt_username="dashboard",
        mqtt_password="replace-me",
        prefixes=("watering",),
        sqlite_path=sqlite_path,
    )


class _FastHasher:
    """Stand-in hasher so API tests do not run argon2."""

    def hash(self, password: str) -> str:
        """Store the password with a prefix.

        Args:
            password: Operator password.

        Returns:
            A reversible stand-in hash.
        """
        return f"fast:{password}"

    def verify(self, stored: str, password: str) -> bool:
        """Compare a stand-in hash.

        Args:
            stored: Value from ``hash``.
            password: Presented password.

        Returns:
            True when the password matches.
        """
        return stored == f"fast:{password}"


def _client_app(sqlite_path: str = ""):
    """Build an app whose passwords do not use argon2.

    Args:
        sqlite_path: Database file. Empty uses memory.

    Returns:
        The application.
    """
    return create_app(
        _config(sqlite_path),
        start_mqtt=False,
        hasher=_FastHasher(),
        login_delay=_no_delay,
    )


async def _no_delay(seconds: float) -> None:
    """Record that a login wait was requested and return immediately.

    Args:
        seconds: The delay the production path would sleep.
    """
    _no_delay.calls.append(seconds)  # type: ignore[attr-defined]


_no_delay.calls = []  # type: ignore[attr-defined]


def test_example_config_loads_the_stock_prefix() -> None:
    """The committed example names the watering prefix and a placeholder password."""
    path = Path(__file__).resolve().parents[2] / "config.example.toml"
    loaded = load_config(path)
    assert loaded.prefixes == ("watering",)
    assert loaded.mqtt_password == "replace-me"
    assert loaded.cookie_secure is False


def test_health_and_live_before_any_message() -> None:
    """A stopped broker is visible, and the four slots are unseen."""
    clock = _Clock()
    app = create_app(_config(), clock_now=clock.now, start_mqtt=False)
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {"ok": True, "mqtt_connected": False}
        live = client.get("/api/live").json()
        assert live["mqtt_connected"] is False
        assert live["prefixes"] == ["watering"]
        assert len(live["slots"]) == 4
        assert live["reported"] == []
        assert client.post("/api/pumps/p1/command", json={"state": "on"}).status_code == 401


def test_controller_and_slot_revisions_reach_the_page() -> None:
    """The page document carries both identities and drops the raw list."""
    app = create_app(_config(), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        app.state.ingest("watering/controller", "board 1 firmware 8", _T0)
        app.state.ingest(
            "watering/slot/1",
            "Online Sensor addr=0x10 board 2 firmware 1",
            _T0,
        )
        app.state.ingest("watering/controller", "nope", _T0)
        live = client.get("/api/live").json()
        assert "revisions" not in live
        assert live["controllers"][0]["board"] == 1
        assert live["controllers"][0]["firmware"] == 8
        slot = next(row for row in live["slots"] if row["slot"] == 1)
        assert slot["board"] == 2
        assert slot["firmware"] == 1
        assert slot["state"] == "online"


def test_injected_message_is_on_the_live_snapshot() -> None:
    """Ingest updates the document the page reads."""
    clock = _Clock()
    app = create_app(_config(), clock_now=clock.now, start_mqtt=False)
    with TestClient(app) as client:
        app.state.ingest("watering/slot/1/pump", "off", _T0)
        reported = client.get("/api/live").json()["reported"]
        assert reported[0]["payload"] == "off"
        assert reported[0]["stale"] is False
        clock.instant = _T0 + timedelta(seconds=180)
        assert client.get("/api/live").json()["reported"][0]["stale"] is True


def test_fault_reason_is_live_logged_and_not_a_history_sample(tmp_path: Path) -> None:
    """A pump reason survives restart, and the fault topic is not a sample."""
    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    path = tmp_path / "dashboard.sqlite"
    app = create_app(_config(str(path)), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        _feed(app, client, "watering/slot/1/sensor/1", "off", _T0)
        _feed(app, client, "watering/slot/1/sensor/2", "fault", _T0)
        _feed(app, client, "watering/slot/1/sensors/fault", "2 none overcurrent", _T0)
        _feed(app, client, "watering/slot/1/sensors/fault", "nope", _T0)
        sensors = {
            row["channel"]: row["fault_reason"]
            for row in client.get("/api/live").json()["reported"]
            if row["kind"] == "sensor"
        }
        assert sensors == {1: None, 2: "overcurrent"}
        _feed(app, client, "watering/slot/1/pump", "fault", _T0)
        _feed(app, client, "watering/slot/1/pump/fault", "slow-start 0", _T0)
        pump = next(row for row in client.get("/api/live").json()["reported"] if row["kind"] == "pump")
        assert pump["payload"] == "fault"
        assert pump["fault_reason"] == "slow-start"
        messages = client.get("/api/controllers/watering/slots/1/log").json()["messages"]
        assert [row["payload"] for row in messages if row["topic"].endswith("/pump/fault")] == ["slow-start 0"]
    app = create_app(_config(str(path)), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        pump = next(row for row in client.get("/api/live").json()["reported"] if row["kind"] == "pump")
        assert pump["fault_reason"] == "slow-start"
        _feed(app, client, "watering/slot/1/pump", "off", _T0 + timedelta(seconds=1))
        pump = next(row for row in client.get("/api/live").json()["reported"] if row["kind"] == "pump")
        assert pump["fault_reason"] is None
        _feed(app, client, "watering/slot/1/sensors/fault", "unavailable", _T0 + timedelta(seconds=1))
        sensors = [
            row["fault_reason"]
            for row in client.get("/api/live").json()["reported"]
            if row["kind"] == "sensor"
        ]
        assert sensors == [None, None]
    connection = connect(str(path))
    repository = Repository(connection)
    points = repository.samples_between("watering", 1, "pump", None, _T0, _T0 + timedelta(hours=1))
    assert [point.payload for point in points] == ["fault", "off"]
    connection.close()


def test_pump_stats_are_logged_shown_and_do_not_command(tmp_path: Path) -> None:
    """Now, cycle, and totals reach the page and the log, and leave the schedule idle."""
    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    sunday = datetime(2026, 11, 1, 23, 50, tzinfo=timezone.utc)
    monday = datetime(2026, 11, 2, 0, 10, tzinfo=timezone.utc)
    path = tmp_path / "dashboard.sqlite"
    clock = _Clock()
    clock.instant = sunday
    app = create_app(
        _config(str(path)),
        clock_now=clock.now,
        start_mqtt=False,
        hasher=_FastHasher(),
        login_delay=_no_delay,
    )
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", sunday)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", sunday)
        _feed(app, client, "watering/slot/2", "Online Pump addr=0x11", sunday)
        _feed(app, client, "watering/slot/2/pump", "off", sunday)
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    _zone_binding(),
                    {
                        "object_id": "pump-house",
                        "prefix": "watering",
                        "slot": 2,
                        "channel": 1,
                        "kind": "pump",
                    },
                ],
            },
        ).status_code == 204
        assert client.post(
            "/api/schedules",
            json=_monday_schedule(start_minute=0, duration_seconds=3600),
        ).status_code == 204
        assert client.get("/api/schedules").json()["schedules"][0]["phase"] == "idle"
        app.state.publisher.outbounds.clear()
        clock.instant = monday
        _feed(app, client, "watering/slot/2/pump/now", "running 0 1 0 12000 4000 42", monday)
        _feed(app, client, "watering/slot/2/pump/now", "running 0 1 0 12000 4000 42", monday)
        _feed(app, client, "watering/slot/2/pump/cycle", "12000 0 4000 0 0 0 0 0", monday)
        _feed(app, client, "watering/slot/2/pump/totals", "0 0 12000 4000 0 0", monday)
        _feed(app, client, "watering/slot/2/pump/now", "nope", monday)
        assert app.state.publisher.outbounds == []
        assert client.get("/api/schedules").json()["schedules"][0]["phase"] == "idle"
        pump = next(row for row in client.get("/api/live").json()["reported"] if row["kind"] == "pump")
        assert pump["payload"] == "off"
        assert pump["stats"]["now"]["phase"] == "running"
        assert pump["stats"]["now"]["milliamps"] == 4000
        assert pump["stats"]["cycle"]["peak_millivolts"] == 12000
        assert pump["stats"]["totals"]["peak_milliamps"] == 4000
        logged = client.get("/api/controllers/watering/slots/2/log").json()["messages"]
        now_lines = [row for row in logged if row["topic"] == "watering/slot/2/pump/now"]
        assert [row["payload"] for row in now_lines] == ["nope", "running 0 1 0 12000 4000 42", "running 0 1 0 12000 4000 42"]
        assert all(row["object_id"] == "pump-house" for row in now_lines)
        object_log = client.get("/api/objects/pump-house/log").json()["messages"]
        assert any(row["topic"] == "watering/slot/2/pump/cycle" for row in object_log)
    app = create_app(_config(str(path)), clock_now=lambda: monday, start_mqtt=False)
    with TestClient(app) as client:
        pump = next(row for row in client.get("/api/live").json()["reported"] if row["kind"] == "pump")
        assert pump["payload"] == "off"
        assert pump["stats"]["now"]["phase"] == "running"
        assert pump["stats"]["totals"]["peak_millivolts"] == 12000
        _feed(app, client, "watering/slot/2", "Empty", monday)
        assert [row["kind"] for row in client.get("/api/live").json()["reported"]] == ["solenoid"]
        _feed(app, client, "watering/slot/2", "Online Pump addr=0x11", monday)
        _feed(app, client, "watering/slot/2/pump", "off", monday)
        restored = next(row for row in client.get("/api/live").json()["reported"] if row["kind"] == "pump")
        assert "stats" not in restored
    connection = connect(str(path))
    repository = Repository(connection)
    points = repository.samples_between("watering", 2, "pump", None, sunday, monday + timedelta(hours=1))
    assert [point.payload for point in points] == ["off", "off"]
    connection.close()


def test_swapping_in_a_pump_drops_the_previous_module() -> None:
    """An online pump removes the old channels and a solenoid hold."""
    app = create_app(_config(), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", _T0)
        _feed(app, client, "watering/slot/1/sensor/1", "disconnected", _T0)
        _on_app_thread(
            app,
            lambda: app.state.desired.restore_solenoid("watering", 1, 1, False, True, _T0),
        )
        _feed(app, client, "watering/slot/1", "Online Pump addr=0x10", _T0)
        live = client.get("/api/live").json()
        assert live["reported"] == []
        assert live["desired"] == []
        _feed(app, client, "watering/slot/1/sensor/2", "connected 1", _T0)
        assert client.get("/api/live").json()["reported"] == []
        _feed(app, client, "watering/slot/1/pump", "off", _T0)
        reported = client.get("/api/live").json()["reported"]
        assert [(row["kind"], row["payload"]) for row in reported] == [("pump", "off")]


def test_restart_drops_channels_the_slot_no_longer_is(tmp_path: Path) -> None:
    """A stored pump slot does not come back with the previous module's rows."""
    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    repository.save_slot("watering", 1, "online", "Pump", 0x10, None, None, _T0)
    repository.save_channel("watering", 1, "sensor", 1, "disconnected", _T0)
    repository.save_channel("watering", 1, "solenoid", 1, "off", _T0)
    repository.save_solenoid("watering", 1, 1, False, True, _T0)
    repository.save_slot("watering", 2, "online", "Sensor", 0x11, None, None, _T0)
    repository.save_channel("watering", 2, "sensor", 1, "connected 10", _T0)
    connection.close()
    app = create_app(_config(str(path)), start_mqtt=False)
    with TestClient(app) as client:
        live = client.get("/api/live").json()
        assert [row for row in live["reported"] if row["slot"] == 1] == []
        slot2 = [row for row in live["reported"] if row["slot"] == 2]
        assert [(row["kind"], row["payload"]) for row in slot2] == [("sensor", "connected 10")]
        assert live["desired"] == []


def test_empty_slot_unlinks_and_drops_the_channels() -> None:
    """Empty removes the bay's channels, desired bits, and yard links."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1/sensor/1", "disconnected", _T0)
        _feed(app, client, "watering/slot/1/sensor/2", "connected 6275", _T0)
        _feed(app, client, "watering/slot/1/pump", "off", _T0)
        _feed(app, client, "watering/slot/2/sensor/1", "connected 10", _T0)
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    {
                        "object_id": "tank-main",
                        "prefix": "watering",
                        "slot": 1,
                        "channel": 2,
                        "kind": "sensor",
                    },
                    {
                        "object_id": "pump-house",
                        "prefix": "watering",
                        "slot": 1,
                        "channel": 1,
                        "kind": "pump",
                    },
                    {
                        "object_id": "zone-garden",
                        "prefix": "watering",
                        "slot": 2,
                        "channel": 1,
                        "kind": "solenoid",
                    },
                    {
                        "object_id": "controller-board",
                        "prefix": "watering",
                        "slot": None,
                        "channel": None,
                        "kind": "controller",
                    },
                ],
            },
        ).status_code == 204
        _on_app_thread(
            app,
            lambda: app.state.desired.restore_pump("watering", 1, True, True, False, _T0),
        )
        _on_app_thread(
            app,
            lambda: app.state.desired.restore_pump("watering", 2, True, False, False, _T0),
        )
        app.state.publisher.outbounds.clear()
        _feed(app, client, "watering/slot/1", "Empty", _T0)
        live = client.get("/api/live").json()
        assert [row for row in live["reported"] if row["slot"] == 1] == []
        slot2 = [row for row in live["reported"] if row["slot"] == 2]
        assert [(row["kind"], row["payload"]) for row in slot2] == [("sensor", "connected 10")]
        assert [(row["slot"], row["kind"]) for row in live["desired"]] == [(2, "pump")]
        bindings = client.get("/api/bindings").json()
        assert bindings["revision"] == 3
        assert [item["object_id"] for item in bindings["items"]] == [
            "controller-board",
            "zone-garden",
        ]
        assert app.state.publisher.outbounds == []
        _feed(app, client, "watering/slot/1/pump", "on", _T0)
        again = client.get("/api/live").json()["reported"]
        assert [row for row in again if row["slot"] == 1] == []


def test_restart_clears_a_stored_empty_slot(tmp_path: Path) -> None:
    """A bay already stored as empty comes back with nothing on it."""
    from watering_dashboard.domain.bindings import Binding
    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    repository.save_slot("watering", 1, "empty", None, None, None, None, _T0)
    repository.save_channel("watering", 1, "sensor", 1, "disconnected", _T0)
    repository.save_channel("watering", 1, "pump", None, "off", _T0)
    repository.save_pump("watering", 1, True, True, False, _T0)
    repository.save_slot("watering", 2, "online", "Sensor", 0x11, None, None, _T0)
    repository.save_channel("watering", 2, "sensor", 1, "connected 10", _T0)
    revision, _items = repository.load_bindings()
    assert repository.replace_bindings(
        revision,
        [
            Binding("tank-main", "watering", 1, 1, "sensor"),
            Binding("pump-house", "watering", 1, 1, "pump"),
            Binding("zone-garden", "watering", 2, 1, "solenoid"),
            Binding("controller-board", "watering", None, None, "controller"),
        ],
        [],
        [],
    )
    connection.close()
    app = create_app(_config(str(path)), start_mqtt=False)
    with TestClient(app) as client:
        live = client.get("/api/live").json()
        assert [row for row in live["reported"] if row["slot"] == 1] == []
        slot2 = [row for row in live["reported"] if row["slot"] == 2]
        assert [(row["kind"], row["payload"]) for row in slot2] == [("sensor", "connected 10")]
        assert live["desired"] == []
        bindings = client.get("/api/bindings").json()
        assert [item["object_id"] for item in bindings["items"]] == [
            "controller-board",
            "zone-garden",
        ]


def test_injected_message_is_on_the_websocket_snapshot() -> None:
    """A socket receives the cache after an injected status message."""
    app = create_app(_config(), start_mqtt=False)
    with TestClient(app) as client:
        with client.websocket_connect("/api/ws") as socket:
            first = socket.receive_json()
            assert first["type"] == "snapshot"
            assert first["reported"] == []
            socket.send_json({"state": "on"})
            app.state.ingest("watering/slot/1/solenoid/1", "on", _T0)
            updated = socket.receive_json()
            assert updated["reported"][0]["payload"] == "on"
            assert updated["reported"][0]["kind"] == "solenoid"


def test_websocket_rejects_foreign_origin() -> None:
    """A page from another host is refused with 403 and no snapshot."""
    from starlette.testclient import WebSocketDenialResponse

    app = create_app(_config(), start_mqtt=False)
    with TestClient(app) as client:
        with pytest.raises(WebSocketDenialResponse) as refusal:
            with client.websocket_connect(
                "/api/ws",
                headers={"origin": "https://evil.example"},
            ) as socket:
                socket.receive_json()
        assert refusal.value.status_code == 403


def test_websocket_accepts_missing_and_matching_origin() -> None:
    """No Origin, and an Origin whose host equals Host, both receive a snapshot."""
    app = create_app(_config(), start_mqtt=False)
    with TestClient(app) as client:
        with client.websocket_connect("/api/ws") as socket:
            assert socket.receive_json()["type"] == "snapshot"
        with client.websocket_connect(
            "/api/ws",
            headers={"origin": "http://testserver"},
        ) as socket:
            assert socket.receive_json()["mqtt_connected"] is False


def test_uvicorn_has_a_websocket_implementation() -> None:
    """``/api/ws`` must upgrade. Without a library, uvicorn serves HTTP 404."""
    from uvicorn.protocols.websockets.auto import AutoWebSocketsProtocol

    assert AutoWebSocketsProtocol is not None


def test_origin_allowed_compares_host() -> None:
    """The helper matches the rule the socket uses."""
    assert origin_allowed(None, "pi.local:8080") is True
    assert origin_allowed("", "pi.local:8080") is True
    assert origin_allowed("http://pi.local:8080", "pi.local:8080") is True
    assert origin_allowed("https://evil.example", "pi.local:8080") is False


def test_subscribe_status_never_publishes_and_never_uses_hash() -> None:
    """The subscribe helper opens P/slot/# and P/controller."""
    import asyncio

    async def _run() -> None:
        fake = _FakeMqtt()
        topics = await subscribe_status(fake, ["watering"])
        assert topics == ["watering/slot/#", "watering/controller"]
        assert fake.subscriptions == [
            ("watering/slot/#", 0),
            ("watering/controller", 0),
        ]
        assert fake.publishes == []
        assert "#" not in topics

    asyncio.run(_run())


def _token(capsys: pytest.CaptureFixture[str]) -> str:
    """Read the most recent setup token printed to stdout.

    Args:
        capsys: Pytest capture fixture.

    Returns:
        The token text.
    """
    captured = capsys.readouterr().out
    found = [
        line.removeprefix("setup token: ")
        for line in captured.splitlines()
        if line.startswith("setup token: ")
    ]
    assert found, captured
    return found[-1]


def _feed(app: object, client: TestClient, topic: str, payload: str, at: datetime) -> None:
    """Ingest one message and wait until the server has applied it.

    Args:
        app: Application with ``ingest``.
        client: Open test client.
        topic: Full MQTT topic.
        payload: Raw payload.
        at: Receive time.
    """
    app.state.ingest(topic, payload, at)  # type: ignore[attr-defined]
    client.get("/api/health")


def _host(client: TestClient, host: str) -> None:
    """Set the address Starlette reports for the next requests.

    Args:
        client: Open test client.
        host: Client host, for example ``127.0.0.1``.
    """
    client._transport.client = (host, 50000)  # type: ignore[attr-defined]


def _on_app_thread(app: object, function: object) -> None:
    """Run a database call on the server thread.

    Args:
        app: Application whose lifespan stored ``loop``.
        function: Callable with no arguments.
    """
    import asyncio

    future = asyncio.run_coroutine_threadsafe(
        _await_call(function),
        app.state.loop,  # type: ignore[attr-defined]
    )
    future.result()


async def _await_call(function: object) -> None:
    """Call a synchronous function from the app loop.

    Args:
        function: Callable with no arguments.
    """
    function()  # type: ignore[operator]


def _site(**overrides: object) -> dict[str, object]:
    """Return the site document a fresh database serves.

    Args:
        overrides: Fields to replace.

    Returns:
        Timezone, coordinates, and the command defaults.
    """
    body: dict[str, object] = {
        "timezone": "UTC",
        "latitude": None,
        "longitude": None,
        "pump_repeat_seconds": 60,
        "pump_repeat_off": True,
        "solenoid_repeat_seconds": 60,
        "solenoid_repeat_off": True,
        "override_seconds": 7200,
        "weather_shown": True,
        "weather_fetch": True,
        "weather_interval_hours": 6,
        "weather_rain_mm": 0.5,
        "history_years": 5,
        "mqtt_retention_weeks": 2,
        "weather_fetched_at": None,
        "weather_failed_at": None,
        "weather_failure": None,
    }
    body.update(overrides)
    return body


def _setup(client: TestClient) -> None:
    """Create the operator from loopback.

    Args:
        client: Open test client.
    """
    _host(client, "127.0.0.1")
    response = client.post("/api/setup", json={"password": "correct-horse"})
    assert response.status_code == 201, response.text


def test_setup_once_then_conflict() -> None:
    """The second setup is rejected and does not replace the password."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        again = client.post("/api/setup", json={"password": "another-password"})
        assert again.status_code == 409
        assert again.json()["error"] == "setup_exists"
        assert "set-cookie" not in again.headers


def test_login_cookie_flags_http_only_samesite_lax() -> None:
    """The session cookie is host-only, httpOnly, and Lax for thirty days."""
    app = _client_app()
    with TestClient(app) as client:
        _host(client, "127.0.0.1")
        response = client.post("/api/setup", json={"password": "correct-horse"})
        cookie = response.headers["set-cookie"].lower()
        assert cookie.startswith("wd_session=")
        assert "httponly" in cookie
        assert "samesite=lax" in cookie
        assert "max-age=2592000" in cookie
        assert "path=/" in cookie
        assert "domain=" not in cookie
        assert "; secure" not in cookie
        assert client.get("/api/session").json() == {"authenticated": True, "setup_required": False}


def test_session_reports_setup_until_an_account_exists() -> None:
    """The session says setup is still required, then not, including after logout."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.get("/api/session").json() == {"authenticated": False, "setup_required": True}
        _setup(client)
        assert client.get("/api/session").json() == {"authenticated": True, "setup_required": False}
        assert client.post("/api/logout").status_code == 204
        assert client.get("/api/session").json() == {"authenticated": False, "setup_required": False}


def test_setup_from_non_loopback_requires_token(capsys: pytest.CaptureFixture[str]) -> None:
    """A guest address needs the printed token. Deleting the row mints another."""
    app = _client_app()
    with TestClient(app) as client:
        token = _token(capsys)
        _host(client, "192.0.2.8")
        missing = client.post("/api/setup", json={"password": "correct-horse"})
        wrong = client.post(
            "/api/setup",
            json={"password": "correct-horse", "setup_token": "not-the-token"},
        )
        assert missing.status_code == 401
        assert wrong.status_code == 401
        assert "set-cookie" not in missing.headers
        _host(client, "127.0.0.1")
        assert client.post("/api/setup", json={"password": "correct-horse"}).status_code == 201
        _on_app_thread(app, app.state.accounts.forget_operator)
        minted = _token(capsys)
        assert minted != token
        _host(client, "192.0.2.8")
        rejected = client.post(
            "/api/setup",
            json={"password": "correct-horse", "setup_token": token},
        )
        assert rejected.status_code == 401
        accepted = client.post(
            "/api/setup",
            json={"password": "correct-horse", "setup_token": minted},
        )
        assert accepted.status_code == 201


def test_login_waits_after_five_failures() -> None:
    """The sixth bad password waits two seconds. There is no lockout."""
    waits: list[float] = []

    async def delay(seconds: float) -> None:
        waits.append(seconds)

    app = create_app(_config(), start_mqtt=False, hasher=_FastHasher(), login_delay=delay)
    with TestClient(app) as client:
        _setup(client)
        client.cookies.clear()
        for _ in range(5):
            assert client.post("/api/login", json={"password": "wrong-password"}).status_code == 401
        assert waits == []
        assert client.post("/api/login", json={"password": "wrong-password"}).status_code == 401
        assert waits == [2]
        assert client.post("/api/login", json={"password": "correct-horse"}).status_code == 204


def test_unauthenticated_command_rejected() -> None:
    """Zone, pump, schedule, and site writes without a session do not publish."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.post("/api/zones/watering:1:1/command", json={"state": "on"}).status_code == 401
        assert client.post("/api/pumps/watering:1/command", json={"state": "on"}).status_code == 401
        assert client.post("/api/pumps/watering:1/command", json={"state": "reset"}).status_code == 401
        assert client.post("/api/sensors/watering:1:1/command", json={"state": "off"}).status_code == 401
        assert client.post("/api/sensors/watering:1:1/read", json={"state": "read"}).status_code == 401
        assert client.post("/api/tanks/tank-main/zero").status_code == 401
        assert client.post("/api/schedules", json={"name": "Morning"}).status_code == 401
        assert client.put("/api/site", json={"timezone": "UTC", "latitude": None, "longitude": None}).status_code == 401
        assert app.state.publisher.outbounds == []


def test_authenticated_command_persisted_and_handed_to_publisher() -> None:
    """A confirmed zone on is stored and published, and it does not touch the pump."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/2", "Online Pump addr=0x11", _T0)
        for offset in (1, 2, 3):
            _feed(
                app,
                client,
                "watering/slot/1/solenoid/1",
                "off",
                _T0 + timedelta(seconds=offset),
            )
        response = client.post("/api/zones/watering:1:1/command", json={"state": "on"})
        assert response.status_code == 204
        assert [(item.topic, item.payload) for item in app.state.publisher.outbounds] == [
            ("watering/solenoid", "1 on")
        ]
        desired = client.get("/api/live").json()["desired"]
        assert desired[0]["on"] is True
        assert desired[0]["manual_hold"] is True
        sent = list(app.state.publisher.outbounds)
    assert app.state.publisher.outbounds == sent


def test_inventory_reply_publishes_a_full_mask() -> None:
    """One inventory message confirms the count. An unwired output stays off."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "4 1 2 4", _T0)
        turned_on = client.post("/api/zones/watering:1:1/command", json={"state": "on"})
        assert turned_on.status_code == 204
        unwired = client.post("/api/zones/watering:1:3/command", json={"state": "on"})
        assert unwired.status_code == 204
        assert [item.payload for item in app.state.publisher.outbounds] == [
            "1 on off off off",
            "1 on off off off",
        ]
        live = client.get("/api/live").json()
        assert live["cutoff_unprotected"] == []
        assert all(channel["kind"] != "inventory" for channel in live["reported"])


def test_zone_command_before_count_is_pending() -> None:
    """The bit is stored and nothing is published while the count is open."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", _T0)
        response = client.post("/api/zones/watering:1:1/command", json={"state": "on"})
        assert response.status_code == 202
        assert response.json() == {"pending_hardware": True}
        assert app.state.publisher.outbounds == []
        live = client.get("/api/live").json()
        assert live["desired"][0]["on"] is True
        assert {"prefix": "watering", "slot": 1} in live["cutoff_unprotected"]


def test_fault_rejects_on_and_reset_publishes_off_then_reset() -> None:
    """On during a fault publishes nothing. Reset publishes off, then reset."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Pump addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/pump", "fault", _T0)
        rejected = client.post("/api/pumps/watering:1/command", json={"state": "on"})
        assert rejected.status_code == 409
        assert rejected.json() == {"error": "pump_fault"}
        assert app.state.publisher.outbounds == []
        reset = client.post("/api/pumps/watering:1/command", json={"state": "reset"})
        assert reset.status_code == 204
        assert [item.payload for item in app.state.publisher.outbounds] == ["1 off", "1 reset"]
        _feed(app, client, "watering/slot/1/pump", "off", _T0 + timedelta(seconds=1))
        idle = client.post("/api/pumps/watering:1/command", json={"state": "reset"})
        assert idle.status_code == 409


def test_solenoid_reports_are_logged_and_only_the_status_word_is_history(tmp_path: Path) -> None:
    """The fault word is a report. The list, cycle, and totals are only a log."""
    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    path = tmp_path / "dashboard.sqlite"
    app = create_app(_config(str(path)), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        _setup(client)
        assert client.put("/api/bindings", json={"revision": 1, "items": [_zone_binding()]}).status_code == 204
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1", "fault", _T0)
        _feed(app, client, "watering/slot/1/solenoids/fault", "1 dropout", _T0)
        _feed(app, client, "watering/slot/1/solenoids/fault", "nope", _T0)
        app.state.publisher.outbounds.clear()
        _feed(app, client, "watering/slot/1/solenoid/1/cycle", "live 120 4 1 80 160 40 12", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1/cycle", "live 120 4 1 80 160 40 12", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1/cycle", "nope", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1/totals", "3 120 2 40 110", _T0)
        assert app.state.publisher.outbounds == []
        row = client.get("/api/live").json()["reported"][0]
        assert row["payload"] == "fault"
        assert row["fault_reason"] == "dropout"
        assert row["stats"]["cycle"]["average_hold_milliamps"] == 120
        assert row["stats"]["cycle"]["phase"] == "live"
        assert row["stats"]["totals"]["holds"] == 3
        assert "now" not in row["stats"]
        logged = client.get("/api/objects/zone-garden/log").json()["messages"]
        cycles = [item["payload"] for item in logged if item["topic"].endswith("/cycle")]
        assert cycles == ["nope", "live 120 4 1 80 160 40 12", "live 120 4 1 80 160 40 12"]
    app = create_app(_config(str(path)), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        row = client.get("/api/live").json()["reported"][0]
        assert row["payload"] == "fault"
        assert row["fault_reason"] == "dropout"
        assert row["stats"]["totals"]["average_hold_milliamps"] == 110
        _feed(app, client, "watering/slot/1", "Empty", _T0)
        assert client.get("/api/live").json()["reported"] == []
    connection = connect(str(path))
    repository = Repository(connection)
    points = repository.samples_between(
        "watering", 1, "solenoid", 1, _T0, _T0 + timedelta(hours=1)
    )
    assert [point.payload for point in points] == ["off", "fault"]
    connection.close()


def test_solenoid_fault_rejects_on_and_reset_publishes_only_reset() -> None:
    """On during a fault leaves the wanted bit. Reset publishes one reset line."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "2 1 2", _T0)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", _T0)
        _feed(app, client, "watering/slot/1/solenoid/2", "off", _T0)
        turned = client.post("/api/zones/watering:1:1/command", json={"state": "on"})
        assert turned.status_code == 204
        _feed(app, client, "watering/slot/1/solenoid/1", "fault", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "2 2", _T0)
        before = len(app.state.publisher.outbounds)
        rejected = client.post("/api/zones/watering:1:1/command", json={"state": "on"})
        assert rejected.status_code == 409
        assert rejected.json() == {"error": "solenoid_fault"}
        assert _new_outbounds(app, before) == []
        wanted = {
            row["channel"]: row["on"]
            for row in client.get("/api/live").json()["desired"]
            if row["kind"] == "solenoid"
        }
        assert wanted[1] is True
        sibling = client.post("/api/zones/watering:1:2/command", json={"state": "on"})
        assert sibling.status_code == 204
        assert _new_outbounds(app, before) == [("watering/solenoid", "1 off on")]
        opened = client.post("/api/zones/watering:1:1/command", json={"state": "off"})
        assert opened.status_code == 204
        assert _new_outbounds(app, before)[-1] == ("watering/solenoid", "1 off on")
        held = {
            row["channel"]: row["on"]
            for row in client.get("/api/live").json()["desired"]
            if row["kind"] == "solenoid"
        }
        assert held == {1: False, 2: True}
        before = len(app.state.publisher.outbounds)
        reset = client.post("/api/zones/watering:1:1/command", json={"state": "reset"})
        assert reset.status_code == 204
        assert _new_outbounds(app, before) == [("watering/solenoid", "1 1 reset")]
        after = {
            row["channel"]: row["on"]
            for row in client.get("/api/live").json()["desired"]
            if row["kind"] == "solenoid"
        }
        assert after == held
        _feed(app, client, "watering/slot/1/solenoid/1", "off", _T0 + timedelta(seconds=1))
        idle = client.post("/api/zones/watering:1:1/command", json={"state": "reset"})
        assert idle.status_code == 409
        assert idle.json() == {"error": "not_fault"}


def _new_outbounds(app: object, before: int) -> list[tuple[str, str]]:
    """Return publishes recorded after ``before``.

    Args:
        app: Application whose recorder holds every command.
        before: Length of that list at the start of the step.

    Returns:
        Topic and payload pairs.
    """
    sent = app.state.publisher.outbounds  # type: ignore[attr-defined]
    return [(item.topic, item.payload) for item in sent[before:]]


def test_sensor_default_on_override_read_reset_and_zero() -> None:
    """A sensor input is turned on when it reports off, and a manual off sticks.

    Zero stores the unclamped litres. History and the report then use it.
    """
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        stored = client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    {
                        "object_id": "tank-main",
                        "prefix": "watering",
                        "slot": 1,
                        "channel": 1,
                        "kind": "sensor",
                    }
                ],
            },
        )
        assert stored.status_code == 204, stored.text
        tank = next(item for item in client.get("/api/layout").json()["objects"] if item["id"] == "tank-main")
        assert "zero_litres" not in tank
        assert client.post("/api/tanks/tank-main/zero").status_code == 409
        assert client.post("/api/tanks/missing/zero").json()["error"] == "not_found"

        before = len(app.state.publisher.outbounds)
        held = client.post("/api/sensors/watering:1:2/command", json={"state": "off"})
        assert held.status_code == 202
        assert _new_outbounds(app, before) == []
        read = client.post("/api/sensors/watering:1:1/read", json={"state": "read"})
        assert read.status_code == 204
        assert _new_outbounds(app, before) == [("watering/sensor/read", "1 1")]

        _feed(app, client, "watering/slot/1", "Online Sensor addr=0x10", _T0)
        assert ("watering/sensor/connected", "1") in _new_outbounds(app, 0)
        _feed(app, client, "watering/slot/1/sensors", "3", _T0)
        turned = [payload for topic, payload in _new_outbounds(app, 0) if topic == "watering/sensor"]
        assert "1 1 on" not in turned
        assert "1 2 off" in turned
        assert "1 3 on" not in turned
        assert "1 2 on" not in turned

        _feed(app, client, "watering/slot/1/sensor/1", "on 12000", _T0)
        live = client.get("/api/live").json()
        level = next(item for item in live["levels"] if item["object_id"] == "tank-main")
        assert level["litres"] == 500
        reported = next(row for row in live["reported"] if row["kind"] == "sensor" and row["channel"] == 1)
        assert reported["payload"] == "connected 12000"
        assert client.post("/api/sensors/watering:1:4/command", json={"state": "on"}).status_code == 400

        zeroed = client.post("/api/tanks/tank-main/zero")
        assert zeroed.status_code == 204
        tank = next(item for item in client.get("/api/layout").json()["objects"] if item["id"] == "tank-main")
        assert tank["zero_litres"] == 500
        level = next(item for item in client.get("/api/live").json()["levels"] if item["object_id"] == "tank-main")
        assert level["litres"] == 0

        window = {
            "from": (_T0 - timedelta(hours=1)).isoformat(),
            "to": (_T0 + timedelta(hours=1)).isoformat(),
        }
        history = client.get("/api/history", params={"object_id": "tank-main", **window})
        assert history.status_code == 200, history.text
        assert history.json()["points"][0]["litres"] == 0

        layout = client.get("/api/layout").json()
        for item in layout["objects"]:
            if item["id"] == "tank-main":
                item["zero_litres"] = 200
        assert client.put("/api/layout", json=layout).status_code == 204
        history = client.get("/api/history", params={"object_id": "tank-main", **window})
        assert history.json()["points"][0]["litres"] == 300
        report = client.get(
            "/api/reports",
            params={"from": _T0.isoformat(), "to": (_T0 + timedelta(days=1)).isoformat()},
        )
        assert report.status_code == 200, report.text
        assert report.json()["tanks"][0]["days"][0]["end_l"] == 300

        before = len(app.state.publisher.outbounds)
        _feed(app, client, "watering/slot/1/sensor/1", "off", _T0 + timedelta(seconds=1))
        assert ("watering/sensor", "1 1 on") in _new_outbounds(app, before)

        _feed(app, client, "watering/slot/1/sensor/1", "fault", _T0 + timedelta(seconds=2))
        before = len(app.state.publisher.outbounds)
        blocked = client.post("/api/sensors/watering:1:1/command", json={"state": "on"})
        assert blocked.status_code == 409
        assert blocked.json()["error"] == "sensor_fault"
        assert _new_outbounds(app, before) == []
        reset = client.post("/api/sensors/watering:1:1/command", json={"state": "reset"})
        assert reset.status_code == 204
        assert _new_outbounds(app, before) == [("watering/sensor", "1 1 reset")]
        wanted = [
            row for row in client.get("/api/live").json()["desired"] if row["kind"] == "sensor"
        ]
        assert wanted == [
            {
                "prefix": "watering",
                "slot": 1,
                "kind": "sensor",
                "channel": 2,
                "on": False,
                "manual_hold": True,
            }
        ]
        reported = client.get("/api/live").json()["reported"]
        assert all(row["kind"] != "sensor_inventory" for row in reported)

        before = len(app.state.publisher.outbounds)
        _feed(app, client, "watering/slot/1/sensor/2", "connected 10", _T0 + timedelta(seconds=3))
        assert ("watering/sensor", "1 2 off") in _new_outbounds(app, before)

        layout = client.get("/api/layout").json()
        for item in layout["objects"]:
            if item["id"] == "zone-garden":
                item["zero_litres"] = 1
        assert client.put("/api/layout", json=layout).status_code == 400


def test_sensor_override_survives_restart(tmp_path: Path) -> None:
    """A manual off is still off after the process opens the file again."""
    database = str(tmp_path / "dashboard.sqlite")
    app = _client_app(database)
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Sensor addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/sensors", "3", _T0)
        assert client.post("/api/sensors/watering:1:1/command", json={"state": "off"}).status_code == 204
        _feed(app, client, "watering/slot/1/sensor/1", "off", _T0)
    reopened = _client_app(database)
    with TestClient(reopened) as client:
        _setup_skipped = client.get("/api/session").json()["authenticated"] is False
        assert _setup_skipped
        client._transport.client = ("127.0.0.1", 50000)  # type: ignore[attr-defined]
        assert client.post("/api/login", json={"password": "correct-horse"}).status_code == 204
        wanted = [row for row in client.get("/api/live").json()["desired"] if row["kind"] == "sensor"]
        assert wanted[0]["channel"] == 1
        assert wanted[0]["manual_hold"] is True
        before = len(reopened.state.publisher.outbounds)
        _feed(reopened, client, "watering/slot/1/sensors", "3", _T0)
        payloads = [payload for _topic, payload in _new_outbounds(reopened, before)]
        assert payloads == []
        before = len(reopened.state.publisher.outbounds)
        _feed(reopened, client, "watering/slot/1/sensor/1", "connected 12000", _T0)
        assert ("watering/sensor", "1 1 off") in _new_outbounds(reopened, before)


def test_logged_in_page_can_register_a_prefix() -> None:
    """A new prefix is stored and subscribed. A guest cannot add one."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.post("/api/controllers", json={"prefix": "shed"}).status_code == 401
        _setup(client)
        assert client.post("/api/controllers", json={"prefix": "shed"}).status_code == 204
        assert client.post("/api/controllers", json={"prefix": "shed"}).status_code == 409
        assert client.post("/api/controllers", json={"prefix": "bad/prefix"}).status_code == 400
        names = [item["prefix"] for item in client.get("/api/controllers").json()["controllers"]]
        assert names == ["watering", "shed"]
        assert app.state.publisher.subscriptions == ["shed"]


def test_controller_name_is_separate_from_the_prefix() -> None:
    """The live document carries the display name. Rename leaves the prefix."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        seeded = client.get("/api/live").json()["controllers"]
        assert seeded == [{"prefix": "watering", "name": "watering"}]
        assert client.post("/api/controllers", json={"prefix": "shed", "name": "Shed"}).status_code == 204
        assert client.post("/api/controllers", json={"prefix": "glass", "name": "  "}).status_code == 400
        client.cookies.clear()
        assert client.patch("/api/controllers/watering", json={"name": "House"}).status_code == 401
        assert client.post("/api/login", json={"password": "correct-horse"}).status_code == 204
        assert client.patch("/api/controllers/watering", json={"name": " House "}).status_code == 204
        assert client.patch("/api/controllers/watering", json={"name": "a\nb"}).status_code == 400
        assert client.patch("/api/controllers/missing", json={"name": "Nope"}).status_code == 404
        listed = client.get("/api/live").json()["controllers"]
        assert listed == [
            {"prefix": "watering", "name": "House"},
            {"prefix": "shed", "name": "Shed"},
        ]
        shed = next(item for item in client.get("/api/controllers").json()["controllers"] if item["prefix"] == "shed")
        assert shed["name"] == "Shed"


def test_slot_log_records_inbound_and_outbound() -> None:
    """A bay log keeps status lines, rejected text, and the command that followed."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.get("/api/controllers/watering/slots/1/log").status_code == 200
        assert client.get("/api/controllers/watering/slots/9/log").status_code == 400
        assert client.get("/api/controllers/missing/slots/1/log").status_code == 404
        _setup(client)
        recent = datetime.now(timezone.utc) - timedelta(minutes=5)
        _feed(app, client, "watering/slot/2", "Online Pump addr=0x11", recent)
        _feed(app, client, "watering/slot/2/pump", "off", recent)
        _feed(app, client, "watering/slot/1/sensor/1", "nope", recent)
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    {
                        "object_id": "pump-house",
                        "prefix": "watering",
                        "slot": 2,
                        "channel": 1,
                        "kind": "pump",
                    }
                ],
            },
        ).status_code == 204
        _feed(app, client, "watering/slot/2/pump", "off", recent + timedelta(seconds=1))
        assert client.post("/api/pumps/watering:2/command", json={"state": "on"}).status_code == 204
        reported = client.get("/api/live").json()["reported"]
        assert all(row["payload"] != "nope" for row in reported)
        slot2 = client.get("/api/controllers/watering/slots/2/log").json()["messages"]
        outbound = next(row for row in slot2 if row["direction"] == "out")
        assert outbound["topic"] == "watering/pump"
        assert outbound["payload"] == "2 on"
        assert outbound["object_id"] == "pump-house"
        inbound = [row for row in slot2 if row["direction"] == "in" and row["topic"] == "watering/slot/2/pump"]
        assert [row["object_id"] for row in inbound] == ["pump-house", None]
        slot1 = client.get("/api/controllers/watering/slots/1/log").json()["messages"]
        assert slot1[0]["payload"] == "nope"
        assert slot1[0]["direction"] == "in"


def test_object_log_follows_the_yard_object() -> None:
    """An object log is unauthenticated, 404 when unknown, and keeps both slots."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.get("/api/objects/missing/log").status_code == 404
        empty = client.get("/api/objects/pump-house/log")
        assert empty.status_code == 200
        assert empty.json()["messages"] == []
        _setup(client)
        recent = datetime.now(timezone.utc) - timedelta(minutes=5)
        _feed(app, client, "watering/slot/2", "Online Pump addr=0x11", recent)
        _feed(app, client, "watering/slot/2/pump", "off", recent)
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    {
                        "object_id": "pump-house",
                        "prefix": "watering",
                        "slot": 2,
                        "channel": 1,
                        "kind": "pump",
                    }
                ],
            },
        ).status_code == 204
        _feed(app, client, "watering/slot/2/pump", "off", recent + timedelta(seconds=1))
        assert client.post("/api/pumps/watering:2/command", json={"state": "on"}).status_code == 204
        first = client.get("/api/objects/pump-house/log").json()["messages"]
        assert {row["object_id"] for row in first} == {"pump-house"}
        assert any(row["direction"] == "out" and row["payload"] == "2 on" for row in first)
        _feed(app, client, "watering/slot/3", "Online Pump addr=0x12", recent + timedelta(seconds=2))
        assert client.put(
            "/api/bindings",
            json={
                "revision": 2,
                "items": [
                    {
                        "object_id": "pump-house",
                        "prefix": "watering",
                        "slot": 3,
                        "channel": 1,
                        "kind": "pump",
                    }
                ],
            },
        ).status_code == 204
        _feed(app, client, "watering/slot/3/pump", "off", recent + timedelta(seconds=3))
        followed = client.get("/api/objects/pump-house/log").json()["messages"]
        slots = {row["topic"] for row in followed}
        assert "watering/slot/2/pump" in slots
        assert "watering/slot/3/pump" in slots
        assert all(row["object_id"] == "pump-house" for row in followed)


def test_controller_identity_is_on_the_controller_log(tmp_path: Path) -> None:
    """A controller receipt is on the unfiltered log and is not a bay.

    A bad payload is logged and leaves the stored pair. A second good
    line is another row. A slot filter, a bay log, and an object log
    leave the controller line out. The receipt writes no slot and no
    reading.
    """
    from watering_dashboard.persistence.database import connect

    path = tmp_path / "dashboard.sqlite"
    app = create_app(_config(str(path)), clock_now=lambda: _T0, start_mqtt=False)
    with TestClient(app) as client:
        _feed(app, client, "watering/controller", "board 1 firmware 8", _T0)
        live = client.get("/api/live").json()
        assert live["controllers"][0]["board"] == 1
        assert live["controllers"][0]["firmware"] == 8
        assert [row["state"] for row in live["slots"]] == ["unseen"] * 4
        assert live["reported"] == []
        messages = client.get("/api/controllers/watering/log").json()["messages"]
        assert messages == [
            {
                "received_at": int(_T0.timestamp() * 1000),
                "direction": "in",
                "topic": "watering/controller",
                "payload": "board 1 firmware 8",
                "object_id": None,
                "slot": None,
            }
        ]
        assert client.get("/api/controllers/watering/log", params={"slot": 1}).json()["messages"] == []
        assert client.get("/api/controllers/watering/slots/1/log").json()["messages"] == []
        followed = client.get("/api/objects/pump-house/log").json()["messages"]
        assert all(row["topic"] != "watering/controller" for row in followed)

        _feed(app, client, "watering/controller", "nope", _T0 + timedelta(seconds=1))
        live = client.get("/api/live").json()
        assert live["controllers"][0]["board"] == 1
        assert live["controllers"][0]["firmware"] == 8
        payloads = [
            row["payload"] for row in client.get("/api/controllers/watering/log").json()["messages"]
        ]
        assert payloads == ["nope", "board 1 firmware 8"]

        _feed(app, client, "watering/controller", "board 1 firmware 8", _T0 + timedelta(seconds=2))
        payloads = [
            row["payload"] for row in client.get("/api/controllers/watering/log").json()["messages"]
        ]
        assert payloads == ["board 1 firmware 8", "nope", "board 1 firmware 8"]
        assert client.get("/api/live").json()["controllers"][0]["firmware"] == 8

        counts = connect(str(path))
        assert counts.execute("SELECT COUNT(*) FROM slot_cache").fetchone()[0] == 0
        assert counts.execute("SELECT COUNT(*) FROM reading").fetchone()[0] == 0
        assert counts.execute("SELECT COUNT(*) FROM pump_report").fetchone()[0] == 0
        assert counts.execute("SELECT COUNT(*) FROM solenoid_report").fetchone()[0] == 0
        counts.close()

        _feed(app, client, "watering/slot/2/pump", "on", _T0 + timedelta(seconds=3))
        mixed = client.get("/api/controllers/watering/log").json()["messages"]
        assert [(row["slot"], row["payload"]) for row in mixed] == [
            (2, "on"),
            (None, "board 1 firmware 8"),
            (None, "nope"),
            (None, "board 1 firmware 8"),
        ]
        slot2 = client.get("/api/controllers/watering/log", params={"slot": 2}).json()["messages"]
        assert [(row["slot"], row["payload"]) for row in slot2] == [(2, "on")]


def test_controller_log_is_every_slot_newest_first() -> None:
    """A controller log is unauthenticated and spans every bay on that prefix."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.get("/api/controllers/missing/log").status_code == 404
        assert client.get("/api/controllers/watering/log", params={"slot": 9}).status_code == 400
        assert client.get("/api/controllers/watering/log", params={"slot": "nope"}).status_code == 400
        assert client.get("/api/controllers/watering/log").json()["messages"] == []
        recent = datetime.now(timezone.utc) - timedelta(minutes=5)
        _feed(app, client, "watering/slot/1/sensor/2", "connected 612", recent)
        _feed(app, client, "watering/slot/2/pump", "on", recent + timedelta(seconds=1))
        _feed(app, client, "watering/slot/4/solenoid/1", "off", recent + timedelta(seconds=2))
        messages = client.get("/api/controllers/watering/log").json()["messages"]
        assert [(row["slot"], row["payload"]) for row in messages] == [
            (4, "off"),
            (2, "on"),
            (1, "connected 612"),
        ]
        assert messages[1]["direction"] == "in"
        assert messages[1]["topic"] == "watering/slot/2/pump"
        slot2 = client.get("/api/controllers/watering/log", params={"slot": 2}).json()["messages"]
        assert [(row["slot"], row["payload"]) for row in slot2] == [(2, "on")]
        assert client.get("/api/controllers/watering/log", params={"slot": 3}).json()["messages"] == []


def test_sqlite_reopen_keeps_desired(tmp_path: Path) -> None:
    """Desired bits are still there after the process opens the file again."""
    database = str(tmp_path / "dashboard.sqlite")
    app = _client_app(database)
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Pump addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/pump", "off", _T0)
        assert client.post("/api/pumps/watering:1/command", json={"state": "on"}).status_code == 204
    reopened = _client_app(database)
    with TestClient(reopened) as client:
        desired = client.get("/api/live").json()["desired"]
        assert desired[0]["kind"] == "pump"
        assert desired[0]["on"] is True
        assert desired[0]["manual_hold"] is True


def test_bootstrap_returns_the_seeded_yard_and_live_snapshot() -> None:
    """The first paint is the layout, the bindings, the site, and the live rows."""
    app = _client_app()
    with TestClient(app) as client:
        body = client.get("/api/bootstrap").json()
        assert body["layout"]["revision"] == 1
        assert {item["type"] for item in body["layout"]["objects"]} == {
            "tank",
            "zone",
            "pump",
            "controller",
            "plant",
            "decor",
        }
        assert body["bindings"] == {"revision": 1, "items": []}
        assert body["site"] == _site()
        assert body["live"]["prefixes"] == ["watering"]
        assert body["live"]["levels"][0]["object_id"] == "tank-main"
        assert body["live"]["levels"][0]["fill_fraction"] == 0
        assert client.get("/api/layout").json()["revision"] == 1
        assert client.get("/api/bindings").json()["revision"] == 1


def test_binding_revision_is_one_integer() -> None:
    """A stale binding revision writes nothing. A current one replaces the set."""
    app = _client_app()
    with TestClient(app) as client:
        rejected = client.put(
            "/api/bindings",
            json={"revision": 1, "items": [_zone_binding()]},
        )
        assert rejected.status_code == 401
        _setup(client)
        stale = client.put("/api/bindings", json={"revision": 0, "items": []})
        assert stale.status_code == 409
        assert stale.json()["error"] == "binding_revision_conflict"
        assert stale.json()["bindings"]["revision"] == 1
        saved = client.put(
            "/api/bindings",
            json={"revision": 1, "items": [_zone_binding()]},
        )
        assert saved.status_code == 204
        current = client.get("/api/bindings").json()
        assert current["revision"] == 2
        assert current["items"] == [_zone_binding()]
        again = client.put("/api/bindings", json={"revision": 1, "items": []})
        assert again.status_code == 409
        assert client.get("/api/bindings").json()["items"] == [_zone_binding()]
        _feed(app, client, "watering/slot/1", "Online Pump addr=0x10", _T0)
        conflict = client.put(
            "/api/bindings",
            json={"revision": 2, "items": [_zone_binding()]},
        )
        assert conflict.status_code == 400
        assert conflict.json()["error"] == "contradictory_kind"


def test_rebind_turns_the_abandoned_solenoid_off() -> None:
    """Moving a zone off a channel stores that channel off and publishes it."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "2 1 2", _T0)
        assert client.post("/api/zones/watering:1:1/command", json={"state": "on"}).status_code == 204
        assert client.put(
            "/api/bindings",
            json={"revision": 1, "items": [_zone_binding()]},
        ).status_code == 204
        app.state.publisher.outbounds.clear()
        moved = _zone_binding()
        moved["channel"] = 2
        assert client.put(
            "/api/bindings",
            json={"revision": 2, "items": [moved]},
        ).status_code == 204
        assert [(item.topic, item.payload) for item in app.state.publisher.outbounds] == [
            ("watering/solenoid", "1 off off")
        ]
        desired = {
            row["channel"]: row
            for row in client.get("/api/live").json()["desired"]
            if row["kind"] == "solenoid"
        }
        assert desired[1]["on"] is False
        assert desired[1]["manual_hold"] is False


def test_bound_prefix_cannot_be_deleted() -> None:
    """A controller block that still names a prefix blocks deletion."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    {
                        "object_id": "controller-board",
                        "prefix": "watering",
                        "slot": None,
                        "channel": None,
                        "kind": "controller",
                    }
                ],
            },
        ).status_code == 204
        denied = client.delete("/api/controllers/watering")
        assert denied.status_code == 409
        assert denied.json()["error"] == "binding"
        names = [item["prefix"] for item in client.get("/api/controllers").json()["controllers"]]
        assert names == ["watering"]


def test_layout_put_uses_the_revision_and_snaps() -> None:
    """A guest cannot save. A stale revision writes nothing. A current one snaps."""
    app = _client_app()
    with TestClient(app) as client:
        current = client.get("/api/layout").json()
        guest = client.put("/api/layout", json=current)
        assert guest.status_code == 401
        assert guest.json()["error"] == "unauthorized"
        assert app.state.publisher.outbounds == []
        _setup(client)
        stale = json.loads(json.dumps(current))
        stale["revision"] = 0
        conflict = client.put("/api/layout", json=stale)
        assert conflict.status_code == 409
        assert conflict.json()["error"] == "revision_conflict"
        assert conflict.json()["layout"]["revision"] == 1
        assert client.get("/api/layout").json()["revision"] == 1
        moved = json.loads(json.dumps(current))
        for item in moved["objects"]:
            if item["id"] == "zone-garden":
                item["position"]["x"] = 2.5
        assert client.put("/api/layout", json=moved).status_code == 204
        stored = client.get("/api/layout").json()
        assert stored["revision"] == 2
        garden = next(item for item in stored["objects"] if item["id"] == "zone-garden")
        assert garden["position"]["x"] == 2
        again = client.put("/api/layout", json=moved)
        assert again.status_code == 409
        assert client.get("/api/layout").json()["revision"] == 2
        rejected = client.put("/api/layout", json={"revision": 2, "objects": [{"id": "nope"}]})
        assert rejected.status_code == 400
        assert rejected.json()["error"] == "bad_body"


def test_deleting_a_zone_turns_the_abandoned_solenoid_off() -> None:
    """Removing a bound zone stores that channel off and publishes the mask."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "2 1 2", _T0)
        assert client.post("/api/zones/watering:1:1/command", json={"state": "on"}).status_code == 204
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    _zone_binding(),
                    {
                        "object_id": "controller-board",
                        "prefix": "watering",
                        "slot": None,
                        "channel": None,
                        "kind": "controller",
                    },
                ],
            },
        ).status_code == 204
        app.state.publisher.outbounds.clear()
        layout = client.get("/api/layout").json()
        layout["objects"] = [item for item in layout["objects"] if item["id"] != "zone-garden"]
        assert client.put("/api/layout", json=layout).status_code == 204
        assert [(item.topic, item.payload) for item in app.state.publisher.outbounds] == [
            ("watering/solenoid", "1 off off")
        ]
        desired = {
            row["channel"]: row
            for row in client.get("/api/live").json()["desired"]
            if row["kind"] == "solenoid"
        }
        assert desired[1]["on"] is False
        assert desired[1]["manual_hold"] is False
        bindings = client.get("/api/bindings").json()
        assert bindings["revision"] == 3
        assert bindings["items"] == [
            {
                "object_id": "controller-board",
                "prefix": "watering",
                "slot": None,
                "channel": None,
                "kind": "controller",
            }
        ]
        stored = client.get("/api/layout").json()
        assert stored["revision"] == 2
        assert all(item["id"] != "zone-garden" for item in stored["objects"])


def test_deleting_an_unbound_object_leaves_the_binding_revision() -> None:
    """A decor delete stores the layout and does not touch the binding set."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        layout = client.get("/api/layout").json()
        layout["objects"] = [item for item in layout["objects"] if item["id"] != "plant-shrub"]
        assert client.put("/api/layout", json=layout).status_code == 204
        assert client.get("/api/bindings").json() == {"revision": 1, "items": []}
        assert client.get("/api/layout").json()["revision"] == 2


def test_retyping_decor_to_a_tank_keeps_the_block() -> None:
    """Changing decor to a tank stores that type and the same place."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        layout = client.get("/api/layout").json()
        for item in layout["objects"]:
            if item["id"] == "decor-path":
                item["type"] = "tank"
        assert client.put("/api/layout", json=layout).status_code == 204
        stored = client.get("/api/layout").json()
        path = next(item for item in stored["objects"] if item["id"] == "decor-path")
        assert path["type"] == "tank"
        assert path["name"] == "Path"
        assert path["position"] == {"x": -2, "y": 0, "z": 4}
        assert path["size"] == {"x": 8, "y": 1, "z": 2}
        assert path["facing"] == 0
        assert path["colour"] == "soil"
        assert path["capacity_litres"] is None
        assert path["raw_empty"] is None
        assert path["raw_full"] is None
        assert client.get("/api/bindings").json() == {"revision": 1, "items": []}


def test_retyping_a_tank_to_decor_rejects_leftover_calibration() -> None:
    """A tank can become decor only after its calibration fields are gone."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        layout = client.get("/api/layout").json()
        leftover = json.loads(json.dumps(layout))
        for item in leftover["objects"]:
            if item["id"] == "tank-main":
                item["type"] = "decor"
        assert client.put("/api/layout", json=leftover).status_code == 400
        assert client.get("/api/layout").json()["revision"] == 1
        for item in layout["objects"]:
            if item["id"] == "tank-main":
                item["type"] = "decor"
                del item["capacity_litres"]
                del item["raw_empty"]
                del item["raw_full"]
        assert client.put("/api/layout", json=layout).status_code == 204
        stored = client.get("/api/layout").json()
        tank = next(item for item in stored["objects"] if item["id"] == "tank-main")
        assert tank["type"] == "decor"
        assert tank["name"] == "Main tank"
        assert "capacity_litres" not in tank
        assert "raw_empty" not in tank
        assert "raw_full" not in tank


def test_retyping_a_bound_zone_drops_the_solenoid() -> None:
    """A zone that becomes a tank loses its solenoid and that channel goes off."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "2 1 2", _T0)
        assert client.post("/api/zones/watering:1:1/command", json={"state": "on"}).status_code == 204
        assert client.put(
            "/api/bindings",
            json={
                "revision": 1,
                "items": [
                    _zone_binding(),
                    {
                        "object_id": "controller-board",
                        "prefix": "watering",
                        "slot": None,
                        "channel": None,
                        "kind": "controller",
                    },
                ],
            },
        ).status_code == 204
        app.state.publisher.outbounds.clear()
        layout = client.get("/api/layout").json()
        for item in layout["objects"]:
            if item["id"] == "zone-garden":
                item["type"] = "tank"
        assert client.put("/api/layout", json=layout).status_code == 204
        assert [(item.topic, item.payload) for item in app.state.publisher.outbounds] == [
            ("watering/solenoid", "1 off off")
        ]
        desired = {
            row["channel"]: row
            for row in client.get("/api/live").json()["desired"]
            if row["kind"] == "solenoid"
        }
        assert desired[1]["on"] is False
        assert desired[1]["manual_hold"] is False
        bindings = client.get("/api/bindings").json()
        assert bindings["revision"] == 3
        assert bindings["items"] == [
            {
                "object_id": "controller-board",
                "prefix": "watering",
                "slot": None,
                "channel": None,
                "kind": "controller",
            }
        ]
        stored = client.get("/api/layout").json()
        garden = next(item for item in stored["objects"] if item["id"] == "zone-garden")
        assert garden["type"] == "tank"
        assert garden["name"] == "Garden"
        assert garden["position"]["x"] == -2


def test_schedule_round_trip_and_layout_conflict() -> None:
    """A schedule is listed, and deleting a named zone writes nothing."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.get("/api/schedules").json() == {"schedules": []}
        assert client.get("/api/site").json() == _site()
        _setup(client)
        created = client.post("/api/schedules", json=_later_schedule())
        assert created.status_code == 204
        listed = client.get("/api/schedules").json()["schedules"]
        assert len(listed) == 1
        assert listed[0]["days"] == _later_schedule()["days"]
        assert listed[0]["zone_ids"] == ["zone-garden"]
        assert listed[0]["pump_id"] == "pump-house"
        assert listed[0]["phase"] == "idle"
        assert listed[0]["duration_seconds"] == 900
        assert listed[0]["colour"] == "royal"
        assert listed[0]["rain_window"] == "off"
        assert listed[0]["anchor"] == "clock"
        assert listed[0]["sun_offset_minutes"] == 0
        month = client.post("/api/schedules", json={**_later_schedule(), "rain_window": "month"})
        assert month.status_code == 400
        rejected = client.post("/api/schedules", json={**_later_schedule(), "duration_seconds": 59})
        assert rejected.status_code == 400
        pink = client.post("/api/schedules", json={**_later_schedule(), "colour": "pink"})
        assert pink.status_code == 400
        omitted = _later_schedule()
        del omitted["colour"]
        assert client.post("/api/schedules", json=omitted).status_code == 400
        tank = client.post(
            "/api/schedules",
            json={**_later_schedule(), "zone_ids": ["tank-main"]},
        )
        assert tank.status_code == 400
        layout = client.get("/api/layout").json()
        revision = layout["revision"]
        layout["objects"] = [item for item in layout["objects"] if item["id"] != "zone-garden"]
        conflict = client.put("/api/layout", json=layout)
        assert conflict.status_code == 409
        assert conflict.json()["error"] == "schedule_ref"
        assert listed[0]["id"] in conflict.json()["schedule_ids"]
        assert client.get("/api/layout").json()["revision"] == revision
        assert client.delete(f"/api/schedules/{listed[0]['id']}").status_code == 204
        assert client.get("/api/schedules").json()["schedules"] == []
        assert client.put("/api/layout", json=layout).status_code == 204


def test_return_to_schedule_clears_the_zone_hold_and_skips_the_pump() -> None:
    """Releasing a zone publishes that mask and no pump topic."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", _T0)
        _feed(app, client, "watering/slot/2", "Online Pump addr=0x11", _T0)
        _feed(app, client, "watering/slot/1/solenoids", "1 1", _T0)
        assert client.post("/api/zones/watering:1:1/command", json={"state": "on"}).status_code == 204
        app.state.publisher.outbounds.clear()
        released = client.post("/api/zones/watering:1:1/command", json={"state": "schedule"})
        assert released.status_code == 204
        assert [(item.topic, item.payload) for item in app.state.publisher.outbounds] == [
            ("watering/solenoid", "1 off")
        ]
        desired = client.get("/api/live").json()["desired"]
        assert desired[0]["on"] is False
        assert desired[0]["manual_hold"] is False


def test_site_timezone_rejects_an_unknown_name() -> None:
    """An IANA name is stored. Anything else is 400 and leaves UTC."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        rejected = client.put(
            "/api/site",
            json={"timezone": "Not/AZone", "latitude": None, "longitude": None},
        )
        assert rejected.status_code == 400
        assert client.get("/api/site").json()["timezone"] == "UTC"
        stored = client.put(
            "/api/site",
            json={"timezone": "Australia/Sydney", "latitude": None, "longitude": None},
        )
        assert stored.status_code == 204
        assert client.get("/api/bootstrap").json()["site"]["timezone"] == "Australia/Sydney"


def test_site_coordinates_are_stored_as_a_pair() -> None:
    """A coordinate pair is stored. One side, or a value outside range, is not."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        half = client.put(
            "/api/site",
            json={"timezone": "UTC", "latitude": -33.5, "longitude": None},
        )
        assert half.status_code == 400
        assert client.get("/api/site").json()["latitude"] is None
        stored = client.put(
            "/api/site",
            json={"timezone": "Australia/Sydney", "latitude": -33.5, "longitude": 151.25},
        )
        assert stored.status_code == 204
        body = client.get("/api/site").json()
        assert body == _site(timezone="Australia/Sydney", latitude=-33.5, longitude=151.25)
        outside = client.put(
            "/api/site",
            json={"timezone": "UTC", "latitude": 91, "longitude": 0},
        )
        assert outside.status_code == 400
        assert client.get("/api/site").json()["latitude"] == -33.5


def test_site_command_settings_merge_and_reject_a_repeat_the_board_would_outlast() -> None:
    """A time-zone save keeps the repeater settings. 180 seconds is rejected."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        assert client.get("/api/site").json() == _site()
        stored = client.put(
            "/api/site",
            json=_site(
                pump_repeat_seconds=15,
                pump_repeat_off=False,
                solenoid_repeat_seconds=300,
                solenoid_repeat_off=False,
                override_seconds=None,
            ),
        )
        assert stored.status_code == 204
        assert client.get("/api/site").json() == _site(
            pump_repeat_seconds=15,
            pump_repeat_off=False,
            solenoid_repeat_seconds=300,
            solenoid_repeat_off=False,
            override_seconds=None,
        )
        zone = client.put(
            "/api/site",
            json={"timezone": "Australia/Sydney", "latitude": None, "longitude": None},
        )
        assert zone.status_code == 204
        assert client.get("/api/site").json() == _site(
            timezone="Australia/Sydney",
            pump_repeat_seconds=15,
            pump_repeat_off=False,
            solenoid_repeat_seconds=300,
            solenoid_repeat_off=False,
            override_seconds=None,
        )
        rejected = client.put(
            "/api/site",
            json=_site(timezone="Australia/Sydney", pump_repeat_seconds=180),
        )
        assert rejected.status_code == 400
        assert client.get("/api/site").json()["pump_repeat_seconds"] == 15
        flag = client.put(
            "/api/site",
            json=_site(timezone="Australia/Sydney", pump_repeat_off=1),
        )
        assert flag.status_code == 400


def test_live_sun_is_null_until_coordinates_are_stored() -> None:
    """The live document carries a sun only after both coordinates are saved."""
    app = _client_app()
    with TestClient(app) as client:
        assert client.get("/api/live").json()["sun"] is None
        _setup(client)
        stored = client.put(
            "/api/site",
            json={"timezone": "UTC", "latitude": 39.742476, "longitude": -105.1786},
        )
        assert stored.status_code == 204
        sun = client.get("/api/live").json()["sun"]
        assert -90 <= sun["elevation"] <= 90
        assert 0 <= sun["azimuth"] < 360


def test_layout_north_survives_reopen(tmp_path: Path) -> None:
    """North is part of the yard document and is still there after a restart."""
    database = str(tmp_path / "dashboard.sqlite")
    app = _client_app(database)
    with TestClient(app) as client:
        _setup(client)
        layout = client.get("/api/layout").json()
        assert layout["north"] == 0
        layout["north"] = 90
        assert client.put("/api/layout", json=layout).status_code == 204
        assert client.get("/api/layout").json()["north"] == 90
        rejected = client.get("/api/layout").json()
        rejected["north"] = 10
        assert client.put("/api/layout", json=rejected).status_code == 400
        assert client.get("/api/layout").json()["north"] == 90
    reopened = _client_app(database)
    with TestClient(reopened) as client:
        assert client.get("/api/layout").json()["north"] == 90


def test_schedule_edit_forks_water_changes_and_delete_keeps_the_row(tmp_path: Path) -> None:
    """A name edit keeps the id. A duration edit starts a new one.

    Removing the schedule from the page supersedes the row. The row stays
    so a finished run can still name it.
    """
    database = str(tmp_path / "dashboard.sqlite")
    clock = _Clock()
    clock.instant = datetime(2026, 11, 20, 15, 0, tzinfo=timezone.utc)
    app = create_app(
        _config(database),
        clock_now=clock.now,
        start_mqtt=False,
        hasher=_FastHasher(),
        login_delay=_no_delay,
    )
    with TestClient(app) as client:
        _setup(client)
        created = client.post("/api/schedules", json=_monday_schedule())
        assert created.status_code == 204, created.text
        original = client.get("/api/schedules").json()["schedules"][0]["id"]
        renamed = client.put(
            f"/api/schedules/{original}",
            json=_monday_schedule(name="Later", days=[0, 2], start_minute=400, colour="green"),
        )
        assert renamed.status_code == 204, renamed.text
        after_name = client.get("/api/schedules").json()["schedules"]
        assert [row["id"] for row in after_name] == [original]
        assert after_name[0]["name"] == "Later"
        assert after_name[0]["colour"] == "green"
        longer = client.put(
            f"/api/schedules/{original}",
            json=_monday_schedule(
                name="Later", days=[0, 2], start_minute=400, colour="green", duration_seconds=1800
            ),
        )
        assert longer.status_code == 204, longer.text
        after_duration = client.get("/api/schedules").json()["schedules"]
        assert len(after_duration) == 1
        assert after_duration[0]["id"] != original
        assert after_duration[0]["duration_seconds"] == 1800
        duration_id = after_duration[0]["id"]
        assert client.delete(f"/api/schedules/{duration_id}").status_code == 204
        assert client.get("/api/schedules").json()["schedules"] == []
    from watering_dashboard.persistence.database import connect

    connection = connect(database)
    rows = {
        str(row["id"]): row
        for row in connection.execute(
            "SELECT id, duration_seconds, superseded_at, supersedes FROM schedule"
        )
    }
    connection.close()
    assert set(rows) == {original, duration_id}
    assert rows[original]["superseded_at"] is not None
    assert rows[original]["supersedes"] is None
    assert int(rows[original]["duration_seconds"]) == 900
    assert rows[duration_id]["supersedes"] == original
    assert int(rows[duration_id]["duration_seconds"]) == 1800
    assert rows[duration_id]["superseded_at"] is not None


def test_rain_on_the_day_skips_and_a_dry_rule_still_starts(tmp_path: Path) -> None:
    """A wet forecast day stays idle and is stored as skipped. Water anyway still starts."""
    from watering_dashboard.weather_client import ForecastReply

    class _Wet:
        """Returns one wet day for 18 November 2026."""

        def fetch(self, latitude: float, longitude: float, timezone_name: str) -> ForecastReply:
            """Return the fixture forecast.

            Args:
                latitude: Ignored.
                longitude: Ignored.
                timezone_name: Ignored.

            Returns:
                A body whose daily total is 4.5 mm.
            """
            del latitude, longitude, timezone_name
            return ForecastReply(
                {
                    "hourly": {
                        "time": ["2026-11-18T06:00"],
                        "temperature_2m": [18.0],
                        "precipitation": [1.0],
                        "weather_code": [61],
                        "cloud_cover": [90],
                    },
                    "daily": {
                        "time": ["2026-11-18"],
                        "temperature_2m_max": [22.0],
                        "temperature_2m_min": [14.0],
                        "weather_code": [61],
                        "precipitation_sum": [4.5],
                    },
                },
                None,
            )

    when = datetime(2026, 11, 18, 6, 30, tzinfo=timezone.utc)
    clock = _Clock()
    clock.instant = when
    app = create_app(
        _config(str(tmp_path / "dashboard.sqlite")),
        clock_now=clock.now,
        start_mqtt=False,
        hasher=_FastHasher(),
        login_delay=_no_delay,
        weather_client=_Wet(),
    )
    with TestClient(app) as client:
        _setup(client)
        saved = client.put(
            "/api/site",
            json=_site(latitude=-31.8893, longitude=116.0461),
        )
        assert saved.status_code == 204, saved.text
        import asyncio

        async def _refresh() -> None:
            app.state.refresh_weather()

        asyncio.run_coroutine_threadsafe(_refresh(), app.state.loop).result()
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", when)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", when)
        bound = client.put("/api/bindings", json={"revision": 1, "items": [_zone_binding()]})
        assert bound.status_code == 204, bound.text
        wet = client.post(
            "/api/schedules",
            json=_monday_schedule(
                name="Morning",
                days=[2],
                start_minute=360,
                duration_seconds=3600,
                rain_window="day",
            ),
        )
        assert wet.status_code == 204, wet.text
        rows = client.get("/api/schedules").json()["schedules"]
        assert rows[0]["phase"] == "idle"
        assert rows[0]["rain_window"] == "day"
        report = client.get(
            "/api/reports",
            params={"from": "2026-11-18T05:00:00+00:00", "to": "2026-11-18T08:00:00+00:00"},
        )
        assert report.status_code == 200, report.text
        assert [item["outcome"] for item in report.json()["runs"]] == ["skipped"]
        dry = client.post(
            "/api/schedules",
            json=_monday_schedule(name="Anyway", days=[2], start_minute=360, duration_seconds=3600),
        )
        assert dry.status_code == 204, dry.text
        phases = {row["name"]: row["phase"] for row in client.get("/api/schedules").json()["schedules"]}
        assert phases["Morning"] == "idle"
        assert phases["Anyway"] == "starting"


def test_fork_inside_the_window_does_not_start_the_new_schedule(tmp_path: Path) -> None:
    """An edit during a run finishes on the old id and leaves the new one idle."""
    clock = _Clock()
    clock.instant = datetime(2026, 11, 2, 0, 10, tzinfo=timezone.utc)
    app = create_app(
        _config(str(tmp_path / "dashboard.sqlite")),
        clock_now=clock.now,
        start_mqtt=False,
        hasher=_FastHasher(),
        login_delay=_no_delay,
    )
    with TestClient(app) as client:
        _setup(client)
        _feed(app, client, "watering/slot/1", "Online Solenoid addr=0x10", clock.instant)
        _feed(app, client, "watering/slot/1/solenoid/1", "off", clock.instant)
        stored = client.put(
            "/api/bindings",
            json={"revision": 1, "items": [_zone_binding()]},
        )
        assert stored.status_code == 204, stored.text
        created = client.post(
            "/api/schedules",
            json=_monday_schedule(start_minute=0, duration_seconds=3600),
        )
        assert created.status_code == 204, created.text
        started = client.get("/api/schedules").json()["schedules"]
        assert len(started) == 1
        assert started[0]["phase"] == "starting"
        original = started[0]["id"]
        app.state.publisher.outbounds.clear()
        edited = client.put(
            f"/api/schedules/{original}",
            json=_monday_schedule(start_minute=0, duration_seconds=1800),
        )
        assert edited.status_code == 204, edited.text
        listed = {row["id"]: row for row in client.get("/api/schedules").json()["schedules"]}
        assert original in listed
        assert listed[original]["phase"] == "starting"
        assert listed[original]["duration_seconds"] == 3600
        fresh = [row for row_id, row in listed.items() if row_id != original]
        assert len(fresh) == 1
        assert fresh[0]["phase"] == "idle"
        assert fresh[0]["duration_seconds"] == 1800
        assert app.state.publisher.outbounds == []


def test_sunrise_schedule_round_trip() -> None:
    """A sunrise offset is stored, and an offset past six hours is rejected."""
    app = _client_app()
    with TestClient(app) as client:
        _setup(client)
        site = client.get("/api/site").json()
        saved = client.put(
            "/api/site",
            json={**site, "timezone": "Australia/Perth", "latitude": -31.95, "longitude": 115.86},
        )
        assert saved.status_code == 204
        body = {**_later_schedule(), "anchor": "sunrise", "sun_offset_minutes": -30}
        assert client.post("/api/schedules", json=body).status_code == 204
        listed = client.get("/api/schedules").json()["schedules"]
        assert len(listed) == 1
        assert listed[0]["anchor"] == "sunrise"
        assert listed[0]["sun_offset_minutes"] == -30
        assert listed[0]["start_minute"] == 360
        assert len(listed[0]["day_starts"]) == 7
        too_far = client.post("/api/schedules", json={**body, "sun_offset_minutes": 361})
        assert too_far.status_code == 400
        unknown = client.post("/api/schedules", json={**body, "anchor": "dawn"})
        assert unknown.status_code == 400


def _later_schedule() -> dict:
    """Return a schedule whose weekday is not today.

    Returns:
        A wire body for the seeded garden zone and house pump.
    """
    tomorrow = (datetime.now(timezone.utc).weekday() + 1) % 7
    return {
        "name": "Morning",
        "enabled": True,
        "days": [tomorrow],
        "start_minute": 360,
        "duration_seconds": 900,
        "zone_ids": ["zone-garden"],
        "pump_id": "pump-house",
        "colour": "royal",
    }


def _monday_schedule(**overrides: object) -> dict:
    """Return a Monday schedule on the seeded garden zone.

    Args:
        overrides: Wire fields to replace.

    Returns:
        A body the schedule route accepts.
    """
    body: dict[str, object] = {
        "name": "Morning",
        "enabled": True,
        "days": [0],
        "start_minute": 360,
        "duration_seconds": 900,
        "zone_ids": ["zone-garden"],
        "pump_id": "pump-house",
        "colour": "royal",
    }
    body.update(overrides)
    return body


def _zone_binding() -> dict:
    """A binding from the seeded garden zone to solenoid 1.

    Returns:
        One binding item.
    """
    return {
        "object_id": "zone-garden",
        "prefix": "watering",
        "slot": 1,
        "channel": 1,
        "kind": "solenoid",
    }
