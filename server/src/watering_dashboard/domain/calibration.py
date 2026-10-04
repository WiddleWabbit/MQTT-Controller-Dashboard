"""Tank level from two operator-entered raw points.

History stores the MQTT text. Litres are computed when a document is
built, from the tank's current calibration.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class TankLevel:
    """One tank reading for the yard.

    Args:
        litres: Clamped volume when the tank is calibrated and connected.
            None when there is no level.
        fill_fraction: ``litres / capacity`` when there is a level, else 0.
        raw: Parsed int32 when the status is ``connected`` and a value was
            present. None otherwise.
    """

    litres: float | None
    fill_fraction: float
    raw: int | None


def tank_level(
    raw: int | None,
    status: str,
    capacity_litres: float | None,
    raw_empty: int | None,
    raw_full: int | None,
) -> TankLevel:
    """Map a raw int32 to litres and a fill fraction.

    Args:
        raw: Parsed int32 when status is ``connected``, else None.
        status: ``connected``, ``disconnected``, or ``unavailable``.
        capacity_litres: Tank capacity. None means uncalibrated.
        raw_empty: Raw value that means empty.
        raw_full: Raw value that means full. May be less than raw_empty.

    Returns:
        Litres clamped to ``0..capacity`` when calibrated and connected.
        Otherwise litres is None and the fill fraction is 0. An inverted
        span uses the same linear formula. Equal raw points are uncalibrated.
        ``disconnected`` and ``unavailable`` have no raw value.
    """
    if status in ("disconnected", "unavailable"):
        return TankLevel(litres=None, fill_fraction=0.0, raw=None)
    if status != "connected" or raw is None:
        return TankLevel(litres=None, fill_fraction=0.0, raw=None)
    if (
        capacity_litres is None
        or raw_empty is None
        or raw_full is None
        or capacity_litres <= 0
        or raw_empty == raw_full
    ):
        return TankLevel(litres=None, fill_fraction=0.0, raw=raw)
    span = raw_full - raw_empty
    fraction = (raw - raw_empty) / span
    litres = fraction * capacity_litres
    if litres < 0:
        litres = 0.0
    elif litres > capacity_litres:
        litres = float(capacity_litres)
    return TankLevel(litres=float(litres), fill_fraction=litres / capacity_litres, raw=raw)
