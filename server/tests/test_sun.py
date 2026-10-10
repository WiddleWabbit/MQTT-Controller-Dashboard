"""Solar position from stored coordinates.

The numbers are the NREL SPA example, not this function's own output.
Reda and Andreas, NREL/TP-560-34302: Golden, Colorado, local
2003-10-17 12:30:30 at timezone -7, which is 19:30:30 UTC. Published
topocentric zenith 50.11162 degrees and azimuth 194.34024 degrees
clockwise from north. Elevation is 90 minus that zenith. The paper's
observer is at 1830 m. This function uses sea level, so half a degree
is the acceptance.
"""

from datetime import datetime, timezone

import pytest

from watering_dashboard.domain.sun import solar_position

_SPA_AT = datetime(2003, 10, 17, 19, 30, 30, tzinfo=timezone.utc)
_SPA_LATITUDE = 39.742476
_SPA_LONGITUDE = -105.1786
_SPA_ELEVATION = 90 - 50.11162
_SPA_AZIMUTH = 194.34024


def test_solar_position_matches_the_nrel_example() -> None:
    """Elevation and azimuth stay within half a degree of the SPA example."""
    position = solar_position(_SPA_AT, _SPA_LATITUDE, _SPA_LONGITUDE)
    assert position is not None
    assert position.elevation == pytest.approx(_SPA_ELEVATION, abs=0.5)
    assert position.azimuth == pytest.approx(_SPA_AZIMUTH, abs=0.5)


def test_solar_position_is_none_without_coordinates() -> None:
    """A missing latitude or longitude does not invent a sun angle."""
    assert solar_position(_SPA_AT, None, None) is None
    assert solar_position(_SPA_AT, _SPA_LATITUDE, None) is None
    assert solar_position(_SPA_AT, None, _SPA_LONGITUDE) is None


def test_solar_position_rejects_a_naive_instant() -> None:
    """The instant has to carry a timezone. Local wall time is not assumed."""
    with pytest.raises(ValueError):
        solar_position(datetime(2003, 10, 17, 19, 30, 30), _SPA_LATITUDE, _SPA_LONGITUDE)


def test_solar_position_is_below_the_horizon_at_night() -> None:
    """The same place twelve hours earlier is local night."""
    at = datetime(2003, 10, 17, 7, 30, 30, tzinfo=timezone.utc)
    position = solar_position(at, _SPA_LATITUDE, _SPA_LONGITUDE)
    assert position is not None
    assert position.elevation < 0
