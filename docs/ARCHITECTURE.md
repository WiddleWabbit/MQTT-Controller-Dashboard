# Architecture

The dashboard is one Python process on a Raspberry Pi. A phone or a desktop browser talks only to that process. The process talks MQTT to Mosquitto on the same Pi, and the ESP32-S3 controllers talk MQTT to that broker. The browser is never an MQTT client.

Uvicorn serves FastAPI. In production FastAPI also serves the built React files, so the browser has one origin and the session cookie is first-party. Asyncio tasks in the same process own the MQTT connection, the schedule tick, the command heartbeat, and deletion of history older than the years chosen on Settings. MQTT messages use the week setting on the same page. There is no second process and no worker queue.

The household has a handful of controllers, tanks, zones, and pumps. The Pi binds `0.0.0.0:8080` so a phone on the house Wi-Fi can open it. That bind is not a reason to forward the port.

## Process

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

## Domain and adapters

`server/src/watering_dashboard/domain/` is pure. It does not import FastAPI, `sqlite3`, or `aiomqtt`, and it does not call `datetime.now`. Callers pass the time in. A test walks the domain sources and fails if those imports appear. Adapters sit outside the domain: SQLite in `persistence/`, MQTT in `mqtt_adapter/`, HTTP in `api/`. The React app is a view over the HTTP API.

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

Three models stay separate. The yard layout is the scene the operator builds. Discovered hardware is what the controllers publish. Bindings attach a yard object to one discovered channel or one registered controller.

## Layout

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
server/src/watering_dashboard/domain/report.py
server/src/watering_dashboard/persistence/
server/src/watering_dashboard/mqtt_adapter/
server/src/watering_dashboard/api.py
server/src/watering_dashboard/app.py
server/tests/
web/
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
docs/reports.md
docs/site.md
docs/deployment.md
deploy/install
deploy/update
deploy/reset
deploy/check.sh
deploy/watering-dashboard.service
deploy/mosquitto.acl.example
config.example.toml
```

Those Python and React paths are the target layout. The yard slice adds `domain/yard.py`, `domain/bindings.py`, `domain/calibration.py`, the version 2 tables, and `web/src/yard/`. The editor slice adds `web/src/editor/` and `PUT /api/layout`. The walk-up slice adds the tank, zone, pump, and controller pages in `web/src/yard/`. A tank, zone, pump, or controller page keeps the home isometric. The Close-up button moves only the camera between that block and the yard overview, and each page remembers its own choice. The fade, the open tank, and the focus lines stay either way. Water is drawn only on a tank page, and only in that tank. The schedule slice adds `domain/schedule.py`, `schedule_service.py`, `schedule_routes.py`, the version 3 tables, and `web/src/schedules/`. The history slice adds `domain/history.py`, `history_routes.py`, and the chart in `web/src/reports/`. Schema version 12 stores every accepted sensor, solenoid, and pump report, and each finished or skipped schedule run. The reports page adds `domain/report.py`, `report_routes.py`, and `GET /api/reports`. It reads those stored runs and the tank and pump readings. The object chart still shortens a window longer than 24 hours. Schema version 6 adds a controller display name. Schema version 12 stores every inbound status line and every outbound command handed to a live MQTT session in `mqtt_message`, with the yard object linked to that channel at that moment. Direction on the page stays `in` or `out`. A bay log is `GET /api/controllers/{prefix}/slots/{slot}/log`. A controller page history is `GET /api/controllers/{prefix}/log`. An object page log is `GET /api/objects/{object_id}/log`. An open pane repeats its read every 30 seconds. Samples start when that code is running. Earlier reports are not backfilled. The site slice adds `domain/advisors.py` and the settings page. Schema version 9 stores the command repeat and the override limit on the site row. Schema version 10 stores whether the forecast is shown, whether it is fetched, and the interval, plus one forecast row. `AlwaysAllow` lets every occurrence start. `NoSun` remains the schedule stub. `domain/sun.py` fills the live snapshot from the stored coordinates, and the yard light follows that sun. North is a field on the yard document. The current forecast hour is on the snapshot, and the yard follows that grade. The reports page reads that same forecast through `GET /api/weather`: today's hours and the later days. The yard display switch does not hide it.

## Runtime

Startup opens SQLite, loads persisted state, connects to Mosquitto, and subscribes to `P/slot/#` and `P/controller` for each registered prefix. It does not subscribe to `#`. Before the first publish of each MQTT session it runs the schedule tick, so a window that ended while the process was down is turned off before anything is published. Shutdown flushes nothing extra, disconnects, and does not publish an all-off burst. The firmware then turns pumps off within 3 minutes and solenoids off within 15.

The HTTP server may be up before MQTT connects. It does not publish, and it does not write an `out` log row. Desired bits still save. The first publish of a session is still the tick, then one heartbeat of pumps, solenoids, and sensors together. Solenoid masks and resets go to `P/solenoid`. The list request goes to `P/solenoid/connected`. A sensor line `on <n>` is stored as `connected <n>`. Later repeats use the site intervals. The sensor pass stays on 60 seconds. It publishes `on` only while the report is `off`, and publishes a held-off `off` only while the report is missing, `connected`, or `disconnected`. A periodic pass can skip an off when the site says to send that off once. An override that has already reached its limit is cleared on the startup tick, before that first publish.

## Where the detail lives

| Module | Doc |
| --- | --- |
| MQTT payload codec | `docs/mqtt-codec.md` |
| Yard, bindings, calibration | `docs/yard-and-bindings.md` |
| Buildings | `docs/building.md` |
| Desired state, heartbeat, schedules | `docs/desired-state-and-schedules.md` |
| SQLite | `docs/persistence.md` |
| HTTP and WebSocket contract | `docs/api.md` |
| MQTT connection | `docs/mqtt-adapter.md` |
| React pages | `docs/web-ui.md` |
| Isometric yard | `docs/isometric-view.md` |
| Samples and charts | `docs/history.md` |
| Water and schedule reports | `docs/reports.md` |
| Site, forecast, and sun | `docs/site.md` |
| Running on the Pi | `docs/deployment.md` |

Behaviour, safety rules, and the slice order are specified in `docs/DESIGN.md`.
