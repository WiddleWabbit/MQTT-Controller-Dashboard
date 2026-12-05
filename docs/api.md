# HTTP API

Commands are REST. The WebSocket is server-to-client only. Client frames other than ping are ignored. The socket does not accept commands.

The served routes are setup, login, logout, session, health, live, bootstrap, layout read and replace, bindings read and replace, controllers (list, add, and delete), controller MQTT log, object MQTT log, zone commands, pump commands, sensor commands, tank zero, schedules, site, history, reports, and the weather report. A zone or sensor command id is `prefix:slot:channel` and a pump id is `prefix:slot`, for example `watering:1:2` and `watering:1`. `state` `schedule` clears the manual hold on that one zone or pump and reapplies the current schedule result. A zone call still publishes no pump topic. `PUT /api/layout` stores the yard. A stale revision is 409 `revision_conflict` with the current document. Removing an object that a schedule still names is 409 `schedule_ref` with `schedule_ids`, and nothing is written. Deleting a bound zone or pump turns that channel off in the same transaction. Changing that block to a type that cannot keep the binding does the same. The binding dropdown uses `PUT /api/bindings`. `GET /api/schedules` returns `{"schedules":[...]}` with `phase` and `next_edge`. `PUT /api/site` stores the IANA timezone. Latitude and longitude are both null or both set.

Field names below are what the UI sends. The schedule table stores `days_mask`. The wire format is `days`, an array of integers, Monday = 0 through Sunday = 6. `Date.getDay()` is Sunday = 0 and must not be sent raw. The UI converts.

Unauthenticated reads: `GET /api/bootstrap`, `GET /api/layout`, `GET /api/bindings`, `GET /api/live`, `GET /api/history`, `GET /api/reports`, `GET /api/weather`, `GET /api/schedules`, `GET /api/site`, `GET /api/controllers`, `GET /api/controllers/{prefix}/log`, `GET /api/controllers/{prefix}/slots/{slot}/log`, `GET /api/objects/{object_id}/log`, `GET /api/session`, `GET /api/health`, and `GET /api/ws` (upgrade).

Authenticated writes: everything that mutates, including pump reset and immediate sensor read.

| Method and path | Auth | Behaviour |
| --- | --- | --- |
| `POST /api/setup` `{password, setup_token?}` | no | 201 and a session cookie when the gate below passes and no operator exists. 409 if one does. 401 if a non-loopback caller omits the token or sends the wrong one. No row and no cookie on 401. |
| `POST /api/login` `{password}` | no | 204 and cookie, or 401. 409 `setup_required` if no operator yet. |
| `POST /api/logout` | yes | 204, deletes the session row. |
| `GET /api/session` | no | `{authenticated, setup_required}`. `setup_required` is true while the operator table is empty. |
| `GET /api/health` | no | `{ok, mqtt_connected}`. No tank readings. |
| `GET /api/bootstrap` | no | Layout, bindings, site, live snapshot. First paint. |
| `GET /api/layout` | no | `{revision, north, objects}`. `north` is degrees clockwise from -Z: 0, 45, 90, 135, 180, 225, 270, or 315. A missing `north` on a write is stored as 0. |
| `PUT /api/layout` | yes | Body includes `revision`. Optional `north` as above. Any other heading is 400 `bad_body`. 409 with the current document on conflict. 409 `schedule_ref` if a delete is still referenced. |
| `GET /api/bindings` | no | Binding rows plus the single `binding_set.revision`. |
| `PUT /api/bindings` | yes | Body includes that integer. 409 `binding_revision_conflict` returns the current integer and the current rows. |
| `GET /api/controllers` | no | Registered prefixes, display names, and discovered slots and channels. |
| `POST /api/controllers` `{prefix, name?}` | yes | Insert and subscribe. `name` is the display name. Omitted, it is the prefix. 409 if the prefix exists. 400 `bad_prefix` if the pattern fails. 400 `bad_name` if the name is blank, longer than 64 characters, or contains a newline. |
| `PATCH /api/controllers/{prefix}` `{name}` | yes | Rename. The prefix stays. 404 if the prefix is unknown. 400 `bad_name` for a blank or illegal name. |
| `DELETE /api/controllers/{prefix}` | yes | 409 if a binding remains. Otherwise unsubscribe and delete. History rows stay. Log rows go. |
| `GET /api/controllers/{prefix}/log` | no | Newest 200 MQTT lines for that prefix: `received_at`, `direction` (`in` or `out`), `topic`, `payload`, `object_id`, `slot`. With no `slot`, bay lines and `{prefix}/controller` lines are together, newest first. A controller line has `slot` null. Optional `slot` 1..4 returns that bay's newest 200 and leaves the controller line out. 400 `bad_slot` when `slot` is present and not 1..4. 404 if the prefix is unknown. The controller page repeats this read every 30 seconds. |
| `GET /api/controllers/{prefix}/slots/{slot}/log` | no | Newest 200 MQTT lines for that bay: `received_at`, `direction` (`in` or `out`), `topic`, `payload`, `object_id`, `slot`. 400 `bad_slot` outside 1..4. 404 if the prefix is unknown. The open pane repeats this read every 30 seconds. |
| `GET /api/objects/{object_id}/log` | no | Newest 200 MQTT lines that named that yard object, across slots. Same document as the slot log, including `slot`. 404 if the object is not in the current layout. The open pane repeats this read every 30 seconds. |
| `GET /api/schedules` | no | The live list, plus a superseded schedule whose phase is not idle. Each row includes the enabled flag, `colour`, `rain_window` (`off`, `day`, `three_days`, or `week`), `anchor` (`clock`, `sunrise`, or `sunset`), `sun_offset_minutes`, `day_starts` (seven local minutes for this site week, Monday first, or null), and the next edge in site local time. |
| `POST /api/schedules`, `PUT /api/schedules/{id}`, `DELETE /api/schedules/{id}` | yes | Zone ids must be zones. Pump id must be a pump. Duration 60..14400. At least one weekday and at least one zone. `colour` is `royal`, `green`, `amber`, `violet`, or `teal`. A PUT that changes duration, the set of zones, or the pump stores a new id and supersedes the old one. The response stays 204. Name, colour, weekdays, start time, `anchor`, `sun_offset_minutes`, enabled, and `rain_window` keep the id. An omitted `rain_window` is `off`. An omitted `anchor` is `clock` and an omitted offset is `0`. `sun_offset_minutes` outside −360..360, or an unknown anchor, is 400 `bad_body`. Any other value is 400 `bad_body`. An edit during an open window finishes that occurrence on the old id. DELETE supersedes the row once the phase is idle. An active schedule is disabled and ticked first. |
| `GET /api/site`, `PUT /api/site` | write is auth | Timezone, latitude, longitude, `pump_repeat_seconds` (15, 30, 60, 120), `pump_repeat_off`, `solenoid_repeat_seconds` (30, 60, 120, 300, 600), `solenoid_repeat_off`, `override_seconds` (900, 1800, 3600, 7200, 14400, 28800, 86400, or null), `weather_shown`, `weather_fetch`, `weather_interval_hours` (6, 12, or 24), `weather_rain_mm` (0 through 50, default 0.5), `history_years` (1 through 20, default 5), and `mqtt_retention_weeks` (1 through 52, default 2). The read also has `weather_fetched_at`, `weather_failed_at`, and `weather_failure`. The two times are ISO instants or null. `weather_failure` is a short sentence or null. A write does not set them. Both coordinates null, or both inside range. A field the body omits stays stored. Otherwise 400 `bad_body` and the stored row stays. |
| `POST /api/zones/{id}/command` `{state: on\|off\|reset\|schedule}` | yes | Persists an on or off, or clears a manual hold. Does not publish a pump topic because of this call. 202 if the solenoid mask cannot be published yet. 204 if the mask was handed to the publisher. `on` while the output reports `fault` is 409 `solenoid_fault` and leaves the wanted bit. `off` during a fault still stores off and publishes the slot mask. `reset` while not fault is 409 `not_fault`. Success publishes `N M reset` alone and does not change the wanted bit. |
| `POST /api/pumps/{id}/command` `{state: on\|off\|reset\|schedule}` | yes | `on` while fault is 409 `pump_fault` and publishes nothing new except the continuing `off` heartbeat. `reset` while not fault is 409. Success publishes `off` then `reset`. |
| `POST /api/sensors/{id}/command` `{state: on\|off\|reset}` | yes | `on` while fault is 409 `sensor_fault` and changes nothing. `off` stores the held-off row and publishes `off`, including during a fault. `reset` while not fault is 409 `not_fault`. Success publishes `reset` alone and leaves the row. 202 when the module is not online, after an on or off has been stored. 204 when the publish was handed over. A channel above a known count is 400 `bad_channel`. |
| `POST /api/sensors/{id}/read` | yes | One `P/sensor/read` with payload `N M`. 204 even while the slot is still coming online. The body is ignored. The held-off row is unchanged. The firmware queue of four is not tracked. |
| `POST /api/tanks/{object_id}/zero` | yes | Sets `zero_litres` to the current unclamped calibrated litres and returns 204. 409 `no_level` without a connected calibrated reading. 404 when that tank is missing. The body is ignored. The page sends `{state:"zero"}`. |
| `GET /api/history` | no | `object_id`, `from`, `to`. 400 `bad_query` when either instant is missing or naive, or when `to` is not after `from`. 404 `not_found` for an unknown object. Ranges of 24 hours or less return stored points. Longer ranges are at most 500 points. Tank litres use the current calibration minus `zero_litres`. Detail is in `docs/history.md`. |
| `GET /api/reports` | no | `from`, `to`. 400 `bad_query` when either instant is missing or naive, or when `to` is not after `from`. One local day per tank, the schedules named by this window, stored runs newest first (`outcome` is `ran` or `skipped`), and manual pump use. Litres are rounded to one decimal. An unknown tank level stays null. `off` and `fault` have no litres. The read uses the stored runs and does not use the history shortener. Detail is in `docs/reports.md`. |
| `GET /api/weather` | no | No query. Today's hours and the days after today from the stored forecast. Temperatures and millimetres are rounded to one decimal. `reason` is `no_place` when a coordinate is missing, `no_forecast` when nothing stored matches the site, or null. A missing reading stays null. Hiding the yard hour does not hide this read. Detail is in `docs/reports.md`. |
| `GET /api/live` | no | Snapshot: reported, desired, stale, fill, `mqtt_connected`, active schedule ids, `cutoff_unprotected` slots, `controllers`, `sun`, `weather`, and `weather_fetched_at`. A controller row is `prefix`, display `name`, and `board` plus `firmware` when `{prefix}/controller` has been accepted. A slot row adds `board` and `firmware`, or null when that line had no revision suffix. There is no `revisions` key. `sun` is `{elevation, azimuth}` in degrees, or null when a coordinate is missing. `weather` is `{grade, temperature_c, precipitation_mm, weather_code}` for the current hour, or null when that hour is hidden. Rain and storm become cloud when that hour's rainfall is missing or below `weather_rain_mm`. `weather_fetched_at` is the ISO instant of the last accepted forecast, or null. `weather_failed_at` is the ISO instant of the last failed attempt, or null, and `weather_failure` is its short reason. Each reported channel has `fault_reason`: the firmware word (`slow-start`, `overcurrent`, `undercurrent`, `stuck-on`, `dropout`, `short`, `no-power`, `power-lost`, or a decimal), or null. A pump channel adds `stats` when a now, cycle, or totals sample is stored. A solenoid channel adds `stats` when a cycle or totals sample is stored. There is no `now` on a solenoid sample. `stats` is omitted when none has been seen, and a missing part is omitted. `stats.stale` follows the newest present part and the same 180 second window. Pump fields are millivolts, milliamps, milliseconds, and seconds. Solenoid fields are milliamps and seconds. These samples do not change desired state and are not history points. |
| `GET /api/ws` | no | Upgrade. If `Origin` is present, its host must equal the request `Host`. Otherwise 403 and the socket is not taken. A missing `Origin` is allowed. First message is a snapshot. Later messages are snapshots on change and on the 30-second stale sweep. |

Session cookie: name `wd_session`, httpOnly, SameSite=Lax, Path=/, no Domain attribute (host-only), Max-Age 30 days. `Secure` when the request is HTTPS or `cookie_secure` is true. The token is 32 random bytes, stored as a SHA-256 hash. Login failures are generic. After 5 failures in the process, each further attempt waits 2 seconds. There is no permanent lockout.

Setup gate, while the operator table is empty. Process start mints a one-time token of 128 bits, url-safe, and prints one line to stdout, which journald captures: `setup token: <token>`. It is not printed again on later requests. `POST /api/setup` from loopback (`127.0.0.1` or `::1`) may omit `setup_token`. Any other source address must send that exact token. A missing or wrong token is 401, and the handler does not insert a row and does not set a cookie. Success deletes the token so it cannot be reused. Deleting the operator row, which is the forgotten-password recovery in the deployment doc, mints a new token, prints it the same way, and re-arms the gate. The next non-loopback setup needs the new token. There is one household and no mail server.

Status codes: 200 reads, 201 setup, 204 success with no body, 202 accepted but not published, 400 bad body, 401 missing session on a write or on `/db`, or a bad setup token from a non-loopback address, 403 WebSocket `Origin` host mismatch, 404 unknown object, 409 conflict (revision, fault, setup already done, binding, schedule reference).

Dev serves the UI from Vite and proxies `/api`, `/db`, and the WebSocket to uvicorn, so the browser stays on one origin. Production mounts `web/dist` after the API routes, with an SPA fallback to `index.html` for paths that are not `/api` or `/db`. A path with a file suffix that is not in the build is 404. When `web/dist/index.html` is missing, `/` returns 503 and names `deploy/update`. No CORS middleware. No `Access-Control-Allow-Origin: *`.

CSRF: the cookie is host-only and SameSite=Lax, and mutations are JSON POSTs. A page on another host does not get the cookie. v1 does not add a CSRF token.

## Normative JSON

Bootstrap, `GET /api/bootstrap`:

```json
{
  "layout": {"revision": 3, "north": 0, "objects": []},
  "bindings": {"revision": 1, "items": []},
  "site": {"timezone": "UTC", "latitude": null, "longitude": null},
  "live": {
    "mqtt_connected": false,
    "prefixes": ["watering"],
    "slots": [],
    "reported": [],
    "desired": [],
    "active_schedule_ids": [],
    "cutoff_unprotected": []
  }
}
```

Live snapshot and the WebSocket frame use the same `live` object, with `"type": "snapshot"` on the socket only. `levels` is one row per tank (`object_id`, `litres`, `fill_fraction`, `raw`), computed from the current calibration after subtracting `zero_litres`. A tank with no level has `litres` null and `fill_fraction` 0. A desired row with `kind` `sensor`, `on` false, and `manual_hold` true is one input held off. A missing sensor row means that input should be on.

```json
{
  "type": "snapshot",
  "mqtt_connected": true,
  "prefixes": ["watering"],
  "slots": [
    {"prefix": "watering", "slot": 1, "state": "online", "kind": "Solenoid", "address": "0x10", "type_id": null, "reason": null, "received_at": 1780000000000, "address_warning": false, "board": 1, "firmware": 3}
  ],
  "reported": [
    {"prefix": "watering", "slot": 1, "kind": "solenoid", "channel": 1, "payload": "off", "received_at": 1780000000000, "stale": false, "fault_reason": null}
  ],
  "desired": [
    {"prefix": "watering", "slot": 1, "kind": "solenoid", "channel": 1, "on": false, "manual_hold": false}
  ],
  "active_schedule_ids": [],
  "cutoff_unprotected": [{"prefix": "watering", "slot": 2}],
  "sun": null,
  "weather": null,
  "weather_fetched_at": null,
  "weather_failed_at": null,
  "weather_failure": null
}
```

Layout write, `PUT /api/layout`:

```json
{"revision": 3, "north": 0, "objects": [{"id": "z1", "type": "zone", "name": "Front", "position": {"x": 1, "y": 0, "z": 2}, "size": {"x": 2, "y": 1, "z": 1}, "facing": 0, "colour": "green"}]}
```

Binding write, `PUT /api/bindings`. `revision` is `binding_set.revision`, one integer for the whole set:

```json
{"revision": 1, "items": [{"object_id": "z1", "prefix": "watering", "slot": 1, "channel": 1, "kind": "solenoid"}]}
```

Schedule write, `POST /api/schedules`. `days` `[0, 2]` is Monday and Wednesday:

```json
{"name": "Morning", "enabled": true, "days": [0, 2], "start_minute": 360, "duration_seconds": 900, "zone_ids": ["z1"], "pump_id": "p1", "colour": "royal", "rain_window": "off", "anchor": "sunrise", "sun_offset_minutes": -30}
```

Zone command and pump command:

```json
{"state": "on"}
```

```json
{"state": "reset"}
```

`state` for a zone is `on`, `off`, or `schedule`. For a pump it is `on`, `off`, `reset`, or `schedule`. For a sensor it is `on`, `off`, or `reset`. Read and zero ignore the body.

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

```json
{"error": "sensor_fault"}
```

```json
{"error": "no_level"}
```

A command that is stored but not published is 202, not an error:

```json
{"pending_hardware": true}
```

`pending_hardware` is not set on a 204. A 204 has no body.
