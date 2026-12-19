# Deployment

The dashboard is one service on the Raspberry Pi that also runs Mosquitto. The page is built on the Pi. The database is one file:

`/var/lib/watering-dashboard/dashboard.sqlite`

Startup prints `database /var/lib/watering-dashboard/dashboard.sqlite schema <version>` and migrates that file. A file newer than this code refuses to start.

## First time

On the Pi, as your own user, clone into a path without spaces:

```text
git clone https://github.com/WiddleWabbit/MQTT-Controller-Dashboard.git
cd MQTT-Controller-Dashboard
cp config.example.toml config.toml
```

Edit `config.toml`. Set the MQTT password. Leave the host at `127.0.0.1` and leave `sqlite_path` as `/var/lib/watering-dashboard/dashboard.sqlite`. `config.toml` is gitignored. The install sets it to mode `0600`.

```text
sudo ./deploy/install
```

The script needs Python 3.12 or newer and Node.js 22.12 or newer. Raspberry Pi OS Trixie has Python 3.13. If it asks for Node:

```text
sudo apt update
sudo apt install -y ca-certificates curl gnupg
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

Do not also install Debian's separate `npm` package. If it asks for `python3-venv`, install that and run `sudo ./deploy/install` again.

Then open `http://<pi>:8080` from a phone or a computer on the house Wi-Fi. The setup token is printed once:

```text
journalctl -u watering-dashboard -n 40
```

Create the account from the page. The password is at least 10 characters. A setup request from the Pi itself may omit the token. Any other address must send it.

The install does not change Mosquitto. This process subscribes to `<prefix>/slot/#` and `<prefix>/controller`, and it publishes `<prefix>/solenoids`, `<prefix>/solenoids/connected`, `<prefix>/pump`, `<prefix>/sensor`, `<prefix>/sensor/connected`, and `<prefix>/sensor/read`. `deploy/mosquitto.acl.example` lists those topics for a later tightening of the broker. Applying it is a separate edit of the broker that is already serving the controllers.

Do not forward port 8080 or 1883 from the router. On this LAN the session cookie travels in clear text. Do not reuse the dashboard password anywhere else.

## Update

From the checkout:

```text
git pull
./deploy/update
```

`deploy/update` installs Python packages, builds the page, and restarts the service only after that build succeeds. A failed build leaves the running service alone. The restart migrates the database. Pull the same commit you intend to run: an older checkout refuses a database written by a newer schema.

`./deploy/update` runs as your user. It uses `sudo` only for the restart.

## Reset

```text
sudo ./deploy/reset
```

This stops the service, deletes the database file and the `-wal` and `-shm` sidecars, and starts the service. The next start creates an empty database, copies the prefixes from `config.toml`, and prints a new setup token. The account, yard, schedules, history, and settings are gone.

Do this with the script. Deleting the file while the service is running leaves the open database in place.

A reset forgets desired state. Once the slots are seen again, pump and solenoid heartbeats publish off. A sensor input that had been held off is commanded on if it reports off. Stopping the service, without deleting the database, does not publish an all-off. The firmware then turns pumps off within 3 minutes and solenoids off within 15.

## On this PC

From `server/`, with `config.toml` at the repository root:

```text
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
$env:WATERING_CONFIG = "..\config.toml"
.venv\Scripts\python -m uvicorn watering_dashboard.app:app_from_env --factory --host 0.0.0.0 --port 8080
```

Use a database path this account can write. The example path is for the Pi. `./dashboard.sqlite` next to the working directory is the usual choice here, and it is gitignored.

From `web/`:

```text
npm install
npm run dev
```

The Vite page proxies `/api`, `/db`, and the WebSocket to port 8080. `GET /api/health` returns `{"ok": true, "mqtt_connected": true}` once the broker session is up. `GET /db` is the read-only table browser and needs the same session as a command.

## Service

`deploy/install` writes `/etc/systemd/system/watering-dashboard.service` from `deploy/watering-dashboard.service`. The process runs as the user who invoked `sudo`, from that user's checkout, with `WATERING_CONFIG` pointing at `config.toml`. `Restart=on-failure`. `TimeoutStopSec` is 20 seconds, which is enough to close the broker socket and the database. The unit does not start or reconfigure Mosquitto. If the broker is down, the process retries the connection.
