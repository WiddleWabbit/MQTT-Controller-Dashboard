"""Solar elevation and azimuth from a latitude, a longitude, and a UTC instant.

The yard asks for this when it builds the live snapshot. Weather is not
fetched. A site without coordinates has no sun, and the yard keeps its
daytime rig.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from zoneinfo import ZoneInfo

from astral import Observer
from astral.sun import azimuth, elevation, sunrise, sunset


@dataclass(frozen=True)
class SolarPosition:
    """Where the sun is at one instant.

    Args:
        elevation: Degrees above the horizon. Negative is below it.
        azimuth: Degrees clockwise from north, in the range 0 up to 360.
    """

    elevation: float
    azimuth: float


def solar_position(
    at: datetime,
    latitude: float | None,
    longitude: float | None,
) -> SolarPosition | None:
    """Return the sun's elevation and azimuth.

    Azimuth is clockwise from geographic north. The instant is converted
    from its own timezone. Sea level is assumed.

    Args:
        at: Timezone-aware instant. A naive value is rejected.
        latitude: Degrees north, or None when the site has no coordinates.
        longitude: Degrees east, or None when the site has no coordinates.

    Returns:
        None when either coordinate is missing. Otherwise the two angles.

    Raises:
        ValueError: ``at`` has no timezone.
    """
    if latitude is None or longitude is None:
        return None
    if at.tzinfo is None or at.tzinfo.utcoffset(at) is None:
        raise ValueError("naive instant")
    observer = Observer(latitude, longitude)
    bearing = float(azimuth(observer, at)) % 360.0
    return SolarPosition(elevation=float(elevation(observer, at)), azimuth=bearing)


def sun_event(
    kind: str,
    day: date,
    latitude: float,
    longitude: float,
    tz: ZoneInfo,
) -> datetime | None:
    """Return sunrise or sunset for one civil date.

    The instant is the standard sunrise or sunset at sea level, in the
    site time zone. A day when the sun does not cross the horizon has
    no event.

    Args:
        kind: ``sunrise`` or ``sunset``.
        day: Civil date in ``tz``.
        latitude: Degrees north.
        longitude: Degrees east.
        tz: Site timezone.

    Returns:
        The event, or None when ``kind`` is unknown or the sun stays
        above or below the horizon.
    """
    if kind == "sunrise":
        finder = sunrise
    elif kind == "sunset":
        finder = sunset
    else:
        return None
    try:
        return finder(Observer(latitude, longitude), date=day, tzinfo=tz)
    except ValueError:
        return None
