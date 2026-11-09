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
    zero_litres: float = 0,
) -> TankLevel:
    """Map a raw int32 to litres and a fill fraction.

    Args:
        raw: Parsed int32 when status is ``connected``, else None.
        status: ``connected``, ``disconnected``, ``unavailable``, ``off``,
            or ``fault``.
        capacity_litres: Tank capacity. None means uncalibrated.
        raw_empty: Raw value that means empty.
        raw_full: Raw value that means full. May be less than raw_empty.
        zero_litres: Litres subtracted after the linear map and before
            the clamp. Missing on an older tank means 0.

    Returns:
        Displayed litres clamped to ``0..capacity`` when calibrated and
        connected. Otherwise litres is None and the fill fraction is 0.
        An inverted span uses the same linear formula. Equal raw points
        are uncalibrated. ``disconnected``, ``unavailable``, ``off``, and
        ``fault`` have no raw value and no litres.
    """
    linear = _linear_litres(raw, status, capacity_litres, raw_empty, raw_full)
    if status in ("disconnected", "unavailable", "off", "fault"):
        return TankLevel(litres=None, fill_fraction=0.0, raw=None)
    if status != "connected" or raw is None:
        return TankLevel(litres=None, fill_fraction=0.0, raw=None)
    if linear is None or capacity_litres is None:
        return TankLevel(litres=None, fill_fraction=0.0, raw=raw)
    litres = linear - zero_litres
    if litres < 0:
        litres = 0.0
    elif litres > capacity_litres:
        litres = float(capacity_litres)
    return TankLevel(litres=float(litres), fill_fraction=litres / capacity_litres, raw=raw)


def zero_offset(
    raw: int | None,
    status: str,
    capacity_litres: float | None,
    raw_empty: int | None,
    raw_full: int | None,
) -> float | None:
    """Return the unclamped calibrated litres a zero button should store.

    Args:
        raw: Parsed int32 when status is ``connected``, else None.
        status: Sensor status word.
        capacity_litres: Tank capacity.
        raw_empty: Raw value that means empty.
        raw_full: Raw value that means full.

    Returns:
        The linear litres before the 0..capacity clamp, or None when the
        sample has no level. A reading above capacity is not reduced to
        the capacity, so storing it and subtracting it shows 0 L.
    """
    return _linear_litres(raw, status, capacity_litres, raw_empty, raw_full)


def _linear_litres(
    raw: int | None,
    status: str,
    capacity_litres: float | None,
    raw_empty: int | None,
    raw_full: int | None,
) -> float | None:
    """Map a connected sample onto the tank span, without clamping.

    Args:
        raw: Parsed int32 when status is ``connected``, else None.
        status: Sensor status word.
        capacity_litres: Tank capacity. None means uncalibrated.
        raw_empty: Raw value that means empty.
        raw_full: Raw value that means full.

    Returns:
        Unclamped litres, or None when the sample is not a calibrated
        connected reading.
    """
    if status != "connected" or raw is None:
        return None
    if (
        capacity_litres is None
        or raw_empty is None
        or raw_full is None
        or capacity_litres <= 0
        or raw_empty == raw_full
    ):
        return None
    span = raw_full - raw_empty
    fraction = (raw - raw_empty) / span
    return fraction * capacity_litres
