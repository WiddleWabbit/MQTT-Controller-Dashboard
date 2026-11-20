"""One finished schedule occurrence on the run ledger.

Water, cycles, and pump-on seconds are copied when the occurrence
ends. A later calibration or duration edit does not remeasure them.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

OUTCOME_SKIPPED = 0
OUTCOME_RAN = 1


@dataclass(frozen=True)
class FinishedRun:
    """One occurrence that was decided.

    Args:
        schedule_id: Schedule definition that owned the occurrence.
        occurrence_start: UTC start of that occurrence.
        started_at: When the phase became ``running``. None for a skip,
            and for a start that returned to idle before the pump ran.
        ended_at: When the occurrence returned to idle, or when a skip
            was recorded.
        duration_seconds: Planned length copied from the definition.
        pump_object_id: Yard pump named by that definition.
        pump_device_id: Hardware pump row linked then, or None.
        pump_started: True when this occurrence commanded the pump on.
        outcome: ``ran`` or ``skipped``.
        water_l: Litres the measured tanks lost. Zero for a skip.
        cycles: Off-to-on transitions, plus one when the pump was already on.
        on_seconds: Whole seconds the pump reported ``on``.
        zones: Yard zone id and the solenoid row linked then. The
            hardware id is None when the zone was unbound.
    """

    schedule_id: str
    occurrence_start: datetime
    started_at: datetime | None
    ended_at: datetime
    duration_seconds: int
    pump_object_id: str
    pump_device_id: int | None
    pump_started: bool
    outcome: str
    water_l: float
    cycles: int
    on_seconds: int
    zones: tuple[tuple[str, int | None], ...] = ()


def outcome_code(name: str) -> int:
    """Return the integer stored for one outcome.

    Args:
        name: ``ran`` or ``skipped``.

    Returns:
        ``1`` for a run that left idle, ``0`` for a skip.

    Raises:
        ValueError: The name is neither.
    """
    if name == "ran":
        return OUTCOME_RAN
    if name == "skipped":
        return OUTCOME_SKIPPED
    raise ValueError("outcome")


def outcome_name(code: int) -> str:
    """Return the outcome word for one stored integer.

    Args:
        code: Value from the ``run`` table.

    Returns:
        ``ran`` or ``skipped``. Any other code reads as ``skipped``.
    """
    if code == OUTCOME_RAN:
        return "ran"
    return "skipped"
