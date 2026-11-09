"""Tank litres follow the two raw points, including an inverted span."""

from watering_dashboard.domain.calibration import tank_level, zero_offset


def test_calibration_linear() -> None:
    """A rising span maps the midpoint to half the capacity."""
    level = tank_level(250, "connected", 1000, 0, 1000)
    assert level.litres == 250
    assert level.fill_fraction == 0.25
    assert level.raw == 250


def test_calibration_inverted_span() -> None:
    """A falling span still maps raw 2500 to 500 litres and clamps the ends."""
    assert tank_level(2500, "connected", 1000, 4000, 1000).litres == 500
    assert tank_level(4000, "connected", 1000, 4000, 1000).litres == 0
    assert tank_level(1000, "connected", 1000, 4000, 1000).litres == 1000
    assert tank_level(5000, "connected", 1000, 4000, 1000).litres == 0
    assert tank_level(0, "connected", 1000, 4000, 1000).litres == 1000
    assert tank_level(2500, "connected", 1000, 4000, 1000).fill_fraction == 0.5


def test_calibration_disconnected_and_unavailable_have_no_level() -> None:
    """Those statuses have no litres and an empty fill."""
    for status in ("disconnected", "unavailable", "off", "fault"):
        level = tank_level(None, status, 1000, 0, 1000)
        assert level.litres is None
        assert level.fill_fraction == 0
        assert level.raw is None


def test_calibration_uncalibrated_shows_raw_and_empty_fill() -> None:
    """Equal or missing points keep the raw integer and draw no fill."""
    equal = tank_level(2500, "connected", 1000, 4000, 4000)
    assert equal.litres is None
    assert equal.fill_fraction == 0
    assert equal.raw == 2500
    missing = tank_level(2500, "connected", None, 0, 1000)
    assert missing.litres is None
    assert missing.fill_fraction == 0
    assert missing.raw == 2500
    no_raw = tank_level(None, "connected", 1000, 0, 1000)
    assert no_raw.litres is None
    assert no_raw.raw is None
    assert no_raw.fill_fraction == 0


def test_zero_offset_subtracts_before_the_clamp() -> None:
    """500 L of offset turns an 800 L reading into 300 L. Above capacity still zeroes."""
    shown = tank_level(800, "connected", 1000, 0, 1000, 500)
    assert shown.litres == 300
    assert shown.fill_fraction == 0.3
    assert tank_level(800, "connected", 1000, 0, 1000).litres == 800
    assert zero_offset(1500, "connected", 1000, 0, 1000) == 1500
    zeroed = tank_level(1500, "connected", 1000, 0, 1000, 1500)
    assert zeroed.litres == 0
    assert tank_level(1500, "connected", 1000, 0, 1000).litres == 1000
    assert zero_offset(None, "off", 1000, 0, 1000) is None
    assert zero_offset(None, "fault", 1000, 0, 1000) is None
