# Deployment

The watcher runs by hand from a virtual environment. It only subscribes to MQTT. The systemd unit, the broker access list, the database backup, and the setup token arrive with the install slice.

## Requirements

CPython 3.12 or newer, and Node.js 22 or newer for the page. The broker is the Mosquitto already used by the controllers. The dashboard user needs permission to subscribe to `<prefix>/slot/#` and `<prefix>/controller`, and to publish `<prefix>/solenoids`, `<prefix>/solenoids/connected`, and `<prefix>/pump`.

## Config

Copy `config.example.toml` to `config.toml` beside the directory you start from, or set `WATERING_CONFIG` to the file. `config.toml` is gitignored. Put the dashboard MQTT user in it, and list each controller prefix:

```toml
prefixes = ["watering"]
```

The current firmware publishes under `watering`. A second board needs its own prefix in the firmware before adding it here. Two boards left on `watering` both publish on the same topics.

## Run

From `server/`, with the config at the repository root:

```text
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
$env:WATERING_CONFIG = "..\config.toml"
.venv\Scripts\python -m uvicorn watering_dashboard.app:app_from_env --factory --host 0.0.0.0 --port 8080
```

On the Pi, create the venv with `python3 -m venv .venv`, install the same way, and `export WATERING_CONFIG=../config.toml` before uvicorn. The process listens on port 8080. Do not forward that port, or 1883, from the router.

From `web/`, for a development page with live reload:

```text
npm install
npm run dev
```

Open the Vite URL on a phone or a desktop on the same LAN. The page proxies `/api` and `/db` to port 8080. A production build is served by the process in a later slice; this slice uses the Vite server.

`[storage] sqlite_path` is the database file. The process creates the parent directory. On this PC use a path the account can write, such as `dashboard.sqlite` next to the config, instead of the example `/var/lib/...` path. The file is gitignored.

On startup the process prints one line, `setup token: <token>`, when no operator account exists. Create the account from the page. A request that reaches uvicorn from this same machine, including the Vite proxy, may omit the token. Any other address must send it. The password is at least 10 characters. The line is printed again only after the operator row is deleted.

The process publishes pump and solenoid commands after login, and it asks each online solenoid slot for its output list on `<prefix>/solenoids/connected` until `<prefix>/slot/N/solenoids` answers. It does not publish an all-off when it stops. `websockets` is required so `/api/ws` upgrades; without it uvicorn answers HTTP 404 and the Vite terminal prints `ws proxy socket error`.

`GET /api/health` returns `{"ok": true, "mqtt_connected": true}` once the broker session is up.

`GET /db` shows the SQLite tables as plain HTML. Open it on the Vite origin or on port 8080. It needs the same session as a command, and it does not write.

The install slice, including the service unit and the access list, is specified in `docs/DESIGN.md` under "Rollout Plan" and "Security & Privacy Considerations".
