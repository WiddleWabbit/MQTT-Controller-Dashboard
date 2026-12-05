# MQTT codec

Parses controller status text into values, and formats pump, solenoid, and sensor command strings. It does not open a socket and it does not decide whether a command is safe to send. The watcher uses the parsers. The repeater and the command service call the formatters.

Payloads are matched after leading and trailing ASCII whitespace is removed. Unrecognised text does not raise. A slot line that is not one of the firmware forms has state `unknown`. A channel word that is not one of the firmware words is ignored.

Public functions in `server/src/watering_dashboard/domain/codec.py`:

| Function | Returns |
| --- | --- |
| `parse_slot_line` | `SlotSnapshot`. States: `empty`, `debouncing`, `enumerating`, `online`, `unsupported`, `fault`, `unknown`. Online and unsupported lines may end with `board N firmware N`. A missing suffix leaves `board` and `firmware` empty. A suffix that is not exactly those two decimals, each `0` or `1`..`255` with no leading zero, makes the whole line `unknown`. |
| `parse_sensor_payload` | `SensorSample` or `None`. `connected` carries an int32, including a leading minus. `off`, `fault`, `disconnected`, and `unavailable` carry no value. `ON` is rejected. |
| `parse_solenoid_payload` | `on`, `off`, `disconnected`, `fault`, `unavailable`, or `None`. |
| `parse_pump_payload` | `on`, `off`, `fault`, `unavailable`, or `None`. |
| `parse_pump_fault` | The reason word from `P/slot/N/pump/fault`, including `none`, or `None`. `slow-start 0` is `slow-start`. `9 0` is `9`. The index is required and not returned. An unknown word, a missing index, or a byte above 255 is `None`. |
| `parse_pump_now` | `PumpNow` or `None`. `held 0 1 0 12000 4000 0` is phase `held`, power-good false, enable true, cycled false, 12000 mV, 4000 mA, and 0 open-cycle seconds. A bad phase, a flag other than `0` or `1`, or a number above 65535 is `None`. |
| `parse_pump_cycle` | `PumpCycle` or `None`. Eight unsigned 16-bit numbers: peak mV, minimum mV, peak mA, average mV, average mA, soft-start ms, power-good ms, and run seconds. |
| `parse_pump_totals` | `PumpTotals` or `None`. Cycles and conducting seconds are 32-bit. Peak mV, peak mA, failed starts, and last run seconds are 16-bit. A number above that width is `None`. |
| `parse_sensor_fault_list` | `SensorFaultReport` or `None`. `3 none overcurrent none` is one word per input. `unavailable` sets `clear`. A short list, a count above 16, or a word that is not `none`, `overcurrent`, or a byte is `None`. |
| `parse_solenoid_fault_list` | `SensorFaultReport` or `None`. `4 none dropout none short` is one word per output. Words are `none`, `dropout`, `short`, `undercurrent`, `no-power`, `power-lost`, or a byte. `09` is `9`. A count of `0` is an empty list. `clear` stays false. A short list, a count above 16, an unknown word, or `unavailable` is `None`. |
| `parse_solenoid_cycle` | `SolenoidCycle` or `None`. Phase `none`, `live`, or `closed`, then seven unsigned 16-bit numbers: average hold mA, average ripple mA, falls, minimum quiet mA, maximum quiet mA, average drop peak mA, and seconds. `live 120 4 1 80 160 40 12` is one example. |
| `parse_solenoid_totals` | `SolenoidTotals` or `None`. Holds and seconds held are 32-bit. Falls, average drop peak mA, and average hold mA are 16-bit. `3 120 2 40 110` is one example. |
| `parse_controller_identity` | `(board, firmware)` for `board N firmware N`, or `None`. The same decimal rules as the slot suffix. Padding around the line is ignored. |
| `parse_device_topic` | `DeviceTopic` for `P/controller` (`controller`, slot 0 unused), `P/slot/N`, `P/slot/N/sensor/M`, `P/slot/N/solenoid/M`, `P/slot/N/pump`, `P/slot/N/solenoids`, `P/slot/N/sensors` (`sensor_inventory`), `P/slot/N/pump/fault` (`pump_fault`), `P/slot/N/pump/now` (`pump_now`), `P/slot/N/pump/cycle` (`pump_cycle`), `P/slot/N/pump/totals` (`pump_totals`), `P/slot/N/sensors/fault` (`sensor_fault`), `P/slot/N/solenoids/fault` (`solenoid_fault`, no channel), `P/slot/N/solenoid/M/cycle` (`solenoid_cycle`), and `P/slot/N/solenoid/M/totals` (`solenoid_totals`). `None` for another prefix, a wildcard, or a command topic such as `P/sensor` or `P/sensor/read`. Slot is 1..4. Sensor and solenoid indexes are 1..16. The pump sample topics and the solenoid cycle and totals topics do not format a command. |
| `parse_solenoid_inventory` | `SolenoidInventory` or `None`. The first number is the output count, 0..16. Later numbers are wired outputs inside that count, as in `4 1 2 4`. |
| `parse_sensor_inventory` | The same shape. The first number is the input count. Later numbers are inputs already on, as in `3`, `3 1`, or `0`. A duplicate, or an index above the count, is `None`. |
| `format_solenoid_mask` | `"<slot> on off ..."`. Raises `ValueError` outside slot 1..4 or length 1..16. |
| `format_solenoid_reset` | `"<slot> <channel> reset"`. Raises `ValueError` outside slot 1..4 or channel 1..16. |
| `format_pump_command` | `"<slot> on|off|reset"`. |
| `format_sensor_command` | `"<slot> <sensor> on|off|reset"`. |
| `format_sensor_read` | `"<slot> <sensor>"`. |

Tests: `server/tests/test_codec.py`, using the payload strings from the firmware docs (`Empty`, `Online Sensor addr=0x10`, `Online Sensor addr=0x10 board 2 firmware 1`, `Unsupported type=0x02AA addr=0x12`, `Fault Nack`, `board 1 firmware 8`, `connected 2500`, `connected -4`, `off`, `fault`). `test_parse_slot_online_and_unsupported_revisions` and `test_parse_controller_identity` cover the suffix, a partial suffix, a number above 255, and the controller topic. An unsuffixed online line stays online with both revisions empty. `test_parse_sensor_inventory_and_format_command` covers `3`, `3 1`, and `0`, and `1 2 on`. `test_parse_pump_fault_reason_and_index` covers `slow-start 0`, `9 0`, and `none 0`. `test_parse_sensor_fault_list` covers `3 none overcurrent none`, `1 9`, `0`, and `unavailable`. `test_parse_solenoid_fault_cycle_and_totals` covers `4 none dropout none short`, `4 none no-power power-lost 9`, `1 09`, `0`, `live 120 4 1 80 160 40 12`, and `3 120 2 40 110`, and rejects a short list, a count above 16, `unavailable`, a bad phase, a short cycle, and a number above the field width. `test_parse_pump_now_cycle_and_totals` covers `held 0 1 0 12000 4000 0`, the eight-number cycle, and the six-number totals, and rejects a short line, a bad phase, a flag other than 0 or 1, an extra token, and a number above the field width.

The full payload rules are in `docs/DESIGN.md` under "Codec" and "Protocol-facing signatures".
