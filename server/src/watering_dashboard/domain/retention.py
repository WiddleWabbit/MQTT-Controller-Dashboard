"""How long history and MQTT messages stay.

Years and weeks are the settings on the site row. A cutoff is an aware
UTC instant. This module does not open a database.
"""

from __future__ import annotations

from datetime import datetime, timedelta

HISTORY_YEARS = frozenset(range(1, 21))
MQTT_WEEKS = frozenset(range(1, 53))
DEFAULT_HISTORY_YEARS = 5
DEFAULT_MQTT_WEEKS = 2


def history_cutoff(now: datetime, years: int) -> datetime:
    """Return the instant before which history is due to be deleted.

    Args:
        now: Timezone-aware UTC instant.
        years: Whole years to keep, 1 through 20.

    Returns:
        The same clock time ``years`` earlier. 29 February becomes
        28 February.

    Raises:
        ValueError: ``now`` is naive or ``years`` is not an allowed choice.
    """
    if now.tzinfo is None:
        raise ValueError("instant")
    if years not in HISTORY_YEARS:
        raise ValueError("years")
    try:
        return now.replace(year=now.year - years)
    except ValueError:
        return now.replace(year=now.year - years, day=28)


def mqtt_cutoff(now: datetime, weeks: int) -> datetime:
    """Return the instant before which MQTT messages are due to be deleted.

    Args:
        now: Timezone-aware UTC instant.
        weeks: Whole weeks to keep, 1 through 52.

    Returns:
        ``now`` minus that many weeks.

    Raises:
        ValueError: ``now`` is naive or ``weeks`` is not an allowed choice.
    """
    if now.tzinfo is None:
        raise ValueError("instant")
    if weeks not in MQTT_WEEKS:
        raise ValueError("weeks")
    return now - timedelta(weeks=weeks)
