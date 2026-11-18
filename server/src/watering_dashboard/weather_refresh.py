"""Decide, fetch, and merge one forecast without touching SQLite.

The caller saves the result on the asyncio thread.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from watering_dashboard.domain.schedule import Site
from watering_dashboard.domain.weather import (
    StoredWeather,
    fetch_due,
    merge_forecast,
)
from watering_dashboard.weather_client import ForecastReply

_NO_READINGS = "The reply had no readings"
_FAILED = "The forecast request failed."


class ForecastSource(Protocol):
    """One forecast request."""

    def fetch(self, latitude: float, longitude: float, timezone_name: str) -> ForecastReply:
        """Return the forecast body, or a short reason when the call failed.

        Args:
            latitude: Site latitude.
            longitude: Site longitude.
            timezone_name: Site time zone.

        Returns:
            The parsed body and, when the call failed, a sentence for the page.
        """


@dataclass(frozen=True)
class WeatherRefresh:
    """The forecast after one attempt.

    Args:
        stored: Forecast to keep. None when nothing has been accepted.
        last_failure: When the last call failed or supplied nothing.
            None after a call that supplied a reading.
        changed: True when ``stored`` replaced the previous forecast.
        failure_reason: Sentence for the page. None after a reading
            is accepted, and None when no attempt has failed.
    """

    stored: StoredWeather | None
    last_failure: datetime | None
    changed: bool
    failure_reason: str | None


def refresh_weather(
    site: Site,
    stored: StoredWeather | None,
    now: datetime,
    client: ForecastSource,
    last_failure: datetime | None,
    last_reason: str | None = None,
) -> WeatherRefresh:
    """Fetch when the site says a forecast is due, and merge the body.

    Args:
        site: Coordinates, time zone, fetch switch, and interval.
        stored: Last accepted forecast.
        now: Comparison instant. An accepted body is stamped with it.
        client: Forecast request. It is not called when none is due.
        last_failure: When the previous call failed or supplied nothing.
        last_reason: Sentence from that call. Kept while a new call waits.

    Returns:
        The forecast to keep. A failed call or a body with no readings
        leaves ``stored`` unchanged and records ``now`` as the failure.
    """
    if not fetch_due(
        enabled=site.weather_fetch,
        latitude=site.latitude,
        longitude=site.longitude,
        timezone_name=site.timezone,
        stored_latitude=None if stored is None else stored.latitude,
        stored_longitude=None if stored is None else stored.longitude,
        stored_timezone=None if stored is None else stored.timezone,
        fetched_at=None if stored is None else stored.fetched_at,
        last_failure=last_failure,
        now=now,
        interval_hours=site.weather_interval_hours,
    ):
        return WeatherRefresh(stored, last_failure, False, last_reason)
    if site.latitude is None or site.longitude is None:
        return WeatherRefresh(stored, last_failure, False, last_reason)
    try:
        reply = client.fetch(site.latitude, site.longitude, site.timezone)
    except Exception:
        reply = ForecastReply(None, _FAILED)
    return apply_forecast(site, stored, now, reply)


def apply_forecast(
    site: Site,
    stored: StoredWeather | None,
    now: datetime,
    reply: ForecastReply,
) -> WeatherRefresh:
    """Merge one already fetched body.

    Args:
        site: Place the request used.
        stored: Last accepted forecast.
        now: Instant of this attempt.
        reply: Parsed JSON, or a reason when the call failed.

    Returns:
        The forecast to keep. Nothing supplied leaves ``stored`` as it was.
    """
    if site.latitude is None or site.longitude is None:
        return WeatherRefresh(stored, now, False, reply.reason or _FAILED)
    if reply.reason is not None or reply.body is None:
        return WeatherRefresh(stored, now, False, reply.reason or _FAILED)
    merged, accepted = merge_forecast(None if stored is None else stored.forecast, reply.body)
    if not accepted or merged is None:
        return WeatherRefresh(stored, now, False, _NO_READINGS)
    return WeatherRefresh(
        StoredWeather(now, site.latitude, site.longitude, site.timezone, merged),
        None,
        True,
        None,
    )
