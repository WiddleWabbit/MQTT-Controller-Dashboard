"""State ids stored on a reading or a pump or solenoid report.

The lookup tables hold the words. A history row stores the id. Ids do
not change meaning. This module does not open a database.
"""

from __future__ import annotations

from watering_dashboard.domain.codec import (
    parse_pump_payload,
    parse_sensor_payload,
    parse_solenoid_payload,
)

SENSOR_CONNECTED = 1
SENSOR_DISCONNECTED = 2
SENSOR_UNAVAILABLE = 3
SENSOR_OFF = 4
SENSOR_FAULT = 5

SOLENOID_ON = 1
SOLENOID_OFF = 2
SOLENOID_DISCONNECTED = 3
SOLENOID_UNAVAILABLE = 4
SOLENOID_FAULT = 5

PUMP_ON = 1
PUMP_OFF = 2
PUMP_FAULT = 3
PUMP_UNAVAILABLE = 4

SENSOR_STATE_NAMES = (
    (SENSOR_CONNECTED, "connected"),
    (SENSOR_DISCONNECTED, "disconnected"),
    (SENSOR_UNAVAILABLE, "unavailable"),
    (SENSOR_OFF, "off"),
    (SENSOR_FAULT, "fault"),
)
SOLENOID_STATE_NAMES = (
    (SOLENOID_ON, "on"),
    (SOLENOID_OFF, "off"),
    (SOLENOID_DISCONNECTED, "disconnected"),
    (SOLENOID_UNAVAILABLE, "unavailable"),
    (SOLENOID_FAULT, "fault"),
)
PUMP_STATE_NAMES = (
    (PUMP_ON, "on"),
    (PUMP_OFF, "off"),
    (PUMP_FAULT, "fault"),
    (PUMP_UNAVAILABLE, "unavailable"),
)

_SENSOR_IDS = {name: state_id for state_id, name in SENSOR_STATE_NAMES}
_SOLENOID_IDS = {name: state_id for state_id, name in SOLENOID_STATE_NAMES}
_PUMP_IDS = {name: state_id for state_id, name in PUMP_STATE_NAMES}


def sensor_state(payload: str) -> tuple[int, int | None] | None:
    """Map a sensor payload to a state id and raw count.

    Args:
        payload: Canonical sensor text.

    Returns:
        The state id and the raw count when the sensor is connected.
        None when the text is not a sensor report.
    """
    parsed = parse_sensor_payload(payload)
    if parsed is None:
        return None
    return (_SENSOR_IDS[parsed.status], parsed.value)


def solenoid_state(payload: str) -> int | None:
    """Map a solenoid payload to a state id.

    Args:
        payload: Canonical solenoid text.

    Returns:
        The state id, or None when the text is not a solenoid report.
    """
    word = parse_solenoid_payload(payload)
    if word is None:
        return None
    return _SOLENOID_IDS[word]


def pump_state(payload: str) -> int | None:
    """Map a pump payload to a state id.

    Args:
        payload: Canonical pump text.

    Returns:
        The state id, or None when the text is not a pump report.
    """
    word = parse_pump_payload(payload)
    if word is None:
        return None
    return _PUMP_IDS[word]


def sensor_text(state_id: int, value: int | None) -> str:
    """Return the canonical sensor text for one stored reading.

    Args:
        state_id: Lookup id.
        value: Raw count when the state is connected.

    Returns:
        ``connected`` plus the count, or the state word.
    """
    if state_id == SENSOR_CONNECTED and value is not None:
        return f"connected {value}"
    return dict(SENSOR_STATE_NAMES).get(state_id, "unavailable")


def solenoid_text(state_id: int) -> str:
    """Return the canonical solenoid word for one stored report.

    Args:
        state_id: Lookup id.

    Returns:
        The state word. An unknown id reads as ``unavailable``.
    """
    return dict(SOLENOID_STATE_NAMES).get(state_id, "unavailable")


def pump_text(state_id: int) -> str:
    """Return the canonical pump word for one stored report.

    Args:
        state_id: Lookup id.

    Returns:
        The state word. An unknown id reads as ``unavailable``.
    """
    return dict(PUMP_STATE_NAMES).get(state_id, "unavailable")
