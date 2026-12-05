# MQTT adapter

The session subscribes to status and publishes commands. It never subscribes to `#`, and it never publishes a retained command.

`subscription_topics` in `domain/subscriptions.py` returns `<prefix>/slot/#` and `<prefix>/controller` for each prefix in the config. The slot filter covers slot lines, channel topics, the pump and sensor fault topics, and the solenoid fault list, cycle, and totals. Those three solenoid publishes are not commands. The controller filter is the retained board and firmware line. Neither covers `P/pump`, `P/solenoids`, or `P/sensor/read`, and the list is never the broker-wide `#`. An illegal prefix (slash, space, `+`, or `#`) raises `ValueError` when the config is loaded.

`mqtt_adapter/subscribe.py` calls `subscribe` on the client for those filters at QoS 0. `mqtt_adapter/session.py` is the reconnect loop, on its own thread, and it also publishes. Command messages are QoS 1 and retain false, on `P/solenoids`, `P/solenoids/connected`, `P/pump`, `P/sensor`, `P/sensor/read`, and `P/sensor/connected`. The connected-query payload is the slot number. A solenoid query asks for the output inventory. A sensor query asks for the input count. Neither is a desired-state mask. The HTTP side queues them; the MQTT thread writes them. Adding a prefix subscribes to `P/slot/#` and `P/controller`. Removing one unsubscribes from both. A controller message is written to the MQTT log with no slot. It is not stored as slot 0, and it does not open a poll. Shutdown closes the socket and does not publish.

Uvicorn on Windows runs a proactor loop, and that loop cannot register the socket writers paho-mqtt uses (`remove_writer` raises `NotImplementedError`). The MQTT thread uses a selector loop instead, then hands each message to the server loop. It is imported only when the process starts MQTT, so the tests do not open a broker. Inbound bytes are decoded as UTF-8 and handed to `app.state.ingest`. A decode failure is dropped. After each connect the HTTP side publishes one heartbeat of the stored desired state. A solenoid slot whose output count is not confirmed yet is left out of that heartbeat.

Tests: `test_subscription_topics_are_per_prefix_and_never_hash` and `test_subscribe_status_never_publishes_and_never_uses_hash`.

Session behaviour beyond subscribe is specified in `docs/DESIGN.md` under "Runtime lifecycle" and "Topic prefix and registration".
