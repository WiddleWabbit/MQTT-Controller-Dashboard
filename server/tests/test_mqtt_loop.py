"""The MQTT client needs a loop that can register socket writers."""

from watering_dashboard.mqtt_adapter.session import loop_for_mqtt


def test_mqtt_loop_supports_socket_writers() -> None:
    """Unregistering a writer must not raise. The Windows server loop does."""
    loop = loop_for_mqtt()
    try:
        loop.remove_writer(0)
    except NotImplementedError:
        raise AssertionError("mqtt loop cannot unregister socket writers")
    finally:
        loop.close()
