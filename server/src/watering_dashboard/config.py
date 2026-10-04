"""Process configuration loaded from a TOML file.

The real file is gitignored. ``config.example.toml`` is the committed shape.
"""

from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from pathlib import Path

from watering_dashboard.domain.subscriptions import subscription_topics


@dataclass(frozen=True)
class AppConfig:
    """Settings the process needs to bind HTTP and open MQTT.

    Args:
        bind: HTTP bind address.
        port: HTTP port.
        cookie_secure: Set the session cookie ``Secure`` flag. Unused until login.
        mqtt_host: Broker host.
        mqtt_port: Broker port.
        mqtt_username: Dashboard MQTT user. Empty skips authentication.
        mqtt_password: Dashboard MQTT password.
        prefixes: Controller topic prefixes to subscribe.
        sqlite_path: Database path. The watcher does not open it.
    """

    bind: str
    port: int
    cookie_secure: bool
    mqtt_host: str
    mqtt_port: int
    mqtt_username: str
    mqtt_password: str
    prefixes: tuple[str, ...]
    sqlite_path: str


def config_path() -> Path:
    """Resolve the config file path.

    Returns:
        ``WATERING_CONFIG`` when set, otherwise ``config.toml`` in the
        working directory.
    """
    override = os.environ.get("WATERING_CONFIG")
    if override:
        return Path(override)
    return Path("config.toml")


def load_config(path: Path) -> AppConfig:
    """Load and check a config file.

    Args:
        path: TOML file.

    Returns:
        The settings. Prefixes are checked by building their subscriptions,
        so a wildcard or slash is rejected here.

    Raises:
        OSError: The file cannot be read.
        ValueError: A required field is missing or a prefix is illegal.
        tomllib.TOMLDecodeError: The file is not TOML.
    """
    with path.open("rb") as handle:
        raw = tomllib.load(handle)
    server = raw.get("server", {})
    mqtt = raw.get("mqtt", {})
    storage = raw.get("storage", {})
    prefixes = tuple(mqtt.get("prefixes", ()))
    subscription_topics(prefixes)
    return AppConfig(
        bind=str(server.get("bind", "0.0.0.0")),
        port=int(server.get("port", 8080)),
        cookie_secure=bool(server.get("cookie_secure", False)),
        mqtt_host=str(mqtt.get("host", "127.0.0.1")),
        mqtt_port=int(mqtt.get("port", 1883)),
        mqtt_username=str(mqtt.get("username", "")),
        mqtt_password=str(mqtt.get("password", "")),
        prefixes=prefixes,
        sqlite_path=str(storage.get("sqlite_path", "")),
    )
