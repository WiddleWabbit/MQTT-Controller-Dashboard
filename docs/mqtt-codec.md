# MQTT codec

Parses controller status text into values, and formats pump, solenoid, and sensor command strings. It does not open a socket and it does not decide whether a command is safe to send. The watcher uses the parsers. Formatting is ready for the command slice and is not called yet.

Payloads are matched after leading and trailing ASCII whitespace is removed. Unrecognised text does not raise. A slot line that is not one of the firmware forms has state `unknown`. A channel word that is not one of the firmware words is ignored.

Public functions in `server/src/watering_dashboard/domain/codec.py`:

| Function | Returns |
| --- | --- |
| `parse_slot_line` | `SlotSnapshot`. States: `empty`, `debouncing`, `enumerating`, `online`, `unsupported`, `fault`, `unknown`. |
| `parse_sensor_payload` | `SensorSample` or `None`. `connected` carries an int32, including a leading minus. |
| `parse_solenoid_payload` | `on`, `off`, `disconnected`, `unavailable`, or `None`. |
| `parse_pump_payload` | `on`, `off`, `fault`, `unavailable`, or `None`. |
| `parse_device_topic` | `DeviceTopic` for `P/slot/N`, `P/slot/N/sensor/M`, `P/slot/N/solenoid/M`, `P/slot/N/pump`, and `P/slot/N/solenoids`. `None` for another prefix, a wildcard, or a command topic. Slot is 1..4. Sensor and solenoid indexes are 1..16. |
| `parse_solenoid_inventory` | `SolenoidInventory` or `None`. The first number is the output count, 0..16. Later numbers are wired outputs inside that count, as in `4 1 2 4`. |
| `format_solenoid_mask` | `"<slot> on off ..."`. Raises `ValueError` outside slot 1..4 or length 1..16. |
| `format_pump_command` | `"<slot> on|off|reset"`. |
| `format_sensor_read` | `"<slot> <sensor>"`. |

Tests: `server/tests/test_codec.py`, using the payload strings from the firmware docs (`Empty`, `Online Sensor addr=0x10`, `Unsupported type=0x02AA addr=0x12`, `Fault Nack`, `connected 2500`, `connected -4`).

The full payload rules are in `docs/DESIGN.md` under "Codec" and "Protocol-facing signatures".
