"""Forward schema changes after version 1.

Version 1 is created by the repository. Version 2 adds the yard tables.
Version 3 adds the site, schedules, and schedule runtime. Version 4 adds
the history series and samples. Version 5 adds ``schedule.colour``.
Version 6 adds the controller name and the MQTT log. Version 7 adds
``desired_sensor``. Version 8 adds ``channel_cache.fault_reason``.
Version 9 adds the command repeat and the override limit on ``site``.
Version 10 adds the weather switches on ``site`` and the forecast row.
Version 11 adds ``site.weather_rain_mm``.
Version 12 replaces ``series``, ``sample``, and ``mqtt_log`` with
readings, pump and solenoid reports, runs, and ``mqtt_message``.
Version 13 lets ``mqtt_message.slot`` be null for the controller line.
Version 14 stores the latest pump now, cycle, and totals sample.
Version 15 replaces the single weather row with one forecast per
accepted fetch, plus its days and hours. Version 16 adds
``schedule.rain_window``. Version 17 adds ``schedule.anchor`` and
``schedule.sun_offset_minutes``.
"""

from __future__ import annotations

import json
import sqlite3

from watering_dashboard.domain.schedule import SCHEDULE_COLOURS
from watering_dashboard.domain.yard import layout_blob, starter_layout

_YARD = """
CREATE TABLE layout (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    document TEXT NOT NULL
);
CREATE TABLE binding_set (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL
);
CREATE TABLE binding (
    object_id TEXT PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER,
    channel INTEGER,
    kind TEXT NOT NULL
);
"""


def migrate_to_2(connection: sqlite3.Connection) -> None:
    """Add the yard tables and seed an empty binding set.

    Args:
        connection: Open dashboard database on version 1. The caller has
            not committed this step. A layout row that already exists is
            left alone.
    """
    connection.executescript(_YARD)
    connection.execute("UPDATE schema_version SET version = 2")
    existing = connection.execute("SELECT id FROM layout WHERE id = 1").fetchone()
    if existing is None:
        layout = starter_layout()
        connection.execute(
            "INSERT INTO layout (id, revision, document) VALUES (1, ?, ?)",
            (layout.revision, json.dumps(layout_blob(layout))),
        )
        connection.execute("INSERT INTO binding_set (id, revision) VALUES (1, 1)")
    connection.commit()


_SCHEDULES = """
CREATE TABLE site (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    timezone TEXT NOT NULL,
    latitude REAL,
    longitude REAL
);
CREATE TABLE schedule (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    days_mask INTEGER NOT NULL,
    start_minute INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    zone_ids TEXT NOT NULL,
    pump_object_id TEXT NOT NULL
);
CREATE TABLE schedule_runtime (
    schedule_id TEXT PRIMARY KEY,
    phase TEXT NOT NULL,
    phase_deadline INTEGER,
    suppressed_occurrence_start INTEGER,
    occurrence_start INTEGER,
    pump_started INTEGER NOT NULL
);
"""


def migrate_to_3(connection: sqlite3.Connection) -> None:
    """Add the site and schedule tables.

    Args:
        connection: Open dashboard database on version 2. The caller has
            not committed this step.
    """
    connection.executescript(_SCHEDULES)
    connection.execute(
        "INSERT INTO site (id, timezone, latitude, longitude) VALUES (1, 'UTC', NULL, NULL)"
    )
    connection.execute("UPDATE schema_version SET version = 3")
    connection.commit()


_HISTORY = """
CREATE TABLE series (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER NOT NULL,
    kind TEXT NOT NULL,
    channel INTEGER
);
CREATE UNIQUE INDEX series_identity ON series (prefix, slot, kind, IFNULL(channel, -1));
CREATE TABLE sample (
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES series(id),
    payload TEXT NOT NULL,
    received_at INTEGER NOT NULL
);
CREATE INDEX sample_series_time ON sample (series_id, received_at);
"""


def migrate_to_4(connection: sqlite3.Connection) -> None:
    """Add the history tables.

    Args:
        connection: Open dashboard database on version 3. The caller has
            not committed this step.
    """
    connection.executescript(_HISTORY)
    connection.execute("UPDATE schema_version SET version = 4")
    connection.commit()


def migrate_to_5(connection: sqlite3.Connection) -> None:
    """Add a schedule colour and spread existing rows across the palette.

    Args:
        connection: Open dashboard database on version 4. The caller has
            not committed this step. Rows already stored keep a token from
            ``SCHEDULE_COLOURS``, cycling in row order so they are not all
            the same colour.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(schedule)")}
    if "colour" not in columns:
        connection.execute("ALTER TABLE schedule ADD COLUMN colour TEXT NOT NULL DEFAULT 'royal'")
    rows = connection.execute("SELECT id FROM schedule ORDER BY rowid").fetchall()
    for index, row in enumerate(rows):
        connection.execute(
            "UPDATE schedule SET colour = ? WHERE id = ?",
            (SCHEDULE_COLOURS[index % len(SCHEDULE_COLOURS)], row["id"]),
        )
    connection.execute("UPDATE schema_version SET version = 5")
    connection.commit()


_MQTT_LOG = """
CREATE TABLE IF NOT EXISTS mqtt_log (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    topic TEXT NOT NULL,
    payload TEXT NOT NULL,
    object_id TEXT,
    received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mqtt_log_slot_time ON mqtt_log (prefix, slot, received_at);
CREATE INDEX IF NOT EXISTS mqtt_log_object_time ON mqtt_log (object_id, received_at);
"""


def migrate_to_6(connection: sqlite3.Connection) -> None:
    """Add a controller display name and the MQTT message log.

    Args:
        connection: Open dashboard database on version 5. The caller has
            not committed this step. A controller that has no name yet
            keeps its prefix as the display name until it is renamed.
            History samples are not touched.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(controller)")}
    if "name" not in columns:
        connection.execute("ALTER TABLE controller ADD COLUMN name TEXT NOT NULL DEFAULT ''")
    connection.execute("UPDATE controller SET name = prefix WHERE name = ''")
    connection.executescript(_MQTT_LOG)
    connection.execute("UPDATE schema_version SET version = 6")
    connection.commit()


_DESIRED_SENSOR = """
CREATE TABLE IF NOT EXISTS desired_sensor (
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    channel INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (prefix, slot, channel)
);
"""


def migrate_to_7(connection: sqlite3.Connection) -> None:
    """Add the sensor override table.

    Args:
        connection: Open dashboard database on version 6. A row means
            that input is held off. A missing row means default on.
            History samples are not touched.
    """
    connection.executescript(_DESIRED_SENSOR)
    connection.execute("UPDATE schema_version SET version = 7")
    connection.commit()


def migrate_to_8(connection: sqlite3.Connection) -> None:
    """Add the fault reason stored with a channel.

    Args:
        connection: Open dashboard database on version 7. Existing rows
            keep a null reason. A file that has no channel cache still
            advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(channel_cache)")}
    if columns and "fault_reason" not in columns:
        connection.execute("ALTER TABLE channel_cache ADD COLUMN fault_reason TEXT")
    connection.execute("UPDATE schema_version SET version = 8")
    connection.commit()


def migrate_to_9(connection: sqlite3.Connection) -> None:
    """Add command repeat and override columns to the site row.

    Args:
        connection: Open dashboard database on version 8. Existing rows
            gain the household defaults: repeat every 60 seconds, keep
            repeating offs, and clear overrides after two hours. A file
            that has no site table still advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
    additions = (
        ("pump_repeat_seconds", "INTEGER NOT NULL DEFAULT 60"),
        ("pump_repeat_off", "INTEGER NOT NULL DEFAULT 1"),
        ("solenoid_repeat_seconds", "INTEGER NOT NULL DEFAULT 60"),
        ("solenoid_repeat_off", "INTEGER NOT NULL DEFAULT 1"),
        ("override_seconds", "INTEGER DEFAULT 7200"),
    )
    for name, declaration in additions:
        if columns and name not in columns:
            connection.execute(f"ALTER TABLE site ADD COLUMN {name} {declaration}")
    connection.execute("UPDATE schema_version SET version = 9")
    connection.commit()


_WEATHER = """
CREATE TABLE IF NOT EXISTS weather (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    fetched_at INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    timezone TEXT NOT NULL,
    document TEXT NOT NULL
);
"""


def migrate_to_10(connection: sqlite3.Connection) -> None:
    """Add the weather switches and the forecast row.

    Args:
        connection: Open dashboard database on version 9. Existing site
            rows show the forecast and fetch it every 6 hours. A file
            that has no site table still advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
    additions = (
        ("weather_shown", "INTEGER NOT NULL DEFAULT 1"),
        ("weather_fetch", "INTEGER NOT NULL DEFAULT 1"),
        ("weather_interval_hours", "INTEGER NOT NULL DEFAULT 6"),
    )
    for name, declaration in additions:
        if columns and name not in columns:
            connection.execute(f"ALTER TABLE site ADD COLUMN {name} {declaration}")
    connection.executescript(_WEATHER)
    connection.execute("UPDATE schema_version SET version = 10")
    connection.commit()


def migrate_to_11(connection: sqlite3.Connection) -> None:
    """Add the yard rain minimum.

    Args:
        connection: Open dashboard database on version 10. Existing site
            rows need 0.5 mm before the yard draws rain. A file that has
            no site table still advances the version.
    """
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
    if columns and "weather_rain_mm" not in columns:
        connection.execute(
            "ALTER TABLE site ADD COLUMN weather_rain_mm REAL NOT NULL DEFAULT 0.5"
        )
    connection.execute("UPDATE schema_version SET version = 11")
    connection.commit()


_HISTORY_TABLES = """
CREATE TABLE IF NOT EXISTS sensor_state (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pump_state (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS solenoid_state (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sensor (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER NOT NULL,
    channel INTEGER NOT NULL,
    UNIQUE (prefix, slot, channel)
);
CREATE TABLE IF NOT EXISTS pump (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER NOT NULL,
    UNIQUE (prefix, slot)
);
CREATE TABLE IF NOT EXISTS solenoid (
    id INTEGER PRIMARY KEY,
    prefix TEXT NOT NULL,
    slot INTEGER NOT NULL,
    channel INTEGER NOT NULL,
    UNIQUE (prefix, slot, channel)
);
CREATE TABLE IF NOT EXISTS reading (
    id INTEGER PRIMARY KEY,
    sensor_id INTEGER NOT NULL REFERENCES sensor(id),
    received_at INTEGER NOT NULL,
    state_id INTEGER NOT NULL REFERENCES sensor_state(id),
    value INTEGER,
    object_id TEXT
);
CREATE INDEX IF NOT EXISTS reading_sensor_time ON reading (sensor_id, received_at);
CREATE INDEX IF NOT EXISTS reading_object_time ON reading (object_id, received_at)
    WHERE object_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS pump_report (
    id INTEGER PRIMARY KEY,
    pump_id INTEGER NOT NULL REFERENCES pump(id),
    received_at INTEGER NOT NULL,
    state_id INTEGER NOT NULL REFERENCES pump_state(id),
    object_id TEXT
);
CREATE INDEX IF NOT EXISTS pump_report_pump_time ON pump_report (pump_id, received_at);
CREATE INDEX IF NOT EXISTS pump_report_object_time ON pump_report (object_id, received_at)
    WHERE object_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS solenoid_report (
    id INTEGER PRIMARY KEY,
    solenoid_id INTEGER NOT NULL REFERENCES solenoid(id),
    received_at INTEGER NOT NULL,
    state_id INTEGER NOT NULL REFERENCES solenoid_state(id),
    object_id TEXT
);
CREATE INDEX IF NOT EXISTS solenoid_report_solenoid_time
    ON solenoid_report (solenoid_id, received_at);
CREATE INDEX IF NOT EXISTS solenoid_report_object_time
    ON solenoid_report (object_id, received_at) WHERE object_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS run (
    id INTEGER PRIMARY KEY,
    schedule_id TEXT NOT NULL,
    occurrence_start INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    pump_object_id TEXT NOT NULL,
    pump_id INTEGER,
    pump_started INTEGER NOT NULL,
    outcome INTEGER NOT NULL,
    water_l REAL NOT NULL,
    cycles INTEGER NOT NULL,
    on_seconds INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS run_schedule_start ON run (schedule_id, occurrence_start);
CREATE INDEX IF NOT EXISTS run_start ON run (occurrence_start);
CREATE TABLE IF NOT EXISTS run_solenoid (
    run_id INTEGER NOT NULL REFERENCES run(id) ON DELETE CASCADE,
    object_id TEXT NOT NULL,
    solenoid_id INTEGER,
    PRIMARY KEY (run_id, object_id)
);
CREATE TABLE IF NOT EXISTS mqtt_message (
    id INTEGER PRIMARY KEY,
    received_at INTEGER NOT NULL,
    prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    direction INTEGER NOT NULL CHECK (direction IN (0, 1)),
    topic TEXT NOT NULL,
    payload TEXT NOT NULL,
    object_id TEXT
);
CREATE INDEX IF NOT EXISTS mqtt_message_slot_time
    ON mqtt_message (prefix, slot, received_at);
CREATE INDEX IF NOT EXISTS mqtt_message_object_time
    ON mqtt_message (object_id, received_at);
CREATE INDEX IF NOT EXISTS mqtt_message_time ON mqtt_message (received_at);
"""


def migrate_to_12(connection: sqlite3.Connection) -> None:
    """Add readings, runs, and the two retention settings.

    Args:
        connection: Open dashboard database on version 11. Existing
            samples and MQTT lines are copied. Slot samples are left
            out. A file that has no site table still advances.
    """
    from watering_dashboard.domain.device_state import (
        PUMP_STATE_NAMES,
        SENSOR_STATE_NAMES,
        SOLENOID_STATE_NAMES,
        pump_state,
        sensor_state,
        solenoid_state,
    )

    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    connection.executescript(_HISTORY_TABLES)
    for state_id, name in SENSOR_STATE_NAMES:
        connection.execute(
            "INSERT OR IGNORE INTO sensor_state (id, name) VALUES (?, ?)",
            (state_id, name),
        )
    for state_id, name in PUMP_STATE_NAMES:
        connection.execute(
            "INSERT OR IGNORE INTO pump_state (id, name) VALUES (?, ?)",
            (state_id, name),
        )
    for state_id, name in SOLENOID_STATE_NAMES:
        connection.execute(
            "INSERT OR IGNORE INTO solenoid_state (id, name) VALUES (?, ?)",
            (state_id, name),
        )
    if "site" in tables:
        columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(site)")}
        if "history_years" not in columns:
            connection.execute(
                "ALTER TABLE site ADD COLUMN history_years INTEGER NOT NULL DEFAULT 5"
            )
        if "mqtt_retention_weeks" not in columns:
            connection.execute(
                "ALTER TABLE site ADD COLUMN mqtt_retention_weeks INTEGER NOT NULL DEFAULT 2"
            )
    if "schedule" in tables:
        columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(schedule)")}
        if "superseded_at" not in columns:
            connection.execute("ALTER TABLE schedule ADD COLUMN superseded_at INTEGER")
        if "supersedes" not in columns:
            connection.execute("ALTER TABLE schedule ADD COLUMN supersedes TEXT")
    if "schedule_runtime" in tables:
        columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(schedule_runtime)")}
        if "running_since" not in columns:
            connection.execute("ALTER TABLE schedule_runtime ADD COLUMN running_since INTEGER")
    if "sample" in tables and "series" in tables:
        _copy_samples(connection, sensor_state, solenoid_state, pump_state)
        connection.execute("DROP TABLE sample")
        connection.execute("DROP TABLE series")
    if "mqtt_log" in tables:
        connection.execute(
            """
            INSERT INTO mqtt_message (
                id, received_at, prefix, slot, direction, topic, payload, object_id
            )
            SELECT id, received_at, prefix, slot,
                   CASE direction WHEN 'in' THEN 0 ELSE 1 END,
                   topic, payload, object_id
            FROM mqtt_log
            """
        )
        connection.execute("DROP TABLE mqtt_log")
    connection.execute("UPDATE schema_version SET version = 12")
    connection.commit()


def migrate_to_13(connection: sqlite3.Connection) -> None:
    """Let a controller identity line be stored with no bay.

    Args:
        connection: Open dashboard database on version 12. Existing bay
            rows keep their slot. A file with no ``mqtt_message`` table,
            or no ``controller`` table, still advances. The rebuild
            references ``controller``, so it waits until that table exists.
    """
    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    if "mqtt_message" in tables and "controller" in tables:
        connection.executescript(
            """
            CREATE TABLE mqtt_message_v13 (
                id INTEGER PRIMARY KEY,
                received_at INTEGER NOT NULL,
                prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
                slot INTEGER,
                direction INTEGER NOT NULL CHECK (direction IN (0, 1)),
                topic TEXT NOT NULL,
                payload TEXT NOT NULL,
                object_id TEXT
            );
            INSERT INTO mqtt_message_v13 (
                id, received_at, prefix, slot, direction, topic, payload, object_id
            )
            SELECT id, received_at, prefix, slot, direction, topic, payload, object_id
            FROM mqtt_message;
            DROP TABLE mqtt_message;
            ALTER TABLE mqtt_message_v13 RENAME TO mqtt_message;
            CREATE INDEX mqtt_message_slot_time
                ON mqtt_message (prefix, slot, received_at);
            CREATE INDEX mqtt_message_object_time
                ON mqtt_message (object_id, received_at);
            CREATE INDEX mqtt_message_time ON mqtt_message (received_at);
            """
        )
    connection.execute("UPDATE schema_version SET version = 13")
    connection.commit()


def migrate_to_14(connection: sqlite3.Connection) -> None:
    """Store the latest pump now, cycle, and totals sample.

    Args:
        connection: Open dashboard database on version 13. A file with
            no ``controller`` table still advances. Deleting a controller
            deletes its sample rows.
    """
    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    if "controller" in tables and "pump_sample" not in tables:
        connection.executescript(
            """
            CREATE TABLE pump_sample (
                prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
                slot INTEGER NOT NULL,
                now_payload TEXT,
                now_at INTEGER,
                cycle_payload TEXT,
                cycle_at INTEGER,
                totals_payload TEXT,
                totals_at INTEGER,
                PRIMARY KEY (prefix, slot)
            );
            """
        )
    connection.execute("UPDATE schema_version SET version = 14")
    connection.commit()


_FORECAST = """
CREATE TABLE IF NOT EXISTS forecast (
    id INTEGER PRIMARY KEY,
    fetched_at INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    timezone TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS forecast_fetched ON forecast (fetched_at);
CREATE TABLE IF NOT EXISTS forecast_day (
    forecast_id INTEGER NOT NULL REFERENCES forecast(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    temperature_max_c REAL,
    temperature_min_c REAL,
    weather_code INTEGER,
    precipitation_mm REAL,
    PRIMARY KEY (forecast_id, date)
);
CREATE INDEX IF NOT EXISTS forecast_day_date ON forecast_day (date);
CREATE TABLE IF NOT EXISTS forecast_hour (
    forecast_id INTEGER NOT NULL REFERENCES forecast(id) ON DELETE CASCADE,
    time TEXT NOT NULL,
    temperature_c REAL,
    precipitation_mm REAL,
    weather_code INTEGER,
    cloud_cover REAL,
    PRIMARY KEY (forecast_id, time)
);
"""


def migrate_to_15(connection: sqlite3.Connection) -> None:
    """Keep each accepted forecast instead of one weather row.

    Args:
        connection: Open dashboard database on version 14. The single
            weather document, when it can be read, becomes the first
            forecast. The weather table is then dropped. A file with no
            weather table still advances.
    """
    from watering_dashboard.domain.weather import forecast_from_document

    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    connection.executescript(_FORECAST)
    if "weather" in tables:
        count = connection.execute("SELECT COUNT(*) AS n FROM forecast").fetchone()
        if count is not None and int(count["n"]) == 0:
            row = connection.execute(
                """
                SELECT fetched_at, latitude, longitude, timezone, document
                FROM weather WHERE id = 1
                """
            ).fetchone()
            if row is not None:
                _copy_weather_row(connection, row, forecast_from_document)
        connection.execute("DROP TABLE weather")
    connection.execute("UPDATE schema_version SET version = 15")
    connection.commit()


def migrate_to_16(connection: sqlite3.Connection) -> None:
    """Remember how far each schedule looks at forecast rain.

    Args:
        connection: Open dashboard database on version 15. Existing
            schedules water anyway. A file with no schedule table still
            advances.
    """
    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    if "schedule" in tables:
        columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(schedule)")}
        if "rain_window" not in columns:
            connection.execute(
                "ALTER TABLE schedule ADD COLUMN rain_window TEXT NOT NULL DEFAULT 'off'"
            )
    connection.execute("UPDATE schema_version SET version = 16")
    connection.commit()


def migrate_to_17(connection: sqlite3.Connection) -> None:
    """Remember whether a schedule follows the clock or the sun.

    Args:
        connection: Open dashboard database on version 16. Existing
            schedules stay on the clock with no offset. A file with no
            schedule table still advances.
    """
    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    if "schedule" in tables:
        columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(schedule)")}
        if "anchor" not in columns:
            connection.execute(
                "ALTER TABLE schedule ADD COLUMN anchor TEXT NOT NULL DEFAULT 'clock'"
            )
        if "sun_offset_minutes" not in columns:
            connection.execute(
                "ALTER TABLE schedule ADD COLUMN sun_offset_minutes INTEGER NOT NULL DEFAULT 0"
            )
    connection.execute("UPDATE schema_version SET version = 17")
    connection.commit()


def migrate_to_18(connection: sqlite3.Connection) -> None:
    """Store the latest solenoid cycle and totals, and the fault word.

    Args:
        connection: Open dashboard database on version 17. A file with
            no ``controller`` table still advances. Deleting a controller
            deletes its sample rows. ``solenoid_state`` id 5 is ``fault``.
    """
    from watering_dashboard.domain.device_state import SOLENOID_STATE_NAMES

    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    if "solenoid_state" in tables:
        for state_id, name in SOLENOID_STATE_NAMES:
            connection.execute(
                "INSERT OR IGNORE INTO solenoid_state (id, name) VALUES (?, ?)",
                (state_id, name),
            )
    if "controller" in tables and "solenoid_sample" not in tables:
        connection.executescript(
            """
            CREATE TABLE solenoid_sample (
                prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
                slot INTEGER NOT NULL,
                channel INTEGER NOT NULL,
                cycle_payload TEXT,
                cycle_at INTEGER,
                totals_payload TEXT,
                totals_at INTEGER,
                PRIMARY KEY (prefix, slot, channel)
            );
            """
        )
    connection.execute("UPDATE schema_version SET version = 18")
    connection.commit()


def _copy_weather_row(connection: sqlite3.Connection, row: sqlite3.Row, read_document: object) -> None:
    """Insert one legacy weather document as a forecast.

    Args:
        connection: Open database that already has the forecast tables.
        row: The ``weather`` row. A document this process cannot read
            is left out.
        read_document: ``forecast_from_document``. Passed in so this
            module can load after the domain module.
    """
    try:
        forecast = read_document(json.loads(str(row["document"])))  # type: ignore[operator]
    except (ValueError, json.JSONDecodeError, TypeError):
        return
    cursor = connection.execute(
        """
        INSERT INTO forecast (fetched_at, latitude, longitude, timezone)
        VALUES (?, ?, ?, ?)
        """,
        (int(row["fetched_at"]), float(row["latitude"]), float(row["longitude"]), str(row["timezone"])),
    )
    forecast_id = int(cursor.lastrowid)
    for day in forecast.daily:
        connection.execute(
            """
            INSERT INTO forecast_day (
                forecast_id, date, temperature_max_c, temperature_min_c,
                weather_code, precipitation_mm
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                forecast_id,
                day.date,
                day.temperature_max_c,
                day.temperature_min_c,
                day.weather_code,
                day.precipitation_mm,
            ),
        )
    for hour in forecast.hourly:
        connection.execute(
            """
            INSERT INTO forecast_hour (
                forecast_id, time, temperature_c, precipitation_mm,
                weather_code, cloud_cover
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                forecast_id,
                hour.time,
                hour.temperature_c,
                hour.precipitation_mm,
                hour.weather_code,
                hour.cloud_cover,
            ),
        )


def _copy_samples(connection: sqlite3.Connection, sensor_state, solenoid_state, pump_state) -> None:
    """Copy channel samples into the reading tables.

    Args:
        connection: Open database that still has ``sample`` and ``series``.
        sensor_state: Maps a sensor payload to a state id and raw count.
        solenoid_state: Maps a solenoid payload to a state id.
        pump_state: Maps a pump payload to a state id.
    """
    rows = connection.execute(
        """
        SELECT series.prefix, series.slot, series.kind, series.channel,
               sample.payload, sample.received_at
        FROM sample JOIN series ON series.id = sample.series_id
        ORDER BY sample.received_at, sample.id
        """
    ).fetchall()
    for row in rows:
        kind = str(row["kind"])
        prefix = str(row["prefix"])
        slot = int(row["slot"])
        payload = str(row["payload"])
        received_at = int(row["received_at"])
        channel = None if row["channel"] is None else int(row["channel"])
        if kind == "sensor" and channel is not None:
            parsed = sensor_state(payload)
            if parsed is None:
                continue
            state_id, value = parsed
            device = _device_id(connection, "sensor", prefix, slot, channel)
            connection.execute(
                """
                INSERT INTO reading (sensor_id, received_at, state_id, value, object_id)
                VALUES (?, ?, ?, ?, NULL)
                """,
                (device, received_at, state_id, value),
            )
        elif kind == "solenoid" and channel is not None:
            state_id = solenoid_state(payload)
            if state_id is None:
                continue
            device = _device_id(connection, "solenoid", prefix, slot, channel)
            connection.execute(
                """
                INSERT INTO solenoid_report (solenoid_id, received_at, state_id, object_id)
                VALUES (?, ?, ?, NULL)
                """,
                (device, received_at, state_id),
            )
        elif kind == "pump":
            state_id = pump_state(payload)
            if state_id is None:
                continue
            device = _device_id(connection, "pump", prefix, slot, None)
            connection.execute(
                """
                INSERT INTO pump_report (pump_id, received_at, state_id, object_id)
                VALUES (?, ?, ?, NULL)
                """,
                (device, received_at, state_id),
            )


def _device_id(
    connection: sqlite3.Connection,
    kind: str,
    prefix: str,
    slot: int,
    channel: int | None,
) -> int:
    """Return the hardware row for one copied sample, inserting it when needed.

    Args:
        connection: Open database.
        kind: ``sensor``, ``solenoid``, or ``pump``.
        prefix: Controller topic prefix.
        slot: Motherboard slot.
        channel: Channel index. None for a pump.

    Returns:
        The device id.
    """
    if kind == "pump":
        found = connection.execute(
            "SELECT id FROM pump WHERE prefix = ? AND slot = ?",
            (prefix, slot),
        ).fetchone()
        if found is not None:
            return int(found["id"])
        cursor = connection.execute(
            "INSERT INTO pump (prefix, slot) VALUES (?, ?)",
            (prefix, slot),
        )
        return int(cursor.lastrowid)
    table = "sensor" if kind == "sensor" else "solenoid"
    found = connection.execute(
        f"SELECT id FROM {table} WHERE prefix = ? AND slot = ? AND channel = ?",
        (prefix, slot, channel),
    ).fetchone()
    if found is not None:
        return int(found["id"])
    cursor = connection.execute(
        f"INSERT INTO {table} (prefix, slot, channel) VALUES (?, ?, ?)",
        (prefix, slot, channel),
    )
    return int(cursor.lastrowid)
