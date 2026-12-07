# Watering Dashboard

| | |
| --- | --- |
| Author | [placeholder] |
| Date | 2026-09-26 |
| Status | Draft |
| Audience | Engineers implementing the dashboard. The firmware MQTT contract is already shipped and is the source of truth. Shipped history, retention, and schedule identity are in `docs/history.md`, `docs/persistence.md`, and `docs/reports.md`. |
| Spec scope | Behaviour, module boundaries, and the PR sequence. This document does not add application code. |

## Overview

The dashboard is the household control surface for a backyard irrigation system: water tanks, pumps, solenoid zones, and one or more custom ESP32-S3 modular controllers. It runs as one Python process on a Raspberry Pi on the home LAN. A phone or a desktop browser talks only to that process. The process talks MQTT to Mosquitto on the same Pi, and the controllers talk MQTT to that broker. The home view is an isometric yard built from a small JSON scene, not from downloaded 3D assets.

Three models stay separate. The yard layout is a user-authored scene. Discovered hardware is what the controllers publish. Bindings attach a tank, a zone, a pump block, or a controller block to one discovered channel or one registered controller. Schedules name zones and one pump. A manual zone command never starts or stops a pump. The process keeps publishing the desired state every minute so the firmware safety windows do not turn the hardware off while the operator still wants it on.

The repo today is only `DesignIdea.md` and `Agents.md`. There is no application code. Firmware and its docs are the protocol; this spec does not change them.

## Background & Motivation

### What already exists

Each controller is an ESP32-S3 with four hot-plug slots. `ModuleHost` identifies a daughterboard and the matching poller publishes retained state. The numbers below are compiled into the firmware and are not configurable from this dashboard.

| Constant | Value | Where |
| --- | --- | --- |
| `kSensorPollIntervalMs` | 60 s | `MQTT-ModularControllerBoard/Firmware/src/main.cpp` |
| `kSolenoidPollIntervalMs` | 60 s | same file |
| `kSolenoidCommandTimeoutMs` | 15 min | same file |
| `kPumpPollIntervalMs` | 60 s | same file |
| `kPumpCommandTimeoutMs` | 3 min | same file |
| `kSlotStatusTopicPrefix` | `"watering/slot"` | same file, used as the stem `watering/slot/N/...` |
| `kSolenoidCommandTopic` | `"watering/solenoid"` | `lib/Logic/SolenoidMqttBridge.h` |
| `kPumpCommandTopic` | `"watering/pump"` | `lib/Logic/PumpMqttBridge.h` |
| `kSensorReadTopic` | `"watering/sensor/read"` | `lib/Logic/SensorMqttBridge.h` |

`src/main.cpp` lines 30–31 are `// TODO/NOTES` / `// ID for multiple board/s`. The topic prefix is four compiled-in strings that must share one first path segment: `kSlotStatusTopicPrefix` (`"watering/slot"`) and the three command topics bound by `mqttSubscriptions` (`"watering/solenoid"`, `"watering/pump"`, `"watering/sensor/read"`) at QoS 1. The MQTT client id is a different string. The default passed to `MqttService` and `NetworkRuntime::begin` is `"watering-controller"`, and `set mqtt.client` in `docs/CONFIGURATION.md` changes only that client id. It is not in the topic path. A unique client id stops two boards kicking each other off the broker. It does not isolate them: both stay online, both subscribe to the same three command topics, and both apply every payload published there. Two boards left on `watering` will both actuate. A second controller is a firmware build whose four constants share a new first segment (`shed/slot`, `shed/solenoid`, `shed/pump`, `shed/sensor/read`). Registering `shed` in the UI does nothing to a stock image, which never sees `shed/pump`. Making the prefix a runtime setting is out of scope for this dashboard. The registry records the prefix the image was built with. It cannot partition two stock images.

Slot, sensor, solenoid, and pump behaviour is specified in:

- `Firmware/docs/NETWORKING.md` (topics, poll intervals, what is retained, what a bridge pass publishes)
- `Firmware/docs/MODULES.md` (four slots, type ids, status words, addresses `0x10`–`0x13`)
- `Firmware/docs/SENSORMODULE.md` (raw int32, immediate read queue of four, non-retained `unavailable` on a failed immediate read)
- `Firmware/docs/SOLENOIDMODULE.md` and `SolenoidPoller::commandStates` / `_serviceApply` (mask length, safety window)
- `Firmware/docs/PUMPMODULE.md` and `PumpPoller::commandState` / `commandReset` (fault, reset, 3-minute window)
- `Firmware/docs/ARCHITECTURE.md` (pollers do not block; the MQTT callback only records a request)

The sensor daughterboard (`MQTT-Module-Sensor/README.md`) is designed for up to three 4–20 mA transmitters. Its own firmware is not written. The dashboard speaks the motherboard protocol only. A reading is a raw int32. Nothing in the payload is litres, milliamps, or percent.

### Why a purpose-built process

The phone is the thing the operator puts down. Firmware turns every pump off 3 minutes after the last accepted on/off, and every solenoid off 15 minutes after the last accepted mask (`PumpPoller::_armSilence`, `SolenoidPoller::_armSilence`). Schedules and the desired-state heartbeat have to run when no browser is open. The isometric editor is the product: a general home-automation UI would still leave the yard model, the bindings, and this MQTT contract to be written, without owning the safety heartbeat.

### Pain in the current firmware contract that the dashboard must not trip over

`SolenoidMqttBridge::_handleMessage` accepts any payload of 1..16 lowercase `on`/`off` words and calls `SolenoidPoller::commandStates`. That call restarts `_silenceAnchor` immediately. Later, `_serviceApply` calls `_clearIntent` when `intent.tokenCount != runtime.count` and does not drive outputs. A wrong-length mask therefore:

1. Replaces the previous desired intent on that slot.
2. Restarts the controller-wide 15-minute solenoid window.
3. Is then discarded once the module count is known, so the outputs are not driven to the new mask either.

Silence is safer than a wrong-length publish. The previous good intent would have remained, and the previous silence anchor would have kept counting. The bad publish throws the intent away and postpones the fail-safe. The dashboard must not publish a mask until the length is the last confirmed count. A mask, once published, is not repaired by later silence: the firmware keeps the last accepted intent, and any later accepted command for any slot on that controller restarts the same `_silenceAnchor`. Omitting the slot afterwards does not restore the previous intent and does not let the 15-minute cutoff fire while a sibling slot is still being heartbeated.

`PumpPoller::commandReset` does not restart `_silenceAnchor`, and its comment states that the desired on/off state is left as it was. `PUMPMODULE.md` then says a later pass sends `SET_PUMP` if desired still differs, including turning the pump back on when desired is still on. Reset is not a substitute for off. If the last accepted verb was `on`, a lone `reset` clears the fault and the firmware turns the pump on again. The dashboard must publish `off` before `reset`.

Malformed payloads (bad slot, `ON`, extra tokens, a 17th solenoid word) return before `commandStates` / `commandState` and do not refresh either safety window.

## Goals & Non-Goals

### Goals

- One Pi process owns MQTT subscriptions, the desired-state heartbeat, and schedules while every browser is closed.
- Many controllers, each registered by its own topic prefix. No compiled-in prefix except the UI placeholder `watering` for the first board.
- Live yard on a phone: orthographic isometric home, front-face pages for tanks, zones, pumps, and controllers, with the yard drawn from parsed JSON and no asset fetch.
- Operator login before any command, layout edit, binding edit, or schedule edit. Anyone on the LAN may look.
- Two-point tank calibration from raw int32 to litres, including an inverted span.
- History for about two years in the same SQLite file, without storing every 60-second duplicate.
- Desktop tests for the domain with a fake clock and no broker, no GPU, and no Pi.

### Non-goals

- A firmware change that makes the topic prefix configurable at runtime. A second board still needs its own build, noted under decision 1. This repo does not edit the firmware or its `Agents.md`.
- Weather rules, weather API keys, sunrise artwork, day/night lighting, shadows, glTF, textures.
- The browser as an MQTT client. Multi-user accounts, cloud identity, remote access without a VPN.
- Port-forwarding 80, 443, or 1883. InfluxDB, Postgres, Prometheus, Home Assistant, Node-RED, Grafana, Docker as a requirement.
- Daughterboard firmware, scaling 4–20 mA inside the dashboard, or guessing that a particular raw value is 4 mA.
- Starting a pump from a zone toggle, or automatically turning a pump on after reset.
- WebGL in CI.

## Proposed Design

### Process shape

One long-running process. Uvicorn serves FastAPI. FastAPI serves the built React files in production so the browser has a single origin and the session cookie is first-party. An asyncio task owns the MQTT connection. Another ticks schedules. Another publishes the heartbeat. Another deletes history older than two years, in batches. No second process, no worker queue, no broker client in the browser.

```mermaid
flowchart LR
  browser[Phone or desktop browser]
  api[FastAPI and static files]
  domain[Pure domain]
  db[(SQLite WAL)]
  adapter[aiomqtt adapter]
  broker[Mosquitto on the Pi]
  boards[ESP32-S3 controllers]

  browser -->|"REST commands, layout, login"| api
  browser -->|"WebSocket snapshots"| api
  api --> domain
  api --> db
  adapter --> domain
  domain --> db
  adapter <-->|LAN only| broker
  broker <--> boards
```

The domain package does not import FastAPI, `sqlite3`, or `aiomqtt`, and it does not call `datetime.now`. Callers pass `at`. Adapters sit outside. A test walks the domain sources and fails if those imports appear.

```mermaid
flowchart TB
  subgraph domain_pkg [domain]
    codec[codec]
    yard[yard and bindings]
    cal[calibration]
    desired[desired state]
    repeater[repeater policy]
    sched[schedule engine]
  end
  subgraph outside [adapters]
    repo[SQLite repositories]
    mqtt[MQTT adapter]
    http[FastAPI]
    ui[React view]
  end
  http --> yard
  http --> desired
  http --> sched
  mqtt --> codec
  mqtt --> desired
  repo --> yard
  repo --> desired
  ui --> http
```

Dev today is a Windows machine whose `python` command is the Microsoft Store stub. The project requires CPython 3.12 or newer and npm, plus Node.js 22.12 or a later 22, Node.js 24, or Node.js 26 or newer. Vitest 5 accepts those lines. Those are named dependencies of the toolchain. Installing them is not part of this spec. pytest and vitest do not need the Pi, the broker, or a GPU.

Production bind is `0.0.0.0:8080` so a phone on the house Wi-Fi can open the Pi. That is a LAN bind, not an invitation to forward the port.

### Runtime lifecycle

Startup:

1. Open SQLite, apply migrations, set WAL.
2. Load operator, layout, bindings, schedules, site settings, desired state, and the hardware cache.
3. Connect to Mosquitto with backoff. Subscribe `P/slot/#` for each registered prefix. Do not subscribe to `#`.
4. On each MQTT session, process start after connect and every reconnect, before the first publish of that session, run `schedule_tick` against the persisted phase at `now`. If a schedule window no longer covers `now`, synthesize the missed stop edge: the schedule no longer wants those channels. Persist the resulting desired bits, then publish one heartbeat immediately. Do not wait out the rest of a 60-second period. A flap near the 3-minute pump window must not sit silent until the next regular beat. Do not publish an all-off blast. Manual holds are not cleared by this synthesis, and `suppress_auto_on` stays set. A schedule whose window still contains `now` is resumed, not dropped.
5. Serve HTTP. The HTTP server may already be up before MQTT connects. It must not publish, and the first publish of a session is still the step above.

A retained message delivered at connect sets that channel's `received_at` to the time the process handled it. The 180-second stale clock starts then, not at the original firmware publish (the payload has no timestamp). A cached row from before the restart stays stale until that delivery arrives. That first retained delivery of a topic in the MQTT session is marked `session_replay`. It updates the cache and the stale clock. It does not confirm a zone for the pump-start step. Confirmation of that zone requires a later message on the same topic in the same session. Desired zone bits may still be published immediately. The replay rule is only the pump-start gate.

If the process was down longer than the firmware windows, the boards have turned pumps off after 3 minutes and solenoids off after 15. The heartbeat after the tick republishes only bits that survived it: a manual hold, a schedule that still covers `now`, and a pump that is not latched off. An expired schedule bit is off before that publish. That is not an all-off blast. The fail-safe covers the crash. The tick-then-heartbeat covers the recovery. `test_restart_after_window_does_not_republish_schedule_on` pins the expired-window case beside `test_restart_resume_desired_does_not_emit_all_off`.

Shutdown on SIGTERM: flush desired state (it is already committed on each change), stop the heartbeat task, disconnect MQTT, close SQLite. Do not publish all-off. Stopping the service means the firmware clocks take over: pumps off within 3 minutes, solenoids off within 15. systemd `TimeoutStopSec` is 20 seconds, which is enough to close the socket and the database.

Graceful shutdown is the rollback behaviour as well. Anyone who stops the unit must expect the hardware to shut itself off. Anyone who wants it to stay on leaves the process running.

### Topic prefix and registration

A prefix matches `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Slashes, spaces, `+`, and `#` are rejected so a registration cannot widen the subscription. The operator types the prefix. The service inserts the row, then subscribes. Deleting a prefix unsubscribes. Delete is rejected with 409 while a binding still points at it.

Inbound topics the adapter accepts for prefix `P`:

| Topic | Payload |
| --- | --- |
| `P/slot/N` | Slot line. Retained. Only when the text changes. |
| `P/slot/N/sensor/M` | `on <int32>` or a stored `connected <int32>`, `off`, `fault`, `disconnected`, or `unavailable`. `on` is stored as `connected`. |
| `P/slot/N/solenoid/M` | `on`, `off`, `disconnected`, `fault`, or `unavailable`. |
| `P/slot/N/pump` | `on`, `off`, `fault`, or `unavailable`. |
| `P/slot/N/pump/fault` | `1` then one reason: `none`, `slow-start`, `overcurrent`, `undercurrent`, `stuck-on`, or a byte. A stored line is the reason then `0`. A second token of `0` still parses that way, so `1 0` is reason `1`. |
| `P/slot/N/solenoids/fault` | A count, then one reason per output: `none`, `dropout`, `short`, `undercurrent`, `no-power`, `power-lost`, or a byte. |
| `P/slot/N/solenoid/M/cycle` | Phase `none`, `live`, or `closed`, then seven cycle numbers. Not retained. |
| `P/slot/N/solenoid/M/totals` | Five lifetime numbers. Not retained. |
| `P/slot/N/pump/now` | Phase, three flags, millivolts, milliamps, and open-cycle seconds. Not retained. |
| `P/slot/N/pump/cycle` | Eight cycle numbers. Not retained. |
| `P/slot/N/pump/totals` | Six lifetime numbers. Not retained. |

`N` is 1..4. Sensor and solenoid `M` are 1..16. `P/slot/N/pump/now`, `P/slot/N/pump/cycle`, and `P/slot/N/pump/totals` update the latest pump sample and are written to the MQTT log, including repeats and rejected text. They do not publish a command, do not change desired state, and are not history samples. `P/slot/N/solenoid/M/cycle` and `P/slot/N/solenoid/M/totals` do the same for one output. `P/slot/N/solenoids/fault` stores a reason beside a faulted output and is not a history row. The status word `fault` is a history row. Any other topic under the filter is ignored. QoS on the subscribe is 0, matching the firmware publish path (the slot publisher's contract has no QoS argument; PubSubClient's default is 0). Retained delivery does not depend on subscribe QoS. Command publishes are QoS 1, retain false.

Outbound, only for a registered prefix:

| Topic | Payload |
| --- | --- |
| `P/solenoid` | `N` plus one lowercase `on` or `off` per output, or `N M reset` for one faulted output. |
| `P/solenoid/connected` | `N`. A list request, not a desired-state mask. |
| `P/pump` | `N on`, `N off`, or `N reset`. |
| `P/sensor/read` | `N M`. |

The firmware subscribes to these command topics at QoS 1 (`mqttSubscriptions` in `main.cpp`). The list request is not a desired-state mask.

### Codec

Payloads are matched case-sensitively after stripping a single leading and trailing ASCII whitespace. The firmware does not send `ON` or `empty`. Unrecognized text does not raise.

Slot lines, from `NETWORKING.md` and `MODULES.md`:

- `Empty`, `Debouncing`, `Enumerating`
- `Online <Kind> addr=0xHH` where Kind is one word of letters then optional digits. Known kinds are `Sensor`, `Solenoid`, `Pump`, and `IdentityEcho`. Any other word is still `online` with that kind stored. The adapter does not crash and does not offer the channel as a bindable sensor, solenoid, or pump. An optional ` board N firmware N` stores those two bytes. A missing suffix leaves them empty, so an older retained line stays online.
- `Unsupported type=0xTTTT addr=0xHH`, with the same optional revision suffix. A suffix that is not exactly `board` then a decimal `0` or `1`..`255` then `firmware` then the same kind of decimal makes the whole line `unknown`.
- `P/controller` is `board N firmware N` for the controller. It is not a slot. A bad payload leaves the previous pair. Each receipt, including a bad payload, is one inbound MQTT log row with no slot.
- `Fault <reason>` with the remainder of the line as the reason (`Nack`, `BadCrc`, `BadFrame`, `Timeout`, `Busy`, or whatever comes next). A bare `Fault` is a fault with an empty reason.

`HH` is 1–2 hex digits. `TTTT` is 1–4 hex digits. Address `0x10 + (slot - 1)` is what `MODULES.md` assigns. A mismatch is a warning on the controller page, not a dropped message.

Sensor payloads: `on` or `connected` plus an int32 in `-2147483648..2147483647` (a leading minus is legal; a stored line may still be `connected -4`). Both are status `connected`. Or exactly `off`, `fault`, `disconnected`, or `unavailable`. `on` alone, `on 1.5`, `connected 1.5`, `connected`, and an integer outside int32 are malformed and ignored.

Solenoid channel payloads: `on`, `off`, `disconnected`, `unavailable`. Pump payloads: `on`, `off`, `fault`, `unavailable`.

`unavailable` on a channel that used to exist is retained once by the firmware when the output disappears. A failed immediate sensor read is non-retained `unavailable` and leaves the previous retained reading on the broker (`SENSORMODULE.md`). The adapter applies messages in arrival order. After a reconnect the broker may replay the older retained reading and hide that non-retained failure until the next periodic publish, about 60 seconds later. v1 does not try to outsmart that. The next poll corrects it.

### Discovered hardware

Discovery is a cache, rebuilt from MQTT and persisted so a restart has something to show before the retained burst. It is not user-authored and it has no optimistic revision.

For each registered prefix the cache holds four slots: state, kind, address, unsupported type id, fault reason, and `received_at`. For each channel it holds the last payload, the parsed value, and `received_at`.

A present channel is one whose latest payload is `on`, `off`, or `disconnected`. `unavailable` removes it from the present set. It does not extend the count. A gap (1 and 3 present, 2 absent) means the count is unknown: that observation confirms nothing.

The firmware walks outputs upward, one publish per pass, then waits about 60 seconds and starts again at channel 1 (`SOLENOIDMODULE.md`, `kSolenoidPollIntervalMs`). A failed step publishes nothing, so a trailing channel can be absent for the whole quiet gap. The dashboard does not treat that gap as a count.

A poll cycle is that upward walk. It stays open across a quiet gap. It ends in either of two cases, and only then. The next publish has a lower channel index than the highest index already published in the open cycle. Or the next publish is channel 1 and the open cycle has already published channel 1. The second case is what lets a one-output module finish a walk: every publish is channel 1, so the index never drops, and a repeated channel 1 is the restart. The publish that ends a cycle belongs to the next cycle. It is not a member of the cycle it closes. A wall-clock gap with no new publish does not end a cycle and does not confirm anything. Five seconds of stability does not confirm. Fifty seconds of silence does not confirm. `{1}` is not confirmed by the first `solenoid/1`, nor by the restart that merely closes that first walk. It is confirmed when a later cycle republished channel 1 and that later cycle has ended with no higher channel present.

`{1..N}` is confirmed only at the end of a cycle, and only when all of the following hold:

- The slot line is `Online Solenoid`.
- That completed cycle produced a new `received_at` for every member of `{1..N}`. The first cycle that merely assembled the set does not confirm it. A later cycle must republish every member.
- At that end, the present channels are exactly `{1..N}`. No gap, and no channel above `N` is `on`, `off`, or `disconnected`.

`N = 0` is not a confirmed count and not a publishable mask.

An inventory reply confirms sooner than a second walk. The dashboard publishes `{prefix}/solenoid/connected` with payload `N`, QoS 1 and retain false, as soon as a slot is `Online Solenoid` and again every 180 seconds until a reply. That publish is not a desired-state command. The firmware must not restart the 15-minute cutoff for it. The retained reply is `{prefix}/slot/N/solenoids`. The first number is the module output count. Each later number is a 1-based output whose state is `on` or `off`. `4 1 2 4` means four outputs, with output 3 unwired. The mask length is 4, and output 3 is the word `off`. A reply of `0` stops the query and is not a mask. `unavailable` clears the reply. A reply that arrives before the slot is `Online Solenoid` is ignored. The walk rule still confirms a board that does not answer.

From the moment any channel above a confirmed `N` is `on`, `off`, or `disconnected`, that confirmed length is illegal. Do not publish a mask of length `N`. Omit the slot and set `cutoff_unprotected` until a set `{1..N'}` that includes the higher channel is itself confirmed by the same end-of-cycle rule. A sibling slot on the same controller is still published.

A gap inside a still-legal `1..N` (a member missing, `unavailable`, or never republished in the confirming cycle) also omits the slot. It does not produce a shorter mask. The old length stays the only legal length, and if it cannot be formed the publish is nothing. Channels 1..3 stable for longer than 5 seconds, with channel 4 never seen and no completed later cycle, have no confirmed count. `solenoid_masks_due` is empty for that slot.

Leaving `Online Solenoid` (unplug, fault, different kind) clears the confirmed count. Masks for that slot stop. The firmware publishes retained `unavailable` on the old channel topics; those update the cache but do not produce a mask. The next time the slot is `Online Solenoid`, confirmation starts over. There is no confirmed length to keep publishing.

A pump slot is known when the latest slot line is `Online Pump`. There is one pump and no count to infer. Heartbeats for that slot may start as soon as the slot line says so, without waiting for `P/slot/N/pump`.

`IdentityEcho`, `Unsupported`, empty, debouncing, enumerating, fault, and unknown kinds are shown on the controller page and are not command targets.

### Desired state and the repeater

Desired state is ours. It lives in SQLite and is loaded on startup. Reported state is theirs. The repeater never sends a command just because a report arrived, except by way of the schedule engine deciding the desired bit has changed.

```mermaid
flowchart TD
  hold[Manual hold present?]
  fault[Pump and latest report is fault?]
  latch[Pump suppress_auto_on set?]
  sch[Any schedule currently wants this channel?]
  off[Desired off]
  on[Desired on]
  fault --> |yes| off
  fault --> |no| hold
  hold --> |hold bit on| on
  hold --> |hold bit off| off
  hold --> |no hold| latch
  latch --> |yes| off
  latch --> |no| sch
  sch --> |yes| on
  sch --> |no| off
```

The hold branch is not a boolean OR with the schedule. A manual off must beat a schedule that still wants the channel, until an edge clears the hold. OR is the rule among schedules, and between schedules and a manual on once any hold has been cleared. The priority order is: reported fault blocks pump On; otherwise a manual hold wins until the next relevant edge; otherwise the schedule; otherwise off.

Repeater rules:

- Every 60 seconds, and immediately when a desired bit changes, build one immutable snapshot and publish from it. Do not await between computing a mask length and publishing that mask.
- For every online solenoid slot with a still-legal confirmed count `N`, publish one `P/solenoid` payload whose word count after the slot is exactly `N`, never shorter. A count is not legal while any higher channel is present. Missing desired bits are `off`. Disconnected outputs still occupy a word. The word is `on` or `off`, never `disconnected`. The firmware leaves a disconnected output alone but ignores the whole command if the length differs (`SOLENOIDMODULE.md`), and `commandStates` has already restarted the window by then.
- Never publish a mask shorter than a still-legal confirmed count. A higher channel makes that count illegal: from the moment any channel above `N` is `on`, `off`, or `disconnected`, publish nothing for that slot. Do not keep publishing length `N` while waiting for `{1..N'}` to be confirmed. Set `cutoff_unprotected`. Sibling slots still publish.
- If a still-legal confirmed length cannot be formed (a channel in `1..N` is missing, gapped, or `unavailable`), publish nothing for that slot and mark it `pending_hardware`. Do not shorten the mask to the channels that remain. A user command is still stored. The API returns 202 with `pending_hardware: true`. When a full-length mask of a legal confirmed count can be formed again, the next publish uses the stored bits.
- A kind conflict on one channel inside `1..N` forces that word to `off`. The word stays. The mask length stays `N`. `kind_conflicts` is an input of `solenoid_masks_due`. Do not omit the slot and do not drop the word.
- A mask, once published, is not repaired by a later omit. The repeater does not emit a corrective shorter mask or an all-off for that slot to "undo" it. The firmware still holds the last accepted intent.
- Sibling slots on the same controller keep their heartbeats. Do not withhold a healthy slot because another slot on that prefix is pending. Say this in the UI: an omitted online solenoid slot is not covered by the 15-minute cutoff. `_silenceAnchor` is one field per controller, and any accepted command for any slot restarts it (`SOLENOIDMODULE.md`). The live snapshot sets `cutoff_unprotected` on every `Online Solenoid` slot that this cycle did not publish. The controller page shows that alarm. Healthy slots are not included in it.
- If the count has never been confirmed, publish nothing for that slot. Same pending flag and the same alarm. A wrong-length mask is a bug in the repeater, not a payload the broker should see. `solenoid_masks_due` must not return one, and the publisher raises if a caller tries.
- For every known pump slot, publish `N on` or `N off`. Publish `off` when the latest report is `fault`, when `suppress_auto_on` is set, or when resolved desired is off. Never put `reset` on the heartbeat.
- A desired change publishes the affected slot immediately (the full solenoid mask, or the one pump verb). It does not need to publish unrelated slots. The 60-second pass publishes every eligible slot, including those just sent. A duplicate inside the same second is harmless and refreshes the same window. The periodic pass is not skipped because an immediate publish happened.
- All-off is a normal heartbeat. Quiet desired-off still publishes, so a quiet period cannot trip `kSolenoidCommandTimeoutMs` or `kPumpCommandTimeoutMs`.
- Commands are retain false, QoS 1.

`reset` is a one-shot, not a desired bit:

1. Reject the request unless the latest report is `fault`. The UI shows Reset only in that case, behind a confirm step. The API enforces it too.
2. Set desired off, clear a manual on-hold, set `suppress_auto_on`.
3. Publish `N off` (QoS 1, retain false). This calls `PumpPoller::commandState`, which both stores desired off and restarts the 3-minute window.
4. Publish `N reset` once. `commandReset` leaves desired off and does not restart the window.
5. Later heartbeats publish `N off` and do not publish `reset` again.
6. Clear `suppress_auto_on` only when the operator commands On, or when a schedule start edge for that pump happens after the reset. The schedule occurrence that was already in `starting` or `running` does not clear the latch and does not turn the pump on. Do not auto-on after reset. The firmware example sequence after a successful reset is `off` (`PUMPMODULE.md`). The operator commands On afterwards if they want it on.

While a pump is faulted, heartbeats for that slot are `N off`. That still refreshes the controller-wide pump window, so other pumps on the same board are not cut off because one module is faulted. Publishing `on` into a fault is forbidden: it does not clear the fault, and it would become an auto-on the moment a later reset left desired on.

On and off for any slot on a controller restart that controller's window. The repeater does not depend on this for correctness of a single pump, but it is why a faulted slot still gets an `off` heartbeat.

### Yard layout

The layout is one JSON document and one integer `revision` in SQLite. Edits snap to integers. Y is up. The grid is unitless. Facing is a quarter turn around Y: 0, 90, 180, or 270.

Facing 0 means the front outward normal is `(0, 0, -1)`. Facing increases by right-handed rotation about +Y, which is three.js `rotation.y`:

| Facing | Front normal |
| ---: | --- |
| 0 | `(0, 0, -1)` |
| 90 | `(-1, 0, 0)` |
| 180 | `(0, 0, 1)` |
| 270 | `(1, 0, 0)` |

Object types are `decor`, `plant`, `tank`, `pump`, `zone`, and `controller`. Common fields: `id`, `type`, `name`, `position {x, y, z}`, `size {x, y, z}`, `facing`, `colour`. A tank also stores `capacity_litres`, `raw_empty`, and `raw_full`. Those three are calibration, saved with the layout because they are properties of the tank the operator named, not of the sensor channel. Rebinding the tank to another sensor keeps the calibration. That is a choice: the transmitter moves with the tank more often than the tank's scale moves with the module. If it is wrong for a particular sensor swap, the operator edits the two raw points.

Limits, so a bad edit cannot produce a giant scene: at most 200 objects, size 1..64 on each axis, name 1..80 characters, id 1..64 characters and unique. Colour is one of `slate`, `royal`, `green`, `blue`, `amber`, `soil`. The UI maps tokens to the neutral-gray field and the royal accents from `DesignIdea.md`. Arbitrary hex is rejected so the view stays a closed palette.

`save_layout` requires `proposed.revision == current.revision`. Success stores `revision + 1`. A mismatch raises `RevisionConflict` and the API returns 409 with the current document. Two browser tabs are the expected conflict. There is one operator, not a merge algorithm.

`save_layout` checks revision and shape only. It does not know schedules. `layout_delete_conflicts(removed_ids, schedule_refs)` returns the schedule ids that still name a removed object. The API returns 409 `schedule_ref` with those ids and does not write. Decor and plant objects are not schedule targets.

Unbind, rebind, and delete of a zone or a pump run in one transaction with the desired-state rows. The channel that lost its object is set off with no manual hold. The repeater then publishes that slot's full-length mask, or that pump's `off`, immediately, when the mask is legal. If it is not legal, the bit is still stored off, the slot stays pending, and no short mask is sent. The new binding does not inherit the old channel's bit or hold. A tank unbind has no desired bit. A controller-block unbind has no channel. A later object bound to the old channel sees off, not the orphaned hold. `test_deleted_zone_solenoid_is_off_in_next_mask` requires the deleted zone's solenoid to be off in the next `solenoid_masks_due` result when the count is confirmed and the mask can be formed.

Ids are strings. The client generates a UUID v4. The domain only checks uniqueness and length, so tests do not need a UUID library.

### Bindings

A binding is type-checked:

| Object | Binding |
| --- | --- |
| `tank` | one sensor channel |
| `zone` | one solenoid channel |
| `pump` | one pump channel (slot of an `Online Pump`; channel index is 1) |
| `controller` | one registered prefix, no channel |
| `decor`, `plant` | nothing |

A second object may not bind the same channel. A second controller block may not bind the same prefix. A registered prefix with no block is allowed: discovery and the controllers page work before the yard has a block. Placing a controller block does not register a prefix. Registration is `POST /api/controllers`.

If discovery already shows a contradictory kind for that slot, the binding is rejected. If the slot has never been seen, the binding is accepted and shown as unresolved. Modules get unplugged; the binding should survive an `unavailable` gap. When the slot comes back as a different kind, the controllers page flags the binding as conflicting. For a solenoid channel inside a confirmed count, the repeater does not drop that word and does not skip the slot. That word is `off` in the full-length mask until the operator fixes the binding. A conflicting pump binding is not commanded on. The heartbeat for that pump slot is `off`.

Schedules store zone object ids and one pump object id. They do not store slot numbers. Rebinding a zone to another solenoid does not edit the schedule.

### Calibration

Motherboard value is a raw int32. Two operator-entered points map `raw_empty` to 0 litres and `raw_full` to `capacity_litres`.

```text
span = raw_full - raw_empty
fraction = (raw - raw_empty) / span
litres = clamp(fraction * capacity, 0, capacity)
```

If `raw_full < raw_empty` the span is negative and the same formula inverts the scale. That is the distance-style transmitter case and it must work. Example: empty 4000, full 1000, capacity 1000, raw 2500 → 500 litres. Raw at or beyond the empty point clamps to 0. Raw at or beyond the full point clamps to capacity.

`disconnected` and `unavailable` have no level. The fill is empty and litres are absent. If `raw_empty == raw_full`, or either point or the capacity is missing, or the status is `connected` but no raw value was parsed, the tank is uncalibrated: the UI shows the raw integer and an empty fill. Capacity must be `> 0` when set. The domain does not assume 4 mA or 20 mA, because the daughterboard firmware that would define that scale does not exist yet.

History stores the MQTT text, not litres. Litres on a chart are computed at read time from the tank's current calibration, so editing the two points reinterprets old samples instead of rewriting them.

`is_stale(received_at, now)` is true when `now - received_at >= 180 seconds`. At 179 seconds the channel is fresh. The receive time of a retained message on connect counts as `received_at`. The UI uses that timestamp so a silent channel can go stale without a further packet. The server also sweeps every 30 seconds and pushes one snapshot if any channel crossed the threshold, so a browser with a skewed clock is not the only clock. The domain predicate is what tests pin; the sweep is an adapter.

### Schedules

A schedule has: `id`, `name`, `enabled`, days of week (ISO Monday = 0 through Sunday = 6, at least one day), local start minute (`0..1439`), duration seconds (`60..14400`), a list of zone ids, and one pump object id.

Site settings hold an IANA timezone (default `UTC` until the operator changes it), plus latitude and longitude (both null, or both set, latitude `-90..90`, longitude `-180..180`). The engine converts `at` (timezone-aware UTC) with `zoneinfo`. v1 does not call a weather or geocoding API. A banner is shown while the timezone is still `UTC`, because civil watering times would otherwise be wrong. Commands still work.

Civil start instants use these two DST rules, and no others. A start minute that does not exist on that civil date is skipped that day. `schedule_covers` is false for an occurrence that would have started in the gap, and the start is not moved to the next valid minute. Australia/Sydney springs forward on the first Sunday in October: on 2026-10-04 the local clock jumps from 02:00 AEST to 03:00 AEDT, so 02:30 does not exist. A Sunday 02:30 schedule does not run that morning. A start minute that happens twice uses the first occurrence only (`fold=0`). It does not start again on the second occurrence, and the duration is measured from that first absolute instant. Australia/Sydney falls back on the first Sunday in April: on 2026-04-05, 02:30 happens at 15:30 UTC (`+11:00`, fold 0) and again at 16:30 UTC (`+10:00`, fold 1). Only 15:30 UTC starts the run. `test_dst_gap_skips_missing_start_australia_sydney` and `test_dst_fold_uses_first_occurrence_only_australia_sydney` pin both nights.

`schedule_covers(schedule, at, tz)` is true when `at` falls inside a run that started on a selected local day at `start_minute` and has not yet reached `duration`. The stop may lie on the next civil day. That next day does not have to be selected. A Monday 22:00 start with a 3-hour duration covers until Tuesday 01:00. Disabled schedules never cover.

Edges are transitions of `schedule_covers` between ticks, not a cron firing in isolation. The service ticks at least once a second and also on every reported-state update. On process start and on every MQTT reconnect, before that session's first publish, the engine compares persisted phase with `schedule_covers` at `now`. A schedule whose window still contains `now` is resumed, not skipped until tomorrow. A schedule whose window no longer contains `now` gets a synthesized stop even though no tick saw the edge while the process was down or the socket was gone. That synthesis does not clear manual holds and does not clear `suppress_auto_on`. It only removes the schedule's own want, then `resolve_desired` runs. The resulting bits are persisted before the publish. There is no all-off blast.

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Starting: start edge, at least one bound zone, advisor allows
  Idle --> Idle: no bound zone, or advisor refuses this occurrence
  Starting --> Running: at least one bound zone reported on
  Starting --> Starting: five seconds elapsed and zero zones confirmed on
  Starting --> Stopping: stop edge before the pump was started
  Running --> Stopping: stop edge
  Stopping --> Idle: pump reported off or unbound or already off, or 5 seconds elapsed
```

Start edge:

- Call `WeatherAdvisor.allow(schedule, at)` once for that occurrence, not on every tick. v1 returns true. If it returns false, store the occurrence start and do not retry until the next occurrence. Do not open valves.
- Resolve zone ids to solenoid channels. Skip missing, unbound, or kind-conflicting zones. If none remain, do not mark the schedule active and do not start the pump.
- Clear manual holds on the channels this edge includes (those zones, and the pump if it is bound).
- Set those zones' desired bits on. Leave every other channel as it was.
- Enter `Starting`. The pump desired bit stays off. There is no deadline that starts the pump.
- On every later tick, a bound zone counts as confirmed only when its latest report is `on`, `is_stale` is false, and that payload is not the first retained delivery of the topic in this MQTT session. `disconnected`, `unavailable`, still `off`, unseen, stale, and `session_replay` do not count, even if the replay text is `on`. A later message on that same topic in the same session can confirm, including a second `on`.
- The first such confirmed `on` starts the pump, if the pump is bound, not fault-blocked, and not `suppress_auto_on`. Enter `Running`. Do not wait for the other zones. Do not wait 5 seconds once one zone is confirmed. Desired zone bits are still published immediately. The replay gate blocks only the pump-start step.
- If 5 seconds pass with zero confirmed `on` reports, stay in `Starting`. Keep those zones desired-on for the rest of the window. Re-check every tick. The first later confirmed `on` starts the pump. Zero confirmed `on` at the deadline does not.
- If the pump object is missing or unbound when that first `on` arrives, enter `Running`, record `pump_unbound`, and do not publish a pump command. Opening solenoids without a pump is the safe direction. Starting a pump with no bound zone, or with no zone actually on, is not.
- A manual zone command during `Starting` still does not start or stop the pump. That is decision 4. The schedule's own pump step is the only thing that starts it, and only after a confirmed `on`.

Stop edge, including disabling or deleting an active schedule (delete is rejected while referenced, so disable is the supported early stop):

- Clear manual holds on the channels this live edge includes, then recompute. A synthesized missed stop does not clear holds.
- If another active schedule or a remaining manual hold still wants the pump on, do not turn it off. Otherwise set the pump desired off and enter `Stopping` with deadline `at + 5 seconds`.
- If this schedule never commanded the pump and the resolved pump bit is already off, skip the wait.
- When the pump reports `off`, or it is unbound, or the deadline passes, set this schedule's zones off unless another active schedule or a manual hold still wants them on. Enter `Idle`.

Overlap: two schedules may run together. After holds are applied, a solenoid bit is on if any active schedule wants it or a manual hold says on. A pump is on if any active schedule that has reached the pump step names it, or a manual hold says on, and fault and `suppress_auto_on` do not force it off. Shared zones stay on when one of two schedules stops.

Return to schedule clears the manual holds on the channels of that one control (the zone's solenoid, or that pump) and reapplies the current schedule result immediately. It does not wait for an edge. It does not clear holds on other controls. If no schedule includes the channel, the result is off.

A manual on for a channel that no schedule includes stays on until Return to schedule. The heartbeat keeps the firmware window alive for that held on. There is no edge to reclaim it.

Disabling a schedule while it is active is a stop edge. Toggling it back on inside the same window is a new start edge.

### Provisions that do nothing surprising in v1

```python
class WeatherAdvisor(Protocol):
    def allow(self, schedule: Schedule, at: datetime) -> bool:
        """Return whether this occurrence may start.

        Called once per start edge, not per tick. False skips the
        occurrence until the next one. Stop edges are not consulted.

        Args:
            schedule: The schedule that would become active.
            at: Timezone-aware UTC instant of the edge.

        Returns:
            True to open valves. The v1 object always returns True.
        """


class SunPosition(Protocol):
    def elevation(self, at: datetime) -> float | None:
        """Solar elevation in degrees above the horizon.

        Args:
            at: Timezone-aware UTC instant.

        Returns:
            Degrees, or None when unknown. The v1 object returns None.
            The renderer treats None as the fixed daytime light.
        """
```

`AlwaysAllow` and `NoSun` are the v1 objects. Site latitude and longitude are stored for a later caller. No sun model, no weather rule, no API key, no network call. The isometric lights do not read the clock.

### Isometric view

Orthographic camera. The home pose looks at the scene bounds from the +X +Y +Z side: camera position is `target + normalize(1, 1, 1) * distance`. That is yaw 45° and pitch `asin(1 / sqrt(3))` ≈ 35.264°. Zoom frames the projected bounds. An empty yard still draws a ground plane of at least 32 by 32, expanded to the bounds plus a margin of 4 when objects exist. The ground size is computed in the same pure function as the camera. It is not an asset.

Detail pages move the camera onto the front normal, up is +Y, looking at the block centre, zoomed to frame that face with a padding factor of 1.4. The move is a smoothstep from the start pose to the end pose over 600 ms, advanced in the render loop from the frame delta. No animation library. When the page has several objects, they are ordered by name and the arrows run the same transition. Home is the angled overview, not a front face.

Selecting a controller block highlights every yard object whose binding uses that prefix. The highlight is a colour change on the existing material, not an outline pass.

Edit mode is shown only when `editModeAvailable(widthPx, authenticated)` is true: authenticated and `widthPx > 768`. A narrow phone still views the yard and still opens the command pages. Editing is for a pointer. The edit control is not rendered on a narrow viewport; it is not merely `opacity: 0`.

Edit mode, when shown: a palette of the six types, drag on the ground plane, integer snap, per-axis resize with minimum 1, rotate by 90°. Save is `PUT /api/layout` with the revision the editor loaded. A 409 replaces the local document with the server document and tells the operator the other tab won.

What v1 animates, and nothing else:

- Tank fill: a second box, same footprint, height `fill_fraction` times the inner height, sitting on the inner floor. No fill mesh when the fraction is 0. No custom shader. Uncalibrated and disconnected tanks draw no fill.
- Pump: while the reported state is `on`, that mesh's material `emissiveIntensity` follows a sine of the frame clock. The material object is not allocated per frame.
- Open zone: a small shift to the `royal` token while the reported solenoid state is `on`.

Shadows are off. One `MeshLambertMaterial` per colour token, plus the fill material and the highlight variant. One shared `BoxGeometry` scaled per object. One ambient light and one directional light. `castShadow` and `receiveShadow` stay false. No textures, no glTF, no Draco, no environment map, no Suspense boundary, no `useProgress`, no progress or loading component anywhere in `web/src`.

The layout document is well under 200 objects and a few kilobytes. It arrives in the bootstrap payload. The first React commit that has the parsed document draws the ground and the blocks together. Target: the yard is on screen within 100 ms of that JSON being in memory on a mid-range phone. There is nothing to preload. The WebSocket connects after that commit. A broker-disconnected line of text is allowed. A bar, a skeleton that gates the canvas, and a suspense fallback are not.

`blocksFromLayout`, `homePose`, `frontPose`, and `lerpPose` are pure and are what vitest runs. They do not construct a WebGL context.

Visual language from `DesignIdea.md`: flat UI, neutral grays and whites, royal accents. Plain CSS variables. No component library.

### History

`should_store_sample` stores a row when the payload text changes, and stores at most one identical payload per 5 minutes when a republish arrives. It does not invent rows for minutes in which no MQTT message arrived. A gap in the series is a gap on the wire. Slot lines, which are not republished every minute, therefore accumulate a row per change plus the occasional 5-minute duplicate only if a duplicate actually arrives (it usually does not). That is fine.

Planning envelope for one household: 4 controllers, 4 slots each, about 16 zones, a handful of tanks, a handful of pumps. Budget 50 series (16 slot lines + 16 solenoids + 8 sensors + 4 pumps, with headroom). The sensor daughterboard hardware tops out at three 4–20 mA inputs; the motherboard protocol allows 16. The budget uses 8 sensor series, not 256.

Unchanged cadence is 12 samples per hour.

```text
12 * 24 * 365.25 * 2 = 210,384 rows per series over 2 years
50 * 210,384        = 10,519,200 rows
```

At about 120 bytes per row including the `(series_id, received_at)` index, that is about 1.3 GB. Budget 2 GB for the table, indexes, and WAL. A sensor that changes on every 60-second poll is about 1.05 million rows in two years, roughly 130 MB for one series and about 1 GB for eight noisy series, still inside the budget if the valves stay on the 5-minute cadence. Storing every firmware duplicate with no 5-minute cap would be about five times the stable case, around 6 GB, which is the reason for the cap.

Retention deletes rows older than 2 years, 5,000 rows per transaction, once an hour, so a purge cannot stall the asyncio loop for the whole table. The file stays bounded. Expect a 32 GB SD card. The database is one file under `/var/lib/watering-dashboard/`. Backup uses SQLite's backup API, not a copy of the db file that ignores the WAL.

Read API: ranges of 24 hours or less return the stored points, even when that is more than 500. Longer ranges call `bucket_samples` in the domain. The server must not ship millions of rows. The function splits the range into `min(max_points, len(points))` equal time buckets, default `max_points` 500, and takes the last payload of each non-empty bucket. It also inserts a point where the payload changes, but only when every such change still fits under `max_points`. If the change-points would exceed the cap, it returns the bucket ends only and drops the extra edge points. The result length is at most `max_points`. A year of one-minute changes therefore keeps bucket ends, not every edge. The chart does not receive 10 million points, and it does not bucket them again.

### Composition and config

`server/src/watering_dashboard/app.py` is the composition root. It constructs repositories, the MQTT adapter, the scheduler task, and the FastAPI app. Tests build the app with an in-memory repository and a fake publisher.

Config path comes from `WATERING_CONFIG`, default `config.toml` beside the working directory. The real file is gitignored and mode `0600` on the Pi. `config.example.toml` is committed with a placeholder password.

```toml
[server]
bind = "0.0.0.0"
port = 8080
cookie_secure = false

[mqtt]
host = "127.0.0.1"
port = 1883
username = "dashboard"
password = "replace-me"

[storage]
sqlite_path = "/var/lib/watering-dashboard/dashboard.sqlite"
```

`cookie_secure = false` is the LAN HTTP default. Set it true only behind HTTPS. The process does not terminate TLS in v1.

### Agents.md edit

The dashboard `Agents.md` currently requires camelCase functions, PascalCase types, a leading underscore on privates, and a docstring on every function. That matches the TypeScript UI and fights PEP 8. The first slice replaces section 2, "Naming & code style", with the wording below. TDD, desktop-testable domain, `docs/ARCHITECTURE.md`, a short doc per major module, and narrow interfaces stay as they are. Spacing follows the pasted rule, not the old "one blank line between every function" line. The firmware repository is not touched.

```text
2. Naming & code style
   - Python (server/): PEP 8. Modules, functions, and variables are snake_case.
     Classes and exceptions are PascalCase. Non-public names have a leading
     underscore. Every function has a docstring stating purpose, parameters,
     and return value. Docstrings use Google style (Args, Returns, Raises).
     Tests are pytest. PEP 8 wins for spacing: two blank lines between
     top-level functions and classes. One blank line between methods.
   - TypeScript (web/): functions and values are camelCase. Components and
     types are PascalCase. Exported functions have TSDoc stating purpose,
     parameters, and return value. One blank line between functions.
   - Prefer clear descriptive names, keep consistent indentation and formatting.
   - The firmware repository is C++ and is not governed by this file.
```

### Package layout

```text
server/pyproject.toml
server/src/watering_dashboard/domain/codec.py
server/src/watering_dashboard/domain/yard.py
server/src/watering_dashboard/domain/bindings.py
server/src/watering_dashboard/domain/calibration.py
server/src/watering_dashboard/domain/desired.py
server/src/watering_dashboard/domain/repeater.py
server/src/watering_dashboard/domain/schedule.py
server/src/watering_dashboard/domain/advisors.py
server/src/watering_dashboard/domain/history.py
server/src/watering_dashboard/persistence/
server/src/watering_dashboard/mqtt_adapter/
server/src/watering_dashboard/api/
server/src/watering_dashboard/app.py
server/tests/
web/                          # Vite, React, TypeScript
docs/ARCHITECTURE.md
docs/mqtt-codec.md
docs/yard-and-bindings.md
docs/desired-state-and-schedules.md
docs/persistence.md
docs/api.md
docs/mqtt-adapter.md
docs/web-ui.md
docs/isometric-view.md
docs/history.md
docs/deployment.md
deploy/watering-dashboard.service
deploy/mosquitto.acl.example
config.example.toml
```

### Protocol-facing signatures

These are the small, testable surfaces. Adapters call them. They do not open sockets or files.

```python
def parse_slot_line(payload: str) -> SlotSnapshot:
    """Parse a retained ``P/slot/N`` payload.

    Args:
        payload: Raw MQTT text, without the topic.

    Returns:
        A snapshot. Unrecognized text has state ``unknown`` and does not raise.
    """


def parse_sensor_payload(payload: str) -> SensorSample | None:
    """Parse ``connected <int32>``, ``disconnected``, or ``unavailable``.

    Args:
        payload: Raw MQTT text.

    Returns:
        The sample, or None when the text is malformed or the integer
        does not fit in int32.
    """


def parse_solenoid_payload(payload: str) -> str | None:
    """Parse ``on``, ``off``, ``disconnected``, or ``unavailable``.

    Args:
        payload: Raw MQTT text.

    Returns:
        The matched word, or None.
    """


def parse_pump_payload(payload: str) -> str | None:
    """Parse ``on``, ``off``, ``fault``, or ``unavailable``.

    Args:
        payload: Raw MQTT text.

    Returns:
        The matched word, or None.
    """


def parse_device_topic(prefix: str, topic: str) -> DeviceTopic | None:
    """Classify a topic under one registered prefix.

    Args:
        prefix: Controller topic prefix, without a trailing slash.
        topic: Full topic.

    Returns:
        A slot, sensor, solenoid, or pump reference with 1-based indexes,
        or None if the topic is outside the contract or the prefix.
    """


def format_solenoid_mask(slot: int, on_flags: Sequence[bool]) -> str:
    """Format a ``P/solenoid`` payload.

    Args:
        slot: Motherboard slot, 1..4.
        on_flags: Desired bit per output, index 0 meaning solenoid 1.
            Length 1..16. True is ``on``.

    Returns:
        ``"<slot> on off ..."`` with single spaces and no trailing space.

    Raises:
        ValueError: slot or length is outside the firmware range.
            This does not know the module count. The repeater checks that.
    """


def format_pump_command(slot: int, verb: Literal["on", "off", "reset"]) -> str:
    """Format a ``P/pump`` payload.

    Args:
        slot: Motherboard slot, 1..4.
        verb: Lowercase command.

    Returns:
        ``"<slot> <verb>"``.

    Raises:
        ValueError: slot or verb is illegal.
    """


def format_sensor_read(slot: int, sensor: int) -> str:
    """Format a ``P/sensor/read`` payload.

    Args:
        slot: 1..4.
        sensor: 1..16.

    Returns:
        ``"<slot> <sensor>"``.

    Raises:
        ValueError: either index is outside range. The firmware drops
            anything else and drops a fifth request while four are queued.
            The dashboard does not track that queue.
    """


def tank_level(
    raw: int | None,
    status: str,
    capacity_litres: float | None,
    raw_empty: int | None,
    raw_full: int | None,
) -> TankLevel:
    """Map a raw int32 to litres and a fill fraction.

    Args:
        raw: Parsed int32 when status is ``connected``, else None.
        status: ``connected``, ``disconnected``, or ``unavailable``.
        capacity_litres: Tank capacity. None means uncalibrated.
        raw_empty: Raw value that means empty.
        raw_full: Raw value that means full. May be less than raw_empty.

    Returns:
        Litres clamped to ``0..capacity`` when calibrated and connected.
        Otherwise litres is None and the fill fraction is 0. An inverted
        span uses the same linear formula. Equal raw points are uncalibrated.
    """


def save_layout(current: YardLayout, proposed: YardLayout) -> YardLayout:
    """Accept a yard edit under optimistic concurrency.

    Does not look at schedules. Call ``layout_delete_conflicts`` before
    this when the proposed document drops object ids.

    Args:
        current: Stored document.
        proposed: Client document, including the revision it loaded.

    Returns:
        The snapped document with revision incremented by one.

    Raises:
        RevisionConflict: revisions differ. Carries the current document.
        ValueError: type, facing, size, colour, id, or object count is illegal.
    """


def layout_delete_conflicts(
    removed_ids: Sequence[str],
    schedule_refs: Mapping[str, Sequence[str]],
) -> list[LayoutDeleteConflict]:
    """Report schedules that still name an object the layout would drop.

    Args:
        removed_ids: Object ids present in the stored layout and absent
            from the proposed one.
        schedule_refs: Object id to the schedule ids that store it.
            Built from the schedule table. Empty when nothing is scheduled.

    Returns:
        One conflict per removed id that is still referenced, each carrying
        the object id and the schedule ids. Empty when the delete may proceed.
        Does not write.
    """


def release_orphan_channels(
    previous: Sequence[Binding],
    proposed: Sequence[Binding],
    desired: DesiredState,
) -> DesiredState:
    """Turn off channels that a rebind, unbind, or delete just abandoned.

    Args:
        previous: Bindings before the write.
        proposed: Bindings after the write.
        desired: Desired bits and manual holds.

    Returns:
        A copy of ``desired`` where every solenoid or pump channel that
        lost its object is off and has no manual hold. Channels that
        gained an object are left as they were. They do not inherit the
        abandoned hold. The caller publishes a legal mask or pump ``off``
        immediately when the length can be formed.
    """


def validate_bindings(
    objects: Sequence[SceneObject],
    bindings: Sequence[Binding],
    discovery: Discovery,
    controllers: set[str],
) -> None:
    """Type-check the whole binding set.

    Args:
        objects: Yard objects in the layout being saved with.
        bindings: Every binding in the proposed set, not one row in isolation.
        discovery: Latest slot kinds. Missing slots do not reject.
        controllers: Registered prefixes.

    Returns:
        None.

    Raises:
        BindingError: decor or plant given a binding; a tank, zone, pump,
            or controller missing the binding it requires; kind contradicts
            discovery; prefix unknown; channel outside 1..4 or 1..16;
            two objects share one channel; two controller blocks share
            one prefix.
    """


def solenoid_count(discovery: Discovery, prefix: str, slot: int) -> int | None:
    """Return the legal confirmed output count, or None.

    Args:
        discovery: Slot line, present channels, and each channel's
            ``received_at`` history for the open and completed poll cycles.
            A cycle ends when a publish has a lower channel index than the
            highest index in the open cycle, and also when the next publish
            is channel 1 and the open cycle already published channel 1.
            The publish that ends a cycle belongs to the next cycle.
            Silence does not end a cycle.
        prefix: Controller prefix.
        slot: 1..4.

    Returns:
        N when a later completed cycle republished every member of
        ``{1..N}``, including ``{1}``, and ended with that exact set.
        The first assembly does not count, and the publish that closes
        it belongs to the next cycle. None when nothing has been
        confirmed, the slot is not an online solenoid, a gap means the
        set was not exact, or any higher channel is now ``on``, ``off``,
        or ``disconnected``. A wall-clock gap does not confirm. The
        returned N is the only length that may be published.
    """


def solenoid_masks_due(
    discovery: Discovery,
    desired: Mapping[tuple[str, int, int], bool],
    kind_conflicts: set[tuple[str, int, int]],
    now: datetime,
) -> list[Outbound]:
    """Build solenoid heartbeats that are safe to publish.

    Args:
        discovery: Slot lines, channel observations, and confirmed counts.
        desired: Desired on bits. Missing bits are off.
        kind_conflicts: Channels whose binding kind no longer matches the
            slot. Each such channel inside a confirmed count is the word
            ``off``. The word is not dropped.
        now: Not used to confirm a count. A quiet gap does not confirm.

    Returns:
        One QoS-1 retain-false outbound per slot whose mask length equals
        the legal confirmed count and can be formed. A slot with no legal
        count, a higher channel above that count, or a gap inside it, is
        absent. Sibling slots are still returned. The function never
        returns a mask shorter than a still-legal confirmed count, and it
        never returns the old length after a higher channel has appeared.
    """


def pump_heartbeats_due(
    discovery: Discovery,
    desired_on: Mapping[tuple[str, int], bool],
    reported: Mapping[tuple[str, int], str],
    suppress_auto_on: set[tuple[str, int]],
) -> list[Outbound]:
    """Build pump on/off heartbeats. Never reset.

    Args:
        discovery: Slots whose latest line is Online Pump.
        desired_on: Resolved desired bit per pump slot.
        reported: Latest payload per pump slot.
        suppress_auto_on: Slots latched off after reset.

    Returns:
        ``N off`` when the report is fault, the latch is set, or desired
        is off. Otherwise ``N on``. QoS 1, retain false.
    """


def reset_sequence(prefix: str, slot: int) -> list[Outbound]:
    """Build the two publishes for a confirmed fault reset.

    Args:
        prefix: Controller prefix.
        slot: 1..4.

    Returns:
        ``N off`` followed by ``N reset``. The caller stores desired off
        and sets the latch before publishing. The reset publish is not
        repeated by the heartbeat.
    """


def resolve_desired(
    channels: Sequence[ChannelId],
    schedules: Sequence[Schedule],
    runtime: Mapping[str, ScheduleRuntime],
    holds: Mapping[ChannelId, ManualHold],
    reported: Mapping[ChannelId, str],
    suppress_auto_on: set[ChannelId],
    at: datetime,
    tz: ZoneInfo,
) -> dict[ChannelId, bool]:
    """Resolve the desired bit for each channel at one instant.

    Args:
        channels: Solenoid and pump channels under consideration.
        schedules: Stored schedules.
        runtime: Phase of each schedule, already advanced by ``schedule_tick``.
        holds: Manual holds still in force.
        reported: Latest payloads. Fault forces a pump bit off.
        suppress_auto_on: Post-reset latches.
        at: Timezone-aware UTC instant.
        tz: Site timezone.

    Returns:
        Desired on/off per channel. Does not publish.
    """


def schedule_tick(
    schedules: Sequence[Schedule],
    runtime: dict[str, ScheduleRuntime],
    holds: dict[ChannelId, ManualHold],
    suppress_auto_on: set[ChannelId],
    reported: ReportedView,
    bindings: BindingIndex,
    tz: ZoneInfo,
    advisor: WeatherAdvisor,
    at: datetime,
) -> TickResult:
    """Advance schedules across one instant.

    Args:
        schedules: Stored schedules.
        runtime: Phase before this tick.
        holds: Manual holds. A live start or stop edge that includes a
            channel removes that hold. A synthesized missed stop, used
            before the first publish of a session, does not.
        suppress_auto_on: Cleared only by a later start edge or a user On
            handled outside this function.
        reported: Latest on/off/fault, including whether the payload is the
            session's first retained delivery. A zone starts the pump only
            when this is a later in-session ``on`` and the channel is not
            stale. The stop wait still ends early when the pump reports off.
        bindings: Object id to channel. Unbound zones are skipped.
        tz: Site timezone.
        advisor: Consulted once when a schedule would enter its window.
        at: Timezone-aware UTC instant. The function does not read a clock.

    Returns:
        New runtime, holds, and the phase transitions that happened.
        The caller then runs ``resolve_desired``.
    """


def should_store_sample(
    previous_payload: str | None,
    previous_at: datetime | None,
    payload: str,
    received_at: datetime,
) -> bool:
    """Decide whether an inbound payload becomes a history row.

    Args:
        previous_payload: Last stored text for this series, if any.
        previous_at: When that row was stored.
        payload: New MQTT text.
        received_at: When this process handled the message.

    Returns:
        True when the text changed, or when the same text has not been
        stored for 5 minutes. False when no time has been reached and
        the text is unchanged. Does not invent rows for silent gaps.
    """


def bucket_samples(
    points: Sequence[SamplePoint],
    range_start: datetime,
    range_end: datetime,
    max_points: int = 500,
) -> list[SamplePoint]:
    """Down-sample one series for a read longer than 24 hours.

    The API does not call this for a range of 24 hours or less. Those
    reads return the stored points unchanged.

    Args:
        points: Stored samples in time order.
        range_start: Inclusive start of the requested range.
        range_end: Exclusive end of the requested range.
        max_points: Cap. Defaults to 500.

    Returns:
        At most ``max_points`` points. The range is split into
        ``min(max_points, len(points))`` equal buckets. Each non-empty
        bucket contributes its last payload. Payload changes are inserted
        as well only when every change still fits under ``max_points``.
        If they would not, the result is the bucket ends only.

    Raises:
        ValueError: ``max_points`` is below 1, or ``range_end`` is not
            after ``range_start``.
    """


def is_stale(received_at: datetime | None, now: datetime) -> bool:
    """Report whether a channel republish is overdue.

    Args:
        received_at: Last time this process handled a payload. None if unseen.
        now: Comparison instant.

    Returns:
        True when a payload has been seen and ``now - received_at`` is
        at least 180 seconds. Unseen is not stale; the UI calls it unseen.
    """
```

TypeScript surfaces vitest owns:

```typescript
/** One box the isometric view can draw without loading an asset. */
export function blocksFromLayout(layout: YardLayout): BoxDescriptor[]

/** Orthographic home pose. Pitch is asin(1 / sqrt(3)). */
export function homePose(objects: BoxDescriptor[]): CameraPose

/** Orthographic pose on the object's front normal. */
export function frontPose(object: BoxDescriptor): CameraPose

/** Smoothstep from pose a to pose b. t is 0..1 over 600 ms. */
export function lerpPose(a: CameraPose, b: CameraPose, t: number): CameraPose

/** Edit mode is for an authenticated pointer, not a narrow phone. */
export function editModeAvailable(widthPx: number, authenticated: boolean): boolean
```

The UI does not reimplement `tank_level` or `bucket_samples`. Bootstrap and history responses already carry `litres`, `fill_fraction`, and the points to plot. vitest feeds the chart a fixture of that JSON. It does not bucket.

## API / Interface Changes

There is no existing HTTP API. This is the v1 surface. Commands are REST so authorization and tests stay on the request. The WebSocket is server-to-client only. Client frames other than ping are ignored. The socket does not accept commands.

Unauthenticated reads: `GET /api/bootstrap`, `GET /api/layout`, `GET /api/bindings`, `GET /api/live`, `GET /api/history`, `GET /api/schedules`, `GET /api/site`, `GET /api/controllers`, `GET /api/session`, `GET /api/health`, and `GET /api/ws` (upgrade).

Authenticated writes: everything that mutates, including pump reset and immediate sensor read.

| Method and path | Auth | Behaviour |
| --- | --- | --- |
| `POST /api/setup` `{password, setup_token?}` | no | 201 and a session cookie when the gate below passes and no operator exists. 409 if one does. 401 if a non-loopback caller omits the token or sends the wrong one. No row and no cookie on 401. |
| `POST /api/login` `{password}` | no | 204 and cookie, or 401. 409 `setup_required` if no operator yet. |
| `POST /api/logout` | yes | 204, deletes the session row. |
| `GET /api/session` | no | `{authenticated, setup_required}`. `setup_required` is true while the operator table is empty. |
| `GET /api/health` | no | `{ok, mqtt_connected}`. No tank readings. |
| `GET /api/bootstrap` | no | Layout, bindings, site, live snapshot. First paint. |
| `GET /api/layout` | no | `{revision, objects}`. |
| `PUT /api/layout` | yes | Body includes `revision`. 409 with the current document on conflict. 409 `schedule_ref` if a delete is still referenced. |
| `GET /api/bindings` | no | Binding rows plus the single `binding_set.revision`. |
| `PUT /api/bindings` | yes | Body includes that integer. 409 `binding_revision_conflict` returns the current integer and the current rows. |
| `GET /api/controllers` | no | Registered prefixes plus discovered slots and channels. |
| `POST /api/controllers` `{prefix}` | yes | Insert and subscribe. 409 if the prefix exists. 400 if the pattern fails. |
| `DELETE /api/controllers/{prefix}` | yes | 409 if a binding remains. Otherwise unsubscribe and delete. History rows stay. |
| `GET /api/schedules` | no | List, including enabled flag and next edge in site local time. |
| `POST /api/schedules`, `PUT /api/schedules/{id}`, `DELETE /api/schedules/{id}` | yes | Zone ids must be zones. Pump id must be a pump. Duration 60..14400. At least one weekday. |
| `GET /api/site`, `PUT /api/site` | write is auth | Timezone, latitude, longitude. |
| `POST /api/zones/{id}/command` `{state: on\|off\|schedule}` | yes | Persists the hold or clears it. Does not publish a pump topic because of this call. 202 if the solenoid mask cannot be published yet. 204 if the mask was handed to the publisher. |
| `POST /api/pumps/{id}/command` `{state: on\|off\|reset\|schedule}` | yes | `on` while fault is 409 `pump_fault` and publishes nothing new except the continuing `off` heartbeat. `reset` while not fault is 409. Success publishes `off` then `reset`. |
| `POST /api/sensors/{id}/read` | yes | One `P/sensor/read`. 204. The firmware queue of four is documented in the UI and not tracked here. |
| `GET /api/history` | no | `object_id`, `from`, `to`. Ranges of 24 hours or less return stored points. Longer ranges are `bucket_samples` output, at most 500 points. Litres for tanks come from the current calibration. |
| `GET /api/live` | no | Snapshot: reported, desired, stale, fill, `mqtt_connected`, active schedule ids, and `cutoff_unprotected` slots. |
| `GET /api/ws` | no | Upgrade. If `Origin` is present, its host must equal the request `Host`. Otherwise 403 and the socket is not taken. A missing `Origin` is allowed. First message is a snapshot. Later messages are snapshots on change and on the 30-second stale sweep. |

Session cookie: name `wd_session`, httpOnly, SameSite=Lax, Path=/, no Domain attribute (host-only), Max-Age 30 days. `Secure` when the request is HTTPS or `cookie_secure` is true. The token is 32 random bytes, stored as a SHA-256 hash. Login failures are generic. After 5 failures in the process, each further attempt waits 2 seconds. There is no permanent lockout.

Setup gate, while the operator table is empty. Process start mints a one-time token of 128 bits, url-safe, and prints one line to stdout, which journald captures: `setup token: <token>`. It is not printed again on later requests. `POST /api/setup` from loopback (`127.0.0.1` or `::1`) may omit `setup_token`. Any other source address must send that exact token. A missing or wrong token is 401, and the handler does not insert a row and does not set a cookie. Success deletes the token so it cannot be reused. Deleting the operator row, which is the forgotten-password recovery in the deployment doc, mints a new token, prints it the same way, and re-arms the gate. The next non-loopback setup needs the new token. There is one household and no mail server. `test_setup_from_non_loopback_requires_token` covers a wrong token, a missing token, and a loopback call with no token.

### Normative JSON

These bodies are the contract. The first slice copies them into `docs/api.md` verbatim. That file does not say "see the spec." Field names below are what the UI sends. The schedule table stores `days_mask`; the wire format is `days`, an array of integers, Monday = 0 through Sunday = 6. `Date.getDay()` is Sunday = 0 and must not be sent raw. The UI converts.

Bootstrap, `GET /api/bootstrap`:

```json
{
  "layout": {"revision": 3, "objects": []},
  "bindings": {"revision": 1, "items": []},
  "site": {"timezone": "UTC", "latitude": null, "longitude": null},
  "live": {
    "mqtt_connected": false,
    "reported": [],
    "desired": [],
    "active_schedule_ids": [],
    "cutoff_unprotected": []
  }
}
```

Live snapshot and the WebSocket frame use the same `live` object, with `"type": "snapshot"` on the socket only:

```json
{
  "type": "snapshot",
  "mqtt_connected": true,
  "reported": [
    {"prefix": "watering", "slot": 1, "kind": "solenoid", "channel": 1, "payload": "off", "received_at": 1780000000000, "stale": false}
  ],
  "desired": [
    {"prefix": "watering", "slot": 1, "kind": "solenoid", "channel": 1, "on": false, "manual_hold": false}
  ],
  "active_schedule_ids": [],
  "cutoff_unprotected": [{"prefix": "watering", "slot": 2}]
}
```

Layout write, `PUT /api/layout`:

```json
{"revision": 3, "objects": [{"id": "z1", "type": "zone", "name": "Front", "position": {"x": 1, "y": 0, "z": 2}, "size": {"x": 2, "y": 1, "z": 1}, "facing": 0, "colour": "green"}]}
```

Binding write, `PUT /api/bindings`. `revision` is `binding_set.revision`, one integer for the whole set:

```json
{"revision": 1, "items": [{"object_id": "z1", "prefix": "watering", "slot": 1, "channel": 1, "kind": "solenoid"}]}
```

Schedule write, `POST /api/schedules`. `days` `[0, 2]` is Monday and Wednesday:

```json
{"name": "Morning", "enabled": true, "days": [0, 2], "start_minute": 360, "duration_seconds": 900, "zone_ids": ["z1"], "pump_id": "p1", "colour": "royal"}
```

Zone command and pump command:

```json
{"state": "on"}
```

```json
{"state": "reset"}
```

`state` for a zone is `on`, `off`, or `schedule`. For a pump it is `on`, `off`, `reset`, or `schedule`.

Error object. Every error body has `error`. The other fields appear only when that error has them:

```json
{"error": "revision_conflict", "revision": 4, "layout": {"revision": 4, "objects": []}}
```

```json
{"error": "binding_revision_conflict", "revision": 2, "bindings": {"revision": 2, "items": []}}
```

```json
{"error": "schedule_ref", "schedule_ids": ["morning"]}
```

```json
{"error": "pump_fault"}
```

A command that is stored but not published is 202, not an error:

```json
{"pending_hardware": true}
```

`pending_hardware` is not set on a 204. A 204 has no body.

Command path, which is what the 200 ms budget measures: authenticate, resolve in the domain, commit SQLite, then hand the outbound list to the publisher. Persist first. A publish that lands and then crashes before the commit would come back after restart as the old desired state. A commit that lands and then crashes before the publish is repaired by the startup heartbeat. A local WAL commit is well under 50 ms. End-to-end target is a publish on the LAN within 200 ms of the tap when the broker is up and the mask is legal.

Inbound path: parse, update the in-memory reported state, schedule the WebSocket send, then insert history. The fan-out target is 100 ms from the parsed MQTT message. A lost history row on a crash between those steps is acceptable. A lost desired command is not, which is why commands commit first.

SQLite is stdlib `sqlite3` on the asyncio thread, guarded by one `asyncio.Lock`. Endpoints are `async def` and await the repository. They do not touch the connection from FastAPI's threadpool. Writes are short. The retention delete is batched so it releases the lock between batches and the MQTT task can run.

Production static files: `web/dist` mounted after the API routes, with an SPA fallback to `index.html` for paths that are not `/api`. Dev: the Vite server proxies `/api` and the WebSocket to uvicorn so the browser stays on one origin. No CORS middleware. No `Access-Control-Allow-Origin: *`.

CSRF: the cookie is host-only and SameSite=Lax, and mutations are JSON POSTs. A page on another host does not get the cookie. v1 does not add a CSRF token.

Status codes used above are the contract tests pin: 200 reads, 201 setup, 204 success with no body, 202 accepted but not published, 400 bad body, 401 missing session on a write or a bad setup token from a non-loopback address, 403 WebSocket `Origin` host mismatch, 404 unknown object, 409 conflict (revision, fault, setup already done, binding, schedule reference).

## Data Model Changes

One SQLite file, `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`. `schema_version` is a single integer. The watch slice does not create a database. The command slice creates version 1: `operator`, `session`, `controller`, `slot_cache`, `channel_cache`, `desired_solenoid`, and `desired_pump`. The yard slice adds `layout`, `binding_set`, and `binding`. The schedule slice adds `site` (timezone, latitude and longitude nullable), `schedule`, and `schedule_runtime`. The history slice adds `series` and `sample`. Later changes are numbered migrations in `persistence/migrations.py`, forward only. There is no existing table to migrate. The table below is the schema after the history slice. Latitude and longitude stay null until the site slice.

| Table | Role |
| --- | --- |
| `schema_version` | One integer. |
| `operator` | At most one row. argon2id hash, created_at. |
| `session` | id, token_hash, created_at, expires_at. |
| `site` | One row. timezone text, latitude, longitude, revision. |
| `layout` | One row. revision, document JSON. |
| `binding_set` | Exactly one row. Integer `revision` for the whole binding set. |
| `binding` | object_id primary key, prefix, slot nullable, channel nullable, kind. No per-row revision. |
| `controller` | prefix primary key, created_at. |
| `slot_cache` | prefix, slot, state, kind, address, type_id, reason, received_at. |
| `channel_cache` | prefix, slot, kind, channel, payload, received_at. |
| `desired_solenoid` | prefix, slot, channel, on, manual_hold, updated_at. |
| `desired_pump` | prefix, slot, on, manual_hold, suppress_auto_on, updated_at. |
| `schedule` | id, name, enabled, days_mask, start_minute, duration_seconds, zone_ids JSON, pump_object_id, colour. `colour` is `royal`, `green`, `amber`, `violet`, or `teal`. |
| `schedule_runtime` | schedule_id, phase, phase_deadline, suppressed_occurrence_start. Survives a restart so an in-window run can resume and a missed stop can be synthesized. `phase_deadline` is the pump-off wait on a stop, not a deadline that starts the pump. |
| `sample` | id, series_id, payload, received_at. |
| `series` | id, prefix, slot, kind, channel. Unique on those four. |

`received_at` is unix milliseconds. Samples are indexed by `(series_id, received_at)`. Deleting a controller does not delete samples.

The layout JSON is the yard document described above. Bindings are not inside it, so a discovery update does not bump the layout revision and a layout save does not race the binder. They share a transaction when a layout delete cascades a binding, and that same transaction sets the abandoned channel's desired bit off and increments `binding_set.revision` by one. `PUT /api/bindings` conflict-checks that one integer, not a per-row counter. A 409 names it `binding_revision_conflict` and returns the current value.

Hardware cache rows are overwritten by MQTT. They are not history. History is `sample`.

## Alternatives Considered

### Browser as the MQTT client

The phone would subscribe to the broker and publish commands itself, and the Pi would only host Mosquitto. Rejected. The heartbeat and the schedules die when the phone sleeps, and the firmware then turns the pumps off after 3 minutes and the solenoids off after 15. Two browsers would both publish desired state and fight. Broker credentials would ship in every browser. The process on the Pi exists so those two things stay owned when the UI is gone.

### Home Assistant, Node-RED, or Grafana as the product

Those tools can show a sensor and send an MQTT payload. Rejected as the product. The thing being built is the isometric yard, the binding of a zone block to one solenoid channel, and a schedule that opens zones before the pump and holds a manual override until the next edge. Recreating that inside a general automation tool means fighting the tool, and it still leaves the wrong-length mask hazard and the reset-then-auto-on hazard to be got right. They are not a downstream integration in v1 either. Nothing here publishes to Home Assistant.

### TypeScript all the way down for the service

A Node service would match the current `Agents.md` camelCase rule and share types with the UI. Rejected because the owner chose Python. The cost is a duplicated view of the yard JSON on the TypeScript side, kept honest by treating the UI as a view: calibration, schedule resolution, and mask formatting stay in Python and arrive in API payloads. The gain is a domain that tests the way the firmware already tests, with a fake clock and no sockets, in the language the service will run in. The `Agents.md` split is the concrete consequence. Sharing a JSON schema file is unnecessary at this size; the API examples in `docs/api.md` are the contract the UI codes against.

### InfluxDB or Prometheus for readings

Rejected at this volume. The planning figure is about 10 million rows in two years at the 5-minute cadence, on the order of 1–2 GB in SQLite. A second database is a second backup, a second service on the Pi, and a second failure mode, to store a handful of slow sensors. Prometheus is a scrape model and a poor fit for "the payload changed" plus a 5-minute unchanged sample. SQLite WAL in the same process as the heartbeat is the whole storage design. If a later household somehow exceeded a few tens of millions of rows, the retention window is the knob, not a new database.

### Also rejected, briefly

- Retained command messages. They surprise a reconnecting controller and are not a heartbeat.
- JSON Patch for live updates. Full snapshots are a few kilobytes.
- aiosqlite as a required dependency. One lock around stdlib `sqlite3` on the event-loop thread is enough while writes stay short. The batch delete exists so that assumption holds.
- If-Match for layout concurrency. A `revision` field in the body is what the editor already has and what the conflict test asserts. Same idea, less header machinery.
- Subscribing to `#` and filtering client-side. A mis-typed wildcard would ingest the whole broker, including whatever else the house runs later.

## Security & Privacy Considerations

Trust boundary: the home LAN. Anyone who can attach to that LAN can read tank levels, zone state, schedules, and the yard. That is decision 5. They cannot command hardware, edit the yard, edit bindings, or edit schedules without the operator password.

Threats and what we do about them:

| Threat | Severity | Response |
| --- | --- | --- |
| Guest on Wi-Fi opens a valve | High | Mutating routes require the session cookie. Tests pin 401. While no operator exists, non-loopback `POST /api/setup` also requires the one-time token printed at process start. Deleting the operator row prints a new token and re-arms that gate. |
| Stolen controller MQTT password publishes `P/pump` | High | ACL does not grant controller users write on command topics. Default deny once an ACL file is in use. |
| One controller spoofs another's sensor topics | Medium | One Mosquitto user per controller, write limited to that prefix's `P/slot/#`. |
| Session stolen on cleartext LAN HTTP | Medium | Documented warning. Host-only cookie, httpOnly, SameSite=Lax. `Secure` when HTTPS. No port forward. Password not reused. |
| Broker or Pi exposed to the internet | High | Out of scope to build, in scope to forbid. Deployment doc says do not forward 80, 443, or 1883. No cloud account. |
| Dashboard MQTT password in git | High | `config.toml` gitignored, mode 0600. Example file has a placeholder. |
| Brute force of the one password | Low on a LAN | argon2id at 64 MiB, minimum length 10, 2-second delay after 5 failures. Recovery is a SQLite row delete, not a back door. |
| CSRF from a malicious site | Low | Host-only cookie is not sent to the Pi from another host. No CORS middleware. |
| Page on the public web reads the live socket | Medium | WebSocket upgrade rejects an `Origin` whose host is not the request `Host` (403). A missing `Origin` is allowed for non-browser clients. REST stays without `Access-Control-Allow-Origin`. |
| Log leakage of the password or session token | Medium | Logs record topic and on/off payload. They do not record passwords, password hashes, or session tokens. |
| Wrong-length mask or reset auto-on | High (safety, not confidentiality) | Refused in the domain before publish. See repeater rules. |

Mosquitto, on the Pi, reachable on the LAN because the controllers are on the LAN:

- `allow_anonymous false`
- `persistence true` so retained slot and channel messages survive a broker restart
- listener 1883 on the LAN interface, not a WAN address and not a bridge to a public broker
- password file with one `dashboard` user and one user per controller

Example ACL, also checked in as `deploy/mosquitto.acl.example`. Two boards, prefixes `watering` and `shed`:

```text
user dashboard
topic read +/slot/#
topic write +/solenoid
topic write +/pump
topic write +/sensor/read

user controller-watering
topic write watering/slot/#
topic read watering/solenoid
topic read watering/pump
topic read watering/sensor/read

user controller-shed
topic write shed/slot/#
topic read shed/solenoid
topic read shed/pump
topic read shed/sensor/read
```

The dashboard user cannot write slot status, so it cannot spoof readings into its own subscription with the same credentials it uses to command. A controller user cannot write `P/solenoid`, `P/pump`, or `P/sensor/read`. Registering a prefix in the UI does not edit this file, and it does not change the firmware's compiled topics. The `shed` lines work only after that board is built with first segment `shed`. Two boards flashed from the stock tree both still speak `watering`, and this ACL cannot stop both of them applying `watering/pump`. The operator adds the user and the four lines when they flash that build, and sets `mqtt.username` / `mqtt.password` over serial to that user. `set mqtt.client` is still required so the sessions do not collide, and it is not a substitute for the build. The deployment doc says this in one place so it is not folklore.

Lat/lon are the house location. They are readable by anyone on the LAN, same as the yard. They are not sent anywhere in v1.

## Observability

stdlib `logging` to stdout. Journald on the Pi captures it. No structlog and no metrics database.

| Event | Level |
| --- | --- |
| MQTT connected, subscribed prefix, heartbeat publish (topic and payload) | info |
| Schedule phase change, including zone ids and pump id | info |
| Process start and graceful stop | info |
| Malformed MQTT ignored (topic and a trimmed payload, capped at 80 characters) | warning |
| Broker disconnect and each reconnect attempt | warning |
| Auth failure, revision conflict, binding rejection, command rejected for fault | warning |
| Unhandled exception | error |

Not logged on requests: passwords, hashes, session tokens, the MQTT password, and the setup token. The setup token is printed once at process start and once when the operator row is deleted. It is not written again.

`GET /api/health` is the only machine-readable probe: `{ok: true, mqtt_connected: bool}`. There is no Prometheus scrape and no alert pager. The household alarm is the UI: a broker-disconnected line, a stale badge on any sensor, solenoid, or pump channel whose `received_at` is 180 seconds old or more, and a cutoff alarm on every `cutoff_unprotected` slot. Slot lines do not use the stale badge. The cutoff alarm is the one that says this slot's fail-safe is not armed while a sibling heartbeat is refreshing the controller-wide window.

The 200 ms and 100 ms figures are LAN budgets for tests with fakes (the fake publisher records the call time against the fake clock, and the WebSocket test records that a snapshot was queued before the history insert returns). They are not a cloud SLO and there is no paging if a Wi-Fi retry blows past them.

Schedule phase changes log at info. A schedule that skips because no zone is bound logs a warning once per occurrence, not once per tick. The schedule list shows `idle`, `starting`, `running`, or `stopping` from the snapshot.

## Rollout Plan

There is no feature-flag service and no staged percentage rollout. The household has one Pi. The sequence is the slice plan below: each slice is reviewable on its own, tests land before the behaviour they pin, and the Pi keeps running the existing Mosquitto for the controllers the whole time. After the watch slice the dashboard can be run by hand and only subscribes. It publishes MQTT from the command slice onward, and only after an operator account exists. The systemd unit and the Mosquitto ACL land in the install slice. Until that slice, the process is started from a venv with the config file.

Rollback of a bad dashboard build: stop the process and, if the schema migration is the problem, restore the SQLite backup taken before the upgrade. Stopping the process stops the heartbeat. Pumps go off within 3 minutes and solenoids within 15, by the firmware clocks. That is the safe direction. Do not roll back by publishing an extra all-off from a half-upgraded process.

Before any migration: `sqlite3 dashboard.sqlite ".backup '/var/backups/dashboard-YYYYMMDD.sqlite'"`.

CI, once the corresponding slice exists: `pytest` on CPython 3.12 for `server/tests`, no network and no broker; `vitest` for `web`, no WebGL. A source test fails if `web/src` imports `@react-three/drei` or references `GLTFLoader`, `DRACOLoader`, `useProgress`, or `Suspense`. Domain import firewall test from the watch slice onward.

No container is required. The Pi runs the unit under the system Python or a venv at a path the unit file names.

## Risks

| Risk | Severity | Mitigation |
| --- | --- | --- |
| Wrong-length solenoid mask restarts the 15-minute window and drops the previous intent | High | `{1..N}` confirms only at the end of a later poll cycle that republished every member and ended with no higher channel. A wall-clock gap does not confirm. A higher channel makes length `N` illegal: omit the slot, do not keep publishing the old mask. Never publish shorter than a still-legal count. `test_channels_1_to_3_stable_past_5s_channel_4_unseen_publishes_nothing` and `test_higher_channel_omits_slot_until_new_set_confirmed`. |
| A published mask is left in place by later silence, and a sibling heartbeat keeps the window from firing | High | Healthy slots keep publishing. The omitted slot is `cutoff_unprotected` in the UI. Do not withhold those siblings. Silence is not treated as a repair. |
| `reset` while desired is still on makes the firmware turn the pump on | High | `reset_sequence` publishes `off` first. Latch blocks schedule auto-on. Heartbeat never repeats `reset`. |
| Restart or reconnect republishes a schedule `on` whose window already ended | High | Before the first publish of every MQTT session, `schedule_tick` synthesizes the missed stop and persists the bits. `test_restart_after_window_does_not_republish_schedule_on`. Manual holds and `suppress_auto_on` survive. No all-off blast. |
| Restart republishes a manual hold the operator had forgotten about | Medium | Holds are intent and are not cleared by the synthesized stop. The UI shows desired versus reported. Stopping the unit is how an operator forces the firmware fail-safe. |
| Manual zone-off during a schedule still lets the pump start once a zone has reported on | Medium | Accepted, decision 4. Zone control copy says it does not stop the pump. Pump page is the interlock. |
| Pump runs at the 5-second mark, or from a retained `on` replayed at connect, while no zone has been confirmed live | Medium | It does not. The pump waits past 5 seconds for a later in-session `on`. The first retained delivery of the topic does not count. Disconnected, unavailable, stale, and still-off do not count. `test_pump_does_not_start_without_a_confirmed_zone_on` covers the retained replay and the second message, so a later PR cannot invert it. Manual zone commands still do not start the pump. Desired zone bits may still be published immediately. |
| Two stock images both actuate `watering` | High | A second controller is a firmware build with a new first path segment. Unique `mqtt.client` only stops the broker kicking one session. The deployment doc says both. |
| HTTP session cookie read on the LAN | Medium | Warning in the UI settings page and in `docs/deployment.md`. No port forward. |
| SQLite on an SD card wears or corrupts | Medium | WAL, batched deletes, backup API, 2 GB budget on a 32 GB card. Restore procedure in the deployment doc. |
| Non-retained sensor `unavailable` lost on reconnect | Low | Next periodic publish is about 60 seconds. Documented, not specially handled. |
| `UTC` left as the site timezone waters at the wrong civil time | Medium | Banner until the operator sets an IANA zone. Default is explicit, not a guessed city. |
| First heartbeat after a long outage turns a still-held pump back on | Medium | Only bits that survive the pre-publish tick are sent. An expired schedule is not one of them. A manual hold is. v1 does not require a human to re-arm a hold. |

## Test Plan

Tests are written first in the PR that introduces the behaviour. Domain tests pass a clock and in-memory objects. API tests use a publisher fake and a temporary SQLite file. UI tests do not start a browser GL context.

Codec and MQTT fixtures, taken from the firmware docs and `main.cpp`:

- `test_parse_slot_empty_debouncing_enumerating` for the three exact words.
- `test_parse_slot_online_sensor_solenoid_pump_identity_echo` for `Online Sensor addr=0x10` and the other three kinds, including `addr=0x13`.
- `test_parse_slot_online_unknown_kind` for `Online FutureWidget addr=0x11` returning online plus that word, no exception.
- `test_parse_slot_unsupported_and_fault` for `Unsupported type=0x02AA addr=0x12` and `Fault Nack`.
- `test_parse_slot_malformed` for `Online`, `ON`, empty string, and `Sometimes`. State is unknown or the function returns a non-online snapshot, and nothing raises.
- `test_parse_sensor_negative_and_bounds` for `connected 2500`, `connected -4`, `disconnected`, `unavailable`, and rejection of `connected 2147483648` and `connected 1.5`. `test_parse_sensor_on_is_the_same_sample_as_connected` accepts `on 2500` as the same sample.
- `test_parse_solenoid_and_pump_payloads` including rejection of `ON`, and acceptance of `fault` on a solenoid topic.
- `test_format_solenoid_mask` for `1 on on off off` and `ValueError` on slot 0, slot 5, and length 17.
- `test_format_pump_and_sensor_read` for `2 on`, `2 reset`, `1 2`, and rejected sensor 17.
- `test_parse_device_topic_ignores_other_prefix_and_wildcards`.
- `test_domain_package_has_no_adapter_imports`.

Yard, bindings, calibration:

- `test_layout_snaps_to_integers_and_rejects_bad_facing_colour_and_size`.
- `test_layout_revision_conflict_does_not_write` and `test_layout_revision_increments_on_success`.
- `test_tank_binding_requires_sensor_channel`, `test_zone_binding_requires_solenoid`, `test_pump_binding_requires_pump`, `test_controller_binding_is_prefix_only`, `test_decor_and_plant_reject_bindings`.
- `test_duplicate_channel_binding_rejected`, `test_duplicate_controller_prefix_rejected`, and `test_unknown_slot_binding_allowed`. These call `validate_bindings` on the whole set.
- `test_contradictory_kind_rejected`.
- `test_calibration_linear`, `test_calibration_inverted_span` with empty 4000, full 1000, capacity 1000, raw 2500 → 500, raw 4000 → 0, raw 1000 → 1000, raw outside the span clamped.
- `test_calibration_disconnected_and_unavailable_have_no_level`.
- `test_calibration_uncalibrated_shows_raw_and_empty_fill` when the raw points are equal or missing.

Desired state, repeater, schedules, fake clock:

- `test_heartbeat_publishes_all_off_masks_and_pump_off` at t0 and again at t0+60s, QoS 1, retain false.
- `test_desired_change_publishes_immediately_without_advancing_60s`.
- `test_wrong_length_mask_not_published` when a gap exists at channel 2, and when a caller asks for a mask shorter than the last confirmed count. The publisher fake records nothing, and the function raises rather than returning the short mask.
- `test_channels_1_to_3_stable_past_5s_channel_4_unseen_publishes_nothing`. Channels 1..3 stay present for longer than 5 seconds. Channel 4 has never been seen. `solenoid_masks_due` is empty for that slot.
- `test_wall_clock_gap_without_new_publishes_does_not_confirm`. `{1..N}` sits unchanged for longer than 50 seconds with no new `received_at`. `solenoid_count` stays unconfirmed. A gap inside the set confirms nothing.
- `test_count_confirms_at_end_of_later_cycle`. A later cycle gives every member a new `received_at` and then the walk restarts, with no higher channel present. That end confirms `N`. The first cycle that only assembled the set does not. Confirming when channel `N` is republished but the cycle has not ended, while a higher index could still be read, does not confirm. The restart may be a lower index, or another channel 1 when the open cycle already published channel 1.
- `test_single_output_confirms_on_second_walk`. The first `solenoid/1` does not confirm. Silence after it does not confirm. The next `solenoid/1` ends that walk and belongs to the next walk, so the first walk still does not confirm. The `solenoid/1` that ends that second walk does confirm `{1}` when no higher channel is present. A higher channel still omits the slot. No timer is used.
- `test_higher_channel_omits_slot_until_new_set_confirmed`. After `{1..3}` is confirmed, channel 4 becomes `on`, `off`, or `disconnected`. `solenoid_masks_due` is empty for that slot until `{1..4}` is confirmed by the end-of-cycle rule. A sibling slot on the same prefix is still published. The omitted slot is `cutoff_unprotected`. Length 3 is not published in that interval.
- `test_unformable_confirmed_length_omits_slot_and_sibling_still_publishes`. Confirmed length 4, channel 2 becomes `unavailable`. That slot is absent. The other online solenoid slot on the same prefix is still in the result. The omitted slot is marked `cutoff_unprotected`.
- `test_kind_conflict_forces_off_word_inside_full_mask`. One conflicting channel is `off`. The word count stays the confirmed count.
- `test_omitted_slot_does_not_emit_a_corrective_shorter_mask`. After a legal publish, a later call that cannot form the mask returns no outbound for that slot and does not return a shorter payload.
- `test_reset_publishes_off_then_reset_once_and_heartbeat_does_not_repeat_reset`.
- `test_fault_blocks_on_and_heartbeat_sends_off`.
- `test_schedule_start_orders_zones_then_pump`. At +0s the zones are desired on and the pump is off. The first confirmed `on` starts the pump, including when that report arrives before 5 seconds. Other zones may still be off.
- `test_pump_does_not_start_without_a_confirmed_zone_on`. At +5s with no live `on`, the pump is still off and the zones are still desired on. A retained `on` applied at connect, with no second message on that topic, leaves the pump off. A second `on` after that, in the same session, starts it. `disconnected`, `unavailable`, stale `on`, and `off` do not start it. This test is the one a later PR must not invert, and it must not go back to starting the pump at 5 seconds with zero confirmations. A manual zone command in the same fixture still publishes no pump topic. The zone desired bit may still be published.
- `test_schedule_stop_orders_pump_then_zones`.
- `test_schedule_with_no_bound_zone_does_not_start_pump`.
- `test_overlap_or_keeps_shared_zone_on_until_both_stop`.
- `test_manual_off_beats_schedule_until_next_edge_then_schedule_reclaims`.
- `test_manual_zone_on_does_not_publish_pump`.
- `test_return_to_schedule_clears_only_that_control`.
- `test_manual_hold_with_no_schedule_sticks`.
- `test_restart_resume_desired_does_not_emit_all_off` by constructing the repeater from a stored manual-hold on bit after the tick. The result is not an all-off burst.
- `test_restart_after_window_does_not_republish_schedule_on`. Persisted phase is `running`, `schedule_covers` is now false, and there is no manual hold. The synthesized stop persists desired off for that schedule's channels. The following heartbeat does not publish `on` for them. A manual hold on another channel, and `suppress_auto_on`, are unchanged.
- `test_deleted_zone_solenoid_is_off_in_next_mask`. After `release_orphan_channels`, the abandoned channel is off with no hold, and `solenoid_masks_due` includes it as `off` when the confirmed mask can be formed. The new binding does not receive the old hold.
- `test_delete_object_referenced_by_schedule_conflicts` against `layout_delete_conflicts`, not against `save_layout`.
- `test_dst_gap_skips_missing_start_australia_sydney` for a Sunday 02:30 start on 2026-10-04. `schedule_covers` is false across the missing local time.
- `test_dst_fold_uses_first_occurrence_only_australia_sydney` for a Sunday 02:30 start on 2026-04-05. The run starts at 15:30 UTC and does not start again at 16:30 UTC.
- `test_post_reset_suppresses_auto_on_until_user_on_or_later_start_edge`.
- `test_should_store_sample_on_change_and_at_5_minutes_not_sooner`.
- `test_stale_at_180_seconds_not_at_179` and `test_unseen_channel_is_not_stale`.
- `test_weather_advisor_false_skips_occurrence_once`. The v1 `AlwaysAllow` test lives with the stub PR and asserts true.

API and persistence:

- `test_unauthenticated_command_rejected` for zone on, pump on, pump reset, sensor read, layout put, and schedule post. Status 401. Publisher fake empty.
- `test_authenticated_command_persisted_and_handed_to_publisher` including the MQTT payload text.
- `test_setup_once_then_conflict`, `test_login_cookie_flags_http_only_samesite_lax`.
- `test_setup_from_non_loopback_requires_token`. Empty operator table. A non-loopback request with no token and one with the wrong token return 401 and leave the table empty. Loopback with no token returns 201. After the operator row is deleted, a new token is required and the old one is rejected.
- `test_websocket_rejects_foreign_origin`. `Origin: https://evil.example` on the upgrade is 403 and no snapshot is sent. A missing `Origin` is accepted. `Origin` whose host equals `Host` is accepted.
- `test_binding_revision_is_one_integer`. Two binding rows share `binding_set.revision`. A stale integer returns 409 `binding_revision_conflict` with that integer and writes nothing.
- `test_sqlite_reopen_keeps_desired_and_layout_revision`. Rebind or delete of a zone in the repository leaves the old channel off in the same transaction.
- `test_retention_deletes_rows_older_than_two_years`.
- `test_bucket_samples_keeps_edges_until_cap_then_bucket_ends_only`. Under the cap, a payload change is an extra point. Over the cap, the result is bucket ends only and its length is at most 500. A 24-hour read does not call this function.

UI, no WebGL:

- `test_blocks_from_layout_have_no_asset_urls`.
- `test_home_pose_pitch` within 0.01° of `asin(1/sqrt(3))`.
- `test_front_pose_sits_on_facing_normal` for all four facings.
- `test_lerp_pose_endpoints`.
- `test_edit_mode_hidden_when_narrow_or_anonymous`.
- `test_sources_do_not_reference_gltf_suspense_or_drei`.
- `test_zone_command_body_has_no_pump_field`.
- `test_reset_control_only_when_fault`.
- `test_controller_selection_highlights_bound_object_ids`.
- `test_chart_plots_api_fixture_points`. The fixture is a history response already bucketed. The test fails if the view passes the points through a second bucketing function.

Existing tests: none. The firmware suite (`pio test -e native`) is the oracle for the contract and is not modified or required in dashboard CI.

## Open Questions

None. Chart library, LAN HTTP cookies, end-of-cycle solenoid confirmation, the missed-stop tick before publish, the setup token, DST fold and gap, and post-reset behaviour are decided above.

## References

- `002 - Dashboard/DesignIdea.md` — yard, pages, schedules, weather and sun as future provisions.
- `002 - Dashboard/Agents.md` — TDD and module docs. Section 2 is replaced as specified.
- `MQTT-ModularControllerBoard/Firmware/src/main.cpp` — poll intervals, safety windows, `kSlotStatusTopicPrefix`, default client id `watering-controller`, TODO at lines 30–31.
- `MQTT-ModularControllerBoard/Firmware/docs/NETWORKING.md` — retained slot text, 60-second republish, bridge passes that publish nothing.
- `MQTT-ModularControllerBoard/Firmware/docs/MODULES.md` — type ids `0x0100`, `0x0200`, `0x0300`, `0x0001`, addresses `0x10`–`0x13`, status words.
- `MQTT-ModularControllerBoard/Firmware/docs/SENSORMODULE.md` — raw int32, `watering/sensor/read`, queue of four, non-retained `unavailable`.
- `MQTT-ModularControllerBoard/Firmware/docs/SOLENOIDMODULE.md` — mask length, disconnected outputs still occupy a word, 15-minute cutoff.
- `MQTT-ModularControllerBoard/Firmware/docs/PUMPMODULE.md` — `on` / `off` / `reset`, fault, reset does not refresh the 3-minute window, example sequence that turns the pump back on if desired remains on.
- `MQTT-ModularControllerBoard/Firmware/docs/ARCHITECTURE.md` — callback records a command; pollers do not block.
- `MQTT-ModularControllerBoard/Firmware/docs/CONFIGURATION.md` — `set mqtt.client` is the client id, not the topic prefix.
- `MQTT-ModularControllerBoard/Firmware/lib/Logic/SolenoidPoller.cpp` — `commandStates` restarts `_silenceAnchor`; `_serviceApply` clears the intent when `tokenCount != count`.
- `MQTT-ModularControllerBoard/Firmware/lib/Logic/PumpPoller.cpp` — `commandState` restarts the window; `commandReset` does not and leaves desired on/off unchanged.
- `MQTT-Module-Sensor/README.md` — up to three 4–20 mA inputs; daughterboard firmware not written.

## Key Decisions

Locked by the product owner. Implementations follow these; they are not reopenable without a new decision.

1. **Many controllers, one prefix each.** The firmware hardcodes the first path segment in four constants that must agree: `kSlotStatusTopicPrefix` (`"watering/slot"`), `kSolenoidCommandTopic` (`"watering/solenoid"`), `kPumpCommandTopic` (`"watering/pump"`), and `kSensorReadTopic` (`"watering/sensor/read"`). The dashboard stores a prefix per controller and subscribes only to `P/slot/#` for prefixes the operator registered. It does not subscribe to `#`, and it does not auto-register `watering` on first boot. The placeholder text in the registration form is `watering`. `set mqtt.client` (default `watering-controller`) is only the MQTT client id. A distinct client id keeps two sessions from kicking each other. It does not put those boards on different topics. Two stock images both subscribe to `watering/solenoid` and `watering/pump` and both actuate. A second controller is a firmware build whose four constants share one new first segment (`shed/slot`, `shed/solenoid`, `shed/pump`, `shed/sensor/read`). The registry records that prefix. It cannot partition a stock image. A runtime-configurable prefix remains out of scope for this repo. Rationale: the TODO in `main.cpp` is real, and pretending the dashboard can address a second stock board would publish into a topic the board does not read, or worse, command every board that still listens on `watering`.

2. **Manual hold versus schedule.** A manual on or off for a channel sticks until the next start or stop edge of a schedule that includes that channel, or until Return to schedule. The held desired state is what the heartbeat keeps publishing. A reported pump fault rejects On until Reset. Rationale: an override the schedule can never reclaim becomes a stuck valve; an override the next edge ignores makes a manual off useless for the rest of the run. The edge is the reclaim point. Fault is separate because the firmware will not `SET_PUMP` through a fault (`PUMPMODULE.md`).

3. **One map block per zone.** A zone is one solenoid output. The physical module, slot, and channel list live on the controller page. Schedules store zone ids, not slot numbers. Rationale: the yard is what the operator sees; the wiring changes when a module is moved, and the schedule should survive a rebind.

4. **A manual zone command does not start or stop the pump.** The pump is commanded from the pump page or by a schedule. A schedule turns its bound zones on first. It starts the pump only after at least one of those zones has reported `on` in a message after the session's retained replay. The first retained delivery of the topic at connect does not count. A 5-second deadline with zero confirmed `on` reports does not start the pump. The zones stay desired-on for the rest of the window, and each tick looks again. The first later in-session `on` starts the pump. Disconnected, unavailable, stale, or still-off reports do not count. Desired zone bits may still be published immediately. The stop edge turns the pump off if it was started, waits until it reports off or 5 seconds, then releases zones that nobody else still wants. Rationale: opening a zone must not silently pressure the manifold, a retained `on` from before a restart is not proof the valve is open, and the pump must not run while every scheduled zone is disconnected, silent, or off. The operator who wants the pump stopped uses the pump control. The UI says so on the zone control. Manual zone commands still do not start the pump.

5. **LAN viewing is open. Commands require login.** One operator account. While that row does not exist, `POST /api/setup` from a non-loopback address requires the one-time token printed to stdout at process start. Loopback may set the password without it. Deleting the row prints a new token and re-arms the gate. Away-from-home access is a later VPN, not an open port and not v1. The broker is not exposed to the internet. Rationale: a guest on the house Wi-Fi should see the tanks; they should not open a valve, including during the interval before the operator account exists. The trust boundary is the LAN.

6. **Python service and React UI.** FastAPI plus one asyncio MQTT client in the same process. React, TypeScript, and react-three-fiber for the view. The yard is a pure data model; Three.js only draws it. No loading bar, because there is nothing to preload. `Agents.md` is split so Python uses PEP 8 and TypeScript keeps camelCase. The firmware `Agents.md` stays C++. Rationale: the owner chose Python; the existing dashboard `Agents.md` camelCase rule would fight every Python module; the TypeScript side still wants that rule. Testability of the domain does not depend on which language the adapters use.

Further decisions made in this spec, so they are not open questions:

- **Chart library is uPlot.** A tank history of two years, bucketed, is a few hundred points. uPlot draws that on a canvas and stays small. Recharts pulls in a larger SVG stack for no household-scale benefit. Bucketing is `bucket_samples` in the Python domain, next to `should_store_sample`. The chart plots the arrays the API already returned. vitest covers that view against a fixture. It does not implement a second bucketing policy.
- **HTTP on the LAN is allowed, and the cookie warning is mandatory.** `Secure` is set only when the request is HTTPS. The deployment doc states that on HTTP the session cookie travels in cleartext, the password must not be reused anywhere else, and the port must not be forwarded. Pretending v1 is a public HTTPS deployment would be a lie.
- **Solenoid count is confirmed at the end of a later poll cycle, not by a quiet gap.** The motherboard never publishes an output count. The walk publishes one channel at a time and then waits. A cycle ends when the next publish has a lower index than the highest already in the open cycle, and also when the next publish is channel 1 and the open cycle already published channel 1. The publish that ends a cycle belongs to the next cycle. Silence does not end a cycle. `{1..N}`, including `{1}`, is confirmed only when a later cycle has produced a new `received_at` for every member and, at the end of that cycle, no higher channel is present. A wall-clock gap with no new publishes does not confirm. Five seconds of stability does not confirm. From the moment any channel above `N` is `on`, `off`, or `disconnected`, length `N` is illegal: omit that slot and set `cutoff_unprotected` until `{1..higher}` passes the same end-of-cycle rule. Do not publish length `N` in that interval. A gap inside a still-legal `1..N` also omits the slot. Never publish a mask shorter than a still-legal confirmed count. Sibling slots keep their heartbeats. An omitted slot is not covered by the 15-minute cutoff, because any accepted command for another slot restarts the controller-wide window. A kind conflict forces that one word to `off` inside a still-legal full-length mask. It does not drop the word. A published mask is not repaired by later silence.
- **Schedule duration is 1 minute to 4 hours.** A backyard zone does not need a 20-hour run, and a typo should not be able to create one. Stored as seconds. The UI edits whole minutes.
- **No `@react-three/drei`.** drei is the usual way a progress loader, environment map, and glTF helpers enter the bundle. The view uses `three` and `@react-three/fiber` only.
- **Password hash is argon2id** (`argon2-cffi`, memory 64 MiB, time cost 3, parallelism 1), run with `asyncio.to_thread` so the loop stays free. One operator. Minimum password length 10.
- **Command publishes are QoS 1 and retain false.** A retained `on` would re-fire on every controller reconnect and is not the heartbeat. The heartbeat is a fresh publish.
- **Stale is for channel topics, not slot lines.** Sensor, solenoid, and pump topics are republished about every 60 seconds while the module is online, even when the text is unchanged (`NETWORKING.md`). `ModuleSlotPublisher` publishes `P/slot/N` only when the text changes. A slot line older than 180 seconds is normal. Stale applies to sensor, solenoid, and pump channels only.
- **Reset publishes `off`, then `reset` once, and suppresses auto-on.** See the pump section. The next user On, or a later schedule start edge, may turn it on. The occurrence that was already running may not.
- **Live updates are full snapshots, not patches.** A few dozen channels are a few kilobytes. A patch protocol is a source of client bugs for no LAN benefit.
- **First paint uses `GET /api/bootstrap`.** One JSON document carries the layout, bindings, site timezone, and live snapshot. The home route must not wait for history or the schedule list before the yard commit.
- **Per-controller Mosquitto users.** A shared controller user that can write every `P/slot/#` can spoof another board's sensors. Command topics stay unwritable by every controller user either way.

## PR Plan

Ten vertical slices. The first slice is documentation only. Every slice after that is a path you can open: a page, a command, or a run instruction, with the server and UI work for that path in the same slice. Later slices widen the path. They do not build a finished layer that nothing on screen uses yet.

The behaviour rules in the rest of this spec are unchanged. A rule is implemented in the slice that first needs it. Inside each slice that has behaviour, the tests named for it are written first and fail, then the minimum implementation lands, then the module doc is updated in the same slice.

### 1. Docs skeleton

- Files: `Agents.md`, `docs/ARCHITECTURE.md`, and one-page stubs `docs/mqtt-codec.md`, `docs/yard-and-bindings.md`, `docs/desired-state-and-schedules.md`, `docs/persistence.md`, `docs/api.md`, `docs/mqtt-adapter.md`, `docs/web-ui.md`, `docs/isometric-view.md`, `docs/history.md`, `docs/deployment.md`, `.gitignore` for `config.toml` and `*.sqlite`.
- Depends on: nothing.
- You can see: the contract, and nothing running.
- Description: Replace Naming & code style with the pasted block in this spec, including PEP 8's two blank lines between top-level Python functions and one blank line between methods and between TypeScript functions. `docs/ARCHITECTURE.md` carries the process diagram and the rule that `domain/` has no adapter imports. `docs/api.md` is a verbatim copy of the normative JSON in this spec, including Monday = 0 and the error object. It does not point back at the spec. Other stubs name the module and point at the section that owns them. No Python package, no React app, no runtime behaviour.

### 2. Watch one controller

- Files: `server/pyproject.toml`, `server/src/watering_dashboard/domain/codec.py`, an in-memory live-state module, `mqtt_adapter/` subscribe path, `api/` read routes and the WebSocket, `app.py`, `web/` Vite app with one status page, `config.example.toml`, `server/tests/test_codec.py`, `server/tests/test_live.py`, `server/tests/test_api.py`, `server/tests/test_domain_imports.py`, `web` vitest for the snapshot reducer, `docs/mqtt-codec.md`, `docs/mqtt-adapter.md`, `docs/web-ui.md`, and a short "run the watcher" section in `docs/deployment.md`.
- Depends on: slice 1.
- You can see: a phone or browser page that lists slots, sensors, solenoids, and pumps for the prefixes in the config file, updating as MQTT arrives. Nothing on the page can turn hardware on.
- Description: Tests first. Codec fixtures are the payload strings copied from `NETWORKING.md`, `SENSORMODULE.md`, `SOLENOIDMODULE.md`, and `PUMPMODULE.md`. `parse_slot_line`, `parse_sensor_payload`, `parse_solenoid_payload`, `parse_pump_payload`, and `parse_device_topic` accept unknown slot kinds and do not raise on malformed text. An injected message updates the snapshot the WebSocket sends. The page renders that snapshot, including the stale badge at 180 seconds on channel topics only. Prefixes come from `config.toml`. There is no SQLite, no login, no command route, and no publish. The adapter subscribes to `P/slot/#` for configured prefixes and never to `#`. A foreign WebSocket `Origin` is rejected. `docs/deployment.md` says how to run uvicorn from a venv against the house broker. The import test forbids FastAPI, sqlite3, and aiomqtt under `domain/`.

### 3. Turn a pump and a zone on and off

- Files: `domain/desired.py`, `domain/repeater.py`, `persistence/` schema version 1, auth and setup routes, command routes, pump and zone controls on the status page, `server/tests/test_repeater.py`, `server/tests/test_api.py` extended, `server/tests/test_repositories.py`, `docs/desired-state-and-schedules.md`, `docs/persistence.md`, `docs/api.md`.
- Depends on: slice 2.
- You can see: a one-time setup, a login, and On, Off, and Reset on the same status page. Desired and reported state are both visible. A slot whose solenoid count is not confirmed shows that it cannot be commanded yet.
- Description: Tests first. This is the first slice that publishes, so the command safety rules land here, not later. Schema version 1 holds the operator, sessions, registered controllers, the hardware cache, and desired pump and solenoid bits. On an empty controller table, startup copies the prefixes from config. After that, new prefixes are added from the logged-in page. Heartbeat every 60 seconds and immediately on change, including all-off. End-of-cycle count confirmation: a quiet gap does not confirm; `test_single_output_confirms_on_second_walk` confirms `{1}` only when the second walk ends; channels 1..3 stable past 5 seconds with channel 4 unseen publish nothing; a higher channel omits that slot until `{1..N}` is confirmed, and a sibling slot still publishes; never a mask shorter than a still-legal confirmed count; a kind conflict forces that word to `off`. Reset publishes `off`, then one `reset`, and does not turn the pump back on. Fault rejects On. Restart loads desired bits and publishes them. It does not send an all-off blast. There are no schedules yet, so there is no missed-stop tick and no Return to schedule. Setup from loopback works once. A non-loopback setup with no or wrong token is 401 and creates no row. Command routes without a session are 401 and do not publish. A command whose mask is not legal returns 202 `{"pending_hardware": true}`. Publishes are QoS 1 and retain false. Shutdown publishes nothing.

### 4. See the yard

- Files: `domain/yard.py`, `domain/bindings.py`, `domain/calibration.py`, layout and binding tables (schema version 2), `GET /api/bootstrap`, `web/src/yard/`, binding controls on the status page, vitest for poses and blocks, the forbidden-import source test, `server/tests/test_yard.py`, `server/tests/test_bindings.py`, `server/tests/test_calibration.py`, `docs/yard-and-bindings.md`, `docs/isometric-view.md`.
- Depends on: slice 3.
- You can see: the home page is an isometric yard of a few boxes. A tank shows its fill, a pump pulses while reported on, an open zone shifts colour, and selecting a controller highlights what it is linked to. Linking is a dropdown of discovered channels, not a drag editor.
- Description: Tests first for integer fields already stored, facing, colour tokens, the 200-object cap, `validate_bindings` on a whole set (duplicate channel and duplicate controller prefix), and calibration including the inverted span, clamp, disconnected, unavailable, and uncalibrated cases. Bootstrap returns the layout, the bindings, and the live snapshot in one document. The canvas is orthographic, classic isometric, shared boxes, Lambert materials, two lights, shadows off. Ground and blocks commit together from that document. No drei, no glTF, no Draco, no `useProgress`, no `Suspense`, no loading component. No drag editor and no camera flight in this slice. A tank binds only to a sensor, a zone only to a solenoid, a pump block only to a pump, a controller block only to a prefix. Unbound hardware stays on the status page.

### 5. Build the yard

- Files: `web/src/editor/`, layout save and binding save routes if slice 4 only seeded them, vitest for `editModeAvailable`, snap, and the channel filter, `server/tests` for revision conflict and orphan release.
- Depends on: slice 4.
- You can see: an edit button, a palette, drag, resize, and 90° rotate. Deleting or rebinding a zone or pump turns the channel it left off.
- Description: Tests first. Edit mode is false at or below 768 px and false when logged out. Drag snap rounds to integers. A tank's channel picker lists only sensor channels. `PUT /api/layout` and `PUT /api/bindings` use the optimistic revisions. A 409 reloads the server document. `save_layout` does not know about schedules yet. Deleting or rebinding an object sets the abandoned channel's desired bit off, with no hold, in the same transaction, and the repeater publishes that off when the mask length is legal. The editor is not mounted on a narrow viewport.

### 6. Walk up to one object

- Files: tank, zone, pump, and controller pages, camera lerp in `web/src/yard/`, vitest for the front pose of four facings and the lerp endpoints.
- Depends on: slice 5.
- You can see: choosing Tanks, Zones, Pumps, or Controllers moves the camera to that object's front face over about 600 ms. Arrows step to the next object of that type. Name, capacity, and calibration sit on the object's page. The status list from slice 2 remains reachable.
- Description: Tests first for `blocksFromLayout`, home pitch, the four front poses, and lerp endpoints. The move is a smoothstep in `useFrame`. No animation library. Command buttons on these pages call the same REST routes as slice 3 and stay hidden when logged out. A manual zone command still does not start or stop the pump. The page says so.

### 7. Water on a schedule

- Files: `domain/schedule.py`, schedule and site tables (schema version 3), schedule routes, `web/src/schedules/`, `server/tests/test_schedule.py`, vitest for the form payload, `docs/desired-state-and-schedules.md` extended.
- Depends on: slice 6 for picking zone and pump blocks. The engine itself needs slice 3's desired state and slice 4's bindings.
- You can see: a schedules page. An enabled schedule opens its zones, starts the pump only after a zone reports on, and later turns the pump off and then the zones off. A manual on or off holds until that schedule next starts or stops, or until Return to schedule.
- Description: Tests first, driven by a timestamp argument. `site.timezone` defaults to `UTC` and the UI banners until an IANA zone is set. Latitude and longitude are stored null. Start edge, stop edge, overlap, manual hold versus the next edge, return to schedule, empty zone list, and a manual zone command that does not change the pump. The pump does not start from the first retained delivery of a zone topic, and it does not start at 5 seconds when nothing has reported on. A later in-session `on` does start it. Before the first publish of every MQTT session, `schedule_tick` runs against the persisted phase. `test_restart_after_window_does_not_republish_schedule_on` asserts an elapsed window is not published as `on`, a manual hold still is, and the publish is not an all-off blast. Australia/Sydney DST gap and fold. Deleting a yard object a schedule still references is a 409 naming the schedule ids. The form emits `days` with Monday = 0, not `Date.getDay()`. Duration is 1 to 240 minutes. `schedule_tick` takes a `WeatherAdvisor` protocol and tests pass a fake. `AlwaysAllow` is not required in this slice.

### 8. Look back at what happened

- Files: `domain/history.py`, `series` and `sample` tables (schema version 4), `GET /api/history`, `web/src/reports/`, uPlot, `server/tests/test_history_policy.py`, vitest that the chart uses the API fixture, `docs/history.md`.
- Depends on: slice 2's live channels for what gets recorded, and slice 3's process, which is where the recorder runs. The page needs the shell from slice 6.
- You can see: tank level, and how long pumps and zones were on, over 24 hours, 7 days, 30 days, and 1 year.
- Description: Tests first. `should_store_sample` stores a change and at most one unchanged sample per 5 minutes. Retention deletes rows older than two years in batches. `bucket_samples` caps a range longer than 24 hours at 500 points and does not grow a second policy in TypeScript. The chart adapter plots the `points` array from the fixture. Samples start when this slice is running. Earlier slices do not backfill history.

### 9. Site, weather hook, and sun hook

- Files: `domain/advisors.py`, settings section, `server/tests/test_advisors.py`, a vitest for the fixed daytime light when elevation is null, docs updated.
- Depends on: slice 7 for `site`, slice 4 for the renderer.
- You can see: timezone, latitude, and longitude on a settings page. The yard looks the same as it did in daylight. No weather is fetched.
- Description: Tests first. `AlwaysAllow.allow` is true. `NoSun.elevation` is None. Latitude and longitude must both be set or both be null, and must be inside range. The light helper returns the same ambient and directional description when elevation is None. Wire the stubs into `app.py` and the renderer. No weather client, no API key, no sun equation.

### 10. Leave it running on the Pi

- Files: `docs/deployment.md` completed, `deploy/watering-dashboard.service`, `deploy/mosquitto.acl.example`, a pytest that the example TOML parses into the config model.
- Depends on: slice 3 for the command line and the publisher, slice 7 so the unit is worth installing as the household service. Slice 2's hand-run notes stay accurate for a watcher.
- You can see: a systemd unit, an ACL example, and a backup command. The page does not change.
- Description: Unit file with `Restart=on-failure`, `TimeoutStopSec=20`, venv path, and `WATERING_CONFIG`. Mosquitto notes: persistence, anonymous off, one MQTT user per controller, dashboard user publishes only the three command topics. A second controller is a firmware build whose four topic constants share one new first segment. `set mqtt.client` does not do that. Two boards left on `watering` both actuate. SQLite path, the `.backup` command, and where the setup token is printed. Stopping the unit lets the firmware turn pumps off in 3 minutes and solenoids off in 15. Ports 80, 443, and 1883 are not port-forwarded. The HTTP cookie warning is in this doc. No Dockerfile and no container requirement.
