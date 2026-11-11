# MQTT codec

Parses controller status text into values, and formats pump, solenoid, and sensor command strings. It does not open a socket and it does not decide whether a command is safe to send. The watcher uses the parsers. The repeater and the command service call the formatters.

Payloads are matched after leading and trailing ASCII whitespace is removed. Unrecognised text does not raise. A slot line that is not one of the firmware forms has state `unknown`. A channel word that is not one of the firmware words is ignored.

Public functions in `server/src/watering_dashboard/domain/codec.py`:

| Function | Returns |
| --- | --- |
| `parse_slot_line` | `SlotSnapshot`. States: `empty`, `debouncing`, `enumerating`, `online`, `unsupported`, `fault`, `unknown`. Online and unsupported lines may end with `board N firmware N`. A missing suffix leaves `board` and `firmware` empty. A suffix that is not exactly those two decimals, each `0` or `1`..`255` with no leading zero, makes the whole line `unknown`. |
| `parse_sensor_payload` | `SensorSample` or `None`. `connected` carries an int32, including a leading minus. `off`, `fault`, `disconnected`, and `unavailable` carry no value. `ON` is rejected. |
| `parse_solenoid_payload` | `on`, `off`, `disconnected`, `unavailable`, or `None`. |
| `parse_pump_payload` | `on`, `off`, `fault`, `unavailable`, or `None`. |
| `parse_pump_fault` | The reason word from `P/slot/N/pump/fault`, including `none`, or `None`. `slow-start 0` is `slow-start`. `9 0` is `9`. The index is required and not returned. An unknown word, a missing index, or a byte above 255 is `None`. |
| `parse_sensor_fault_list` | `SensorFaultReport` or `None`. `3 none overcurrent none` is one word per input. `unavailable` sets `clear`. A short list, a count above 16, or a word that is not `none`, `overcurrent`, or a byte is `None`. |
| `parse_controller_identity` | `(board, firmware)` for `board N firmware N`, or `None`. The same decimal rules as the slot suffix. Padding around the line is ignored. |
| `parse_device_topic` | `DeviceTopic` for `P/controller` (`controller`, slot 0 unused), `P/slot/N`, `P/slot/N/sensor/M`, `P/slot/N/solenoid/M`, `P/slot/N/pump`, `P/slot/N/solenoids`, `P/slot/N/sensors` (`sensor_inventory`), `P/slot/N/pump/fault` (`pump_fault`), and `P/slot/N/sensors/fault` (`sensor_fault`). `None` for another prefix, a wildcard, a command topic such as `P/sensor` or `P/sensor/read`, and pump `now`, `cycle`, and `totals`. Slot is 1..4. Sensor and solenoid indexes are 1..16. |
| `parse_solenoid_inventory` | `SolenoidInventory` or `None`. The first number is the output count, 0..16. Later numbers are wired outputs inside that count, as in `4 1 2 4`. |
| `parse_sensor_inventory` | The same shape. The first number is the input count. Later numbers are inputs already on, as in `3`, `3 1`, or `0`. A duplicate, or an index above the count, is `None`. |
| `format_solenoid_mask` | `"<slot> on off ..."`. Raises `ValueError` outside slot 1..4 or length 1..16. |
| `format_pump_command` | `"<slot> on|off|reset"`. |
| `format_sensor_command` | `"<slot> <sensor> on|off|reset"`. |
| `format_sensor_read` | `"<slot> <sensor>"`. |

Tests: `server/tests/test_codec.py`, using the payload strings from the firmware docs (`Empty`, `Online Sensor addr=0x10`, `Online Sensor addr=0x10 board 2 firmware 1`, `Unsupported type=0x02AA addr=0x12`, `Fault Nack`, `board 1 firmware 8`, `connected 2500`, `connected -4`, `off`, `fault`). `test_parse_slot_online_and_unsupported_revisions` and `test_parse_controller_identity` cover the suffix, a partial suffix, a number above 255, and the controller topic. An unsuffixed online line stays online with both revisions empty. `test_parse_sensor_inventory_and_format_command` covers `3`, `3 1`, and `0`, and `1 2 on`. `test_parse_pump_fault_reason_and_index` covers `slow-start 0`, `9 0`, and `none 0`. `test_parse_sensor_fault_list` covers `3 none overcurrent none`, `1 9`, `0`, and `unavailable`.

The full payload rules are in `docs/DESIGN.md` under "Codec" and "Protocol-facing signatures".
