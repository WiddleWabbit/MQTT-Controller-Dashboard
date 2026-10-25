"""Outbound log lines wait for a live broker session."""

from datetime import datetime, timezone

from watering_dashboard.app import RecordingPublisher, _PublisherGate
from watering_dashboard.domain.repeater import Outbound

_NOW = datetime(2026, 10, 25, 12, 0, tzinfo=timezone.utc)


class _LogSink:
    """Records append_mqtt_log calls."""

    def __init__(self) -> None:
        """Start with no rows."""
        self.rows: list[tuple] = []

    def append_mqtt_log(
        self,
        prefix: str,
        slot: int,
        direction: str,
        topic: str,
        payload: str,
        object_id: str | None,
        received_at: datetime,
    ) -> None:
        """Keep one log line for assertions.

        Args:
            prefix: Controller topic prefix.
            slot: Motherboard slot.
            direction: ``in`` or ``out``.
            topic: Full topic.
            payload: Payload text.
            object_id: Linked yard object, or None.
            received_at: Clock instant for the row.
        """
        self.rows.append(
            (prefix, slot, direction, topic, payload, object_id, received_at)
        )


def _gate(broker_up) -> tuple[_PublisherGate, RecordingPublisher, _LogSink]:
    """Build a gate with a recording inner publisher and a log sink.

    Args:
        broker_up: Live-session flag, or None for the HTTP test double.

    Returns:
        The gate, the inner publisher, and the sink.
    """
    inner = RecordingPublisher()
    sink = _LogSink()
    gate = _PublisherGate(
        inner,
        {"repo": sink},
        {"items": []},
        lambda: _NOW,
        broker_up,
    )
    return gate, inner, sink


def test_disconnected_session_does_not_log_or_forward_outbound() -> None:
    """A down broker is not a sent command. Heartbeats and pump lines wait."""
    gate, inner, sink = _gate(lambda: False)
    gate.submit(
        [
            Outbound("watering/pump", "2 on"),
            Outbound("watering/solenoids/connected", "1"),
        ]
    )
    assert inner.outbounds == []
    assert sink.rows == []


def test_live_session_logs_outbound_after_forwarding() -> None:
    """An up session records the pump command that was handed to MQTT."""
    gate, inner, sink = _gate(lambda: True)
    command = Outbound("watering/pump", "2 on")
    gate.submit([command])
    assert inner.outbounds == [command]
    assert sink.rows == [
        ("watering", 2, "out", "watering/pump", "2 on", None, _NOW),
    ]


def test_test_double_logs_outbound_without_a_broker_flag() -> None:
    """HTTP tests have no MQTT thread. Commands still land in the log."""
    gate, inner, sink = _gate(None)
    command = Outbound("watering/pump", "2 on")
    gate.submit([command])
    assert inner.outbounds == [command]
    assert sink.rows[0][2] == "out"
    assert sink.rows[0][4] == "2 on"


def test_outbound_from_the_down_interval_is_not_queued() -> None:
    """Reconnect publishes a fresh heartbeat. The down interval is not replayed."""
    up = {"value": False}

    def broker_up() -> bool:
        return up["value"]

    gate, inner, sink = _gate(broker_up)
    gate.submit([Outbound("watering/pump", "2 off")])
    assert inner.outbounds == []
    assert sink.rows == []
    up["value"] = True
    fresh = Outbound("watering/pump", "2 off")
    gate.submit([fresh])
    assert inner.outbounds == [fresh]
    assert len(sink.rows) == 1
    assert sink.rows[0][4] == "2 off"
