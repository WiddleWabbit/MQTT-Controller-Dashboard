"""Skip a schedule start when stored daily rainfall is high enough.

The dates come from the occurrence start in the site time zone. The
millimetres are the newest stored total for each date. This module does
not read the clock, the database, or the network.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from watering_dashboard.domain.schedule import Schedule, Site, covering_start

_ONE = timedelta(days=1)


def rain_dates(day: date, window: str) -> tuple[date, ...]:
    """Return the local dates a rain window examines.

    Args:
        day: Local date the occurrence starts.
        window: ``off``, ``day``, ``three_days``, or ``week``.

    Returns:
        No dates for ``off``, that date, the day before through the day
        after, or that date and the six days after it.

    Raises:
        ValueError: ``window`` is not one of those four.
    """
    if window == "off":
        return ()
    if window == "day":
        return (day,)
    if window == "three_days":
        return (day - _ONE, day, day + _ONE)
    if window == "week":
        return tuple(day + timedelta(days=offset) for offset in range(7))
    raise ValueError("rain_window")


def rain_blocks(
    window: str,
    day: date,
    precipitation: Callable[[str], float | None],
    minimum_mm: float,
) -> bool:
    """Report whether stored rain should skip this occurrence.

    Args:
        window: ``off``, ``day``, ``three_days``, or ``week``.
        day: Local date the occurrence starts.
        precipitation: Daily millimetres for one ``YYYY-MM-DD`` date.
            None means that date has no stored total.
        minimum_mm: A day at or above this total is wet.

    Returns:
        True when any date in the window is at or above ``minimum_mm``.
        A missing total is not wet.
    """
    for item in rain_dates(day, window):
        total = precipitation(item.isoformat())
        if total is not None and total >= minimum_mm:
            return True
    return False


class RainWindowAdvisor:
    """Allow a start unless the schedule's rain window is wet.

    ``off`` allows every occurrence. A missing forecast still allows it.
    """

    def __init__(self, site: Site, precipitation: Callable[[str], float | None]) -> None:
        """Store the site threshold and the daily lookup.

        Args:
            site: Time zone and ``weather_rain_mm``.
            precipitation: Newest stored millimetres for a local date.
                None when that date was never stored for this place.
        """
        self._site = site
        self._precipitation = precipitation

    def allow(self, schedule: Schedule, at: datetime) -> bool:
        """Return whether this occurrence may start.

        Args:
            schedule: The schedule that would become active.
            at: Timezone-aware UTC instant inside the window.

        Returns:
            True when the window is ``off``, the start cannot be placed,
            or no examined date reaches the site rainfall minimum.
            The dates are taken from the occurrence start, not from ``at``.
        """
        if schedule.rain_window == "off":
            return True
        try:
            zone = ZoneInfo(self._site.timezone)
        except ZoneInfoNotFoundError:
            return True
        start = covering_start(
            schedule,
            at,
            zone,
            latitude=self._site.latitude,
            longitude=self._site.longitude,
        )
        if start is None:
            return True
        return not rain_blocks(
            schedule.rain_window,
            start.astimezone(zone).date(),
            self._precipitation,
            self._site.weather_rain_mm,
        )
