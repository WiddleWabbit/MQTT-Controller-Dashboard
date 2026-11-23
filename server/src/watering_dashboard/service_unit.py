"""Render the Pi service unit and check the database path."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

from watering_dashboard.config import load_config
from watering_dashboard.persistence.database import database_files

PI_DATABASE = "/var/lib/watering-dashboard/dashboard.sqlite"

_USER = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]{0,31}$")
_ROOT = re.compile(r"^/(?:[A-Za-z0-9][A-Za-z0-9._-]*)(?:/[A-Za-z0-9][A-Za-z0-9._-]*)*$")


def broker_warning(mqtt_host: str) -> str | None:
    """Return a warning when the broker is not on this machine.

    Args:
        mqtt_host: Host from the config file.

    Returns:
        A warning, or None when the host is the local broker.
    """
    if mqtt_host in ("127.0.0.1", "localhost"):
        return None
    return f"mqtt host is {mqtt_host}. On this Pi the broker is 127.0.0.1."


def inspect_config(path: Path) -> list[str]:
    """Check a Pi config file.

    Args:
        path: TOML file.

    Returns:
        Warnings. An empty list means the database path and the broker
        host are the Pi defaults.

    Raises:
        ValueError: ``sqlite_path`` is not the known Pi database.
        OSError: The file cannot be read.
    """
    config = load_config(path)
    if config.sqlite_path != PI_DATABASE:
        raise ValueError(f"sqlite_path must be {PI_DATABASE}")
    warning = broker_warning(config.mqtt_host)
    if warning is None:
        return []
    return [warning]


def render_unit(user: str, root: str, template: str) -> str:
    """Fill the service unit for one checkout.

    Args:
        user: Account that owns the checkout and runs the service.
        root: Absolute repository path, without spaces.
        template: Unit text containing ``@USER@`` and ``@ROOT@``.

    Returns:
        The unit with those tokens replaced.

    Raises:
        ValueError: The user, the path, or the template cannot be written
            safely into a unit file.
    """
    if _USER.fullmatch(user) is None:
        raise ValueError("service user must be a single account name")
    if _ROOT.fullmatch(root) is None:
        raise ValueError("repository path must be an absolute path without spaces")
    if "@USER@" not in template or "@ROOT@" not in template:
        raise ValueError("unit template is missing @USER@ or @ROOT@")
    return template.replace("@USER@", user).replace("@ROOT@", root)


def main(argv: list[str] | None = None) -> None:
    """Run a Pi install helper.

    Args:
        argv: Arguments, excluding the program name. Defaults to the
            process arguments.
    """
    parser = argparse.ArgumentParser(prog="watering_dashboard.service_unit")
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("check-config")
    check.add_argument("--config", required=True)
    render = commands.add_parser("render-unit")
    render.add_argument("--user", required=True)
    render.add_argument("--root", required=True)
    files = commands.add_parser("database-files")
    files.add_argument("--config", required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "check-config":
            for warning in inspect_config(Path(args.config)):
                print(warning, file=sys.stderr)
            return
        if args.command == "render-unit":
            template = (Path(args.root) / "deploy" / "watering-dashboard.service").read_text(
                encoding="utf-8"
            )
            print(render_unit(args.user, args.root, template), end="")
            return
        for name in database_files(load_config(Path(args.config)).sqlite_path):
            print(name)
    except (OSError, ValueError) as exc:
        print(exc, file=sys.stderr)
        raise SystemExit(1) from exc


if __name__ == "__main__":
    main()
