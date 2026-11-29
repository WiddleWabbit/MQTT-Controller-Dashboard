"""The v1 weather and sun stubs, and the coordinate pair they do not use yet."""

from datetime import datetime, timezone

import pytest
from watering_dashboard.app import create_app
from watering_dashboard.config import AppConfig
from watering_dashboard.domain.advisors import AlwaysAllow, NoSun
from watering_dashboard.domain.rain import RainWindowAdvisor
from watering_dashboard.domain.schedule import Schedule, parse_site


def test_always_allow_returns_true() -> None:
    """The v1 weather stub lets an occurrence start."""
    schedule = Schedule(
        id="morning",
        name="Morning",
        enabled=True,
        days=frozenset({0}),
        start_minute=360,
        duration_seconds=900,
        zone_ids=("zone-garden",),
        pump_id="pump-house",
    )
    at = datetime(2026, 10, 5, 12, 0, tzinfo=timezone.utc)
    assert AlwaysAllow().allow(schedule, at) is True


def test_no_sun_elevation_is_none() -> None:
    """The v1 sun stub does not compute an elevation."""
    at = datetime(2026, 10, 5, 12, 0, tzinfo=timezone.utc)
    assert NoSun().elevation(at) is None


def test_coordinates_are_paired_and_inside_range() -> None:
    """Latitude and longitude are both null, or both inside their ranges."""
    empty = parse_site({"timezone": "UTC", "latitude": None, "longitude": None})
    assert empty.latitude is None
    assert empty.longitude is None
    edges = parse_site({"timezone": "UTC", "latitude": -90, "longitude": 180})
    assert edges.latitude == -90
    assert edges.longitude == 180
    other = parse_site({"timezone": "UTC", "latitude": 90, "longitude": -180})
    assert (other.latitude, other.longitude) == (90, -180)
    with pytest.raises(ValueError):
        parse_site({"timezone": "UTC", "latitude": -33.5, "longitude": None})
    with pytest.raises(ValueError):
        parse_site({"timezone": "UTC", "latitude": None, "longitude": 151})
    with pytest.raises(ValueError):
        parse_site({"timezone": "UTC", "latitude": 90.1, "longitude": 0})
    with pytest.raises(ValueError):
        parse_site({"timezone": "UTC", "latitude": 0, "longitude": -180.1})


class _FastHasher:
    """Stand-in hasher so constructing the app does not run argon2."""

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


def test_app_wires_always_allow_and_no_sun(tmp_path) -> None:
    """The process ticks with the rain advisor and keeps NoSun for a later caller."""
    app = create_app(
        AppConfig(
            bind="127.0.0.1",
            port=8080,
            cookie_secure=False,
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_username="dashboard",
            mqtt_password="replace-me",
            prefixes=("watering",),
            sqlite_path=str(tmp_path / "dash.sqlite"),
        ),
        start_mqtt=False,
        hasher=_FastHasher(),
    )
    at = datetime(2026, 10, 10, tzinfo=timezone.utc)
    assert isinstance(app.state.advisor, RainWindowAdvisor)
    assert app.state.sun.elevation(at) is None
