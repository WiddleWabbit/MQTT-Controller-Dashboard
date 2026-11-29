"""When a schedule edit starts a new id.

Duration, zones, and pump change how much water a run uses. Those edits
keep the old definition so its runs stay on their own average. A name,
colour, weekday, start-time, or rain-window edit keeps the id.
"""

from __future__ import annotations

from watering_dashboard.domain.schedule import Schedule


def forks_schedule(previous: Schedule, updated: Schedule) -> bool:
    """Report whether this edit must keep the old schedule id.

    Args:
        previous: The stored definition.
        updated: The definition the operator saved.

    Returns:
        True when the duration, the pump, or the set of zones differs.
    """
    if previous.duration_seconds != updated.duration_seconds:
        return True
    if previous.pump_id != updated.pump_id:
        return True
    return frozenset(previous.zone_ids) != frozenset(updated.zone_ids)
