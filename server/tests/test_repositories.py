"""Schema version 1 keeps desired bits across a reopen."""

from datetime import datetime, timedelta, timezone

from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository

_T0 = datetime(2026, 9, 26, 12, 0, tzinfo=timezone.utc)


def test_seed_runs_only_while_the_controller_table_is_empty(tmp_path) -> None:
    """Config prefixes are copied once. A later prefix is kept on reopen."""
    path = tmp_path / "dashboard.sqlite"
    first = connect(str(path))
    repository = Repository(first)
    repository.migrate()
    repository.migrate()
    repository.seed_controllers_if_empty(("watering",), _T0)
    repository.seed_controllers_if_empty(("shed",), _T0)
    assert repository.controllers() == ["watering"]
    assert repository.add_controller("shed", _T0 + timedelta(seconds=1)) is True
    assert repository.add_controller("shed", _T0) is False
    first.close()

    second = connect(str(path))
    reopened = Repository(second)
    reopened.migrate()
    reopened.seed_controllers_if_empty(("other",), _T0)
    assert reopened.controllers() == ["watering", "shed"]
    second.close()


def test_online_module_forgets_the_other_kinds(tmp_path) -> None:
    """A pump slot keeps its own rows and deletes the solenoid hold."""
    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    repository.save_channel("watering", 1, "sensor", 1, "disconnected", _T0)
    repository.save_channel("watering", 1, "solenoid", 1, "off", _T0)
    repository.save_channel("watering", 1, "pump", None, "off", _T0)
    repository.save_solenoid("watering", 1, 1, False, True, _T0)
    repository.save_pump("watering", 1, True, True, False, _T0)
    repository.save_channel("watering", 2, "sensor", 1, "connected 10", _T0)
    repository.forget_other_module("watering", 1, "pump")
    channels = sorted((row.slot, row.kind, row.channel or 0) for row in repository.load_channels())
    assert channels == [(1, "pump", 0), (2, "sensor", 1)]
    assert repository.load_solenoids() == []
    assert len(repository.load_pumps()) == 1
    connection.close()


def test_empty_slot_forgets_channels_desired_and_links(tmp_path) -> None:
    """An empty bay drops its cache and its yard links. Samples stay."""
    from watering_dashboard.domain.bindings import Binding

    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    repository.save_channel("watering", 1, "sensor", 2, "connected 6275", _T0)
    repository.save_channel("watering", 1, "pump", None, "off", _T0)
    repository.save_channel("watering", 2, "solenoid", 1, "on", _T0)
    repository.save_solenoid("watering", 1, 1, True, True, _T0)
    repository.save_pump("watering", 1, True, True, False, _T0)
    repository.save_pump("watering", 2, True, False, False, _T0)
    assert repository.remember_sample("watering", 1, "sensor", 2, "connected 6275", _T0)
    revision, _items = repository.load_bindings()
    stored = repository.replace_bindings(
        revision,
        [
            Binding("tank-main", "watering", 1, 2, "sensor"),
            Binding("pump-house", "watering", 1, 1, "pump"),
            Binding("zone-garden", "watering", 2, 1, "solenoid"),
            Binding("controller-board", "watering", None, None, "controller"),
        ],
        [],
        [],
    )
    assert stored is True
    assert repository.unlink_slot("watering", 4) == 0
    _unchanged, before = repository.load_bindings()
    assert _unchanged == revision + 1
    assert repository.unlink_slot("watering", 1) == 2
    repository.forget_slot("watering", 1)
    channels = sorted((row.slot, row.kind) for row in repository.load_channels())
    assert channels == [(2, "solenoid")]
    assert repository.load_solenoids() == []
    pumps = sorted(row.slot for row in repository.load_pumps())
    assert pumps == [2]
    again, left = repository.load_bindings()
    assert again == revision + 2
    assert [(item.object_id, item.slot) for item in left] == [
        ("controller-board", None),
        ("zone-garden", 2),
    ]
    assert repository.unlink_slot("watering", 1) == 0
    final, _left = repository.load_bindings()
    assert final == again
    count = connection.execute("SELECT COUNT(*) FROM reading").fetchone()[0]
    assert count == 1
    connection.close()


def test_argon_hasher_uses_the_specified_costs() -> None:
    """The production hasher is argon2id at 64 MiB, time 3, parallelism 1."""
    from watering_dashboard.auth import ArgonHasher

    hasher = ArgonHasher()
    assert hasher.time_cost == 3
    assert hasher.memory_cost == 65536
    assert hasher.parallelism == 1
    stored = hasher.hash("correct-horse")
    assert stored.startswith("$argon2id$")
    assert hasher.verify(stored, "correct-horse") is True
    assert hasher.verify(stored, "wrong-password") is False


def test_display_name_starts_as_the_prefix_and_can_be_renamed(tmp_path) -> None:
    """A seeded controller is named after its prefix until it is renamed."""
    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    repository.seed_controllers_if_empty(("watering",), _T0)
    assert repository.add_controller("shed", _T0 + timedelta(seconds=1), "Shed") is True
    assert repository.controller_records() == [("watering", "watering"), ("shed", "Shed")]
    assert repository.rename_controller("watering", "House") is True
    assert repository.rename_controller("missing", "Nope") is False
    assert repository.controller_records() == [("watering", "House"), ("shed", "Shed")]
    connection.close()


def test_mqtt_log_is_newest_first_and_follows_the_object(tmp_path) -> None:
    """A pump keeps the lines from both slots. Old lines are pruned."""
    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    early = _T0 - timedelta(days=15)
    repository.append_mqtt_log(
        "watering", 3, "out", "watering/pump", "3 on", "pump-house", early
    )
    repository.append_mqtt_log(
        "watering", 3, "out", "watering/pump", "3 off", "pump-house", _T0
    )
    repository.append_mqtt_log(
        "watering", 2, "in", "watering/slot/2/pump", "off", "pump-house", _T0 + timedelta(seconds=1)
    )
    repository.append_mqtt_log(
        "watering", 1, "in", "watering/slot/1", "Empty", None, _T0 + timedelta(seconds=2)
    )
    slot3 = [(row.payload, row.object_id) for row in repository.mqtt_log("watering", 3)]
    assert slot3 == [("3 off", "pump-house")]
    mixed = [(row.slot, row.payload) for row in repository.mqtt_log_for_prefix("watering")]
    assert mixed == [(1, "Empty"), (2, "off"), (3, "3 off")]
    assert [(row.payload) for row in repository.mqtt_log_for_prefix("watering", 2)] == ["off"]
    followed = [(row.slot, row.payload) for row in repository.mqtt_log_for_object("pump-house")]
    assert followed == [(2, "off"), (3, "3 off")]
    assert repository.remember_sample("watering", 1, "slot", None, "Empty", _T0) is False
    assert repository.remember_sample("watering", 1, "pump", None, "off", _T0) is True
    assert repository.delete_controller("watering") is True
    assert repository.mqtt_log("watering", 2) == []
    count = connection.execute("SELECT COUNT(*) FROM pump_report").fetchone()[0]
    assert count == 1
    connection.close()


def test_mqtt_log_returns_the_newest_two_hundred(tmp_path) -> None:
    """The slot read stops at 200 lines, newest first."""
    path = tmp_path / "dashboard.sqlite"
    connection = connect(str(path))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    for index in range(201):
        repository.append_mqtt_log(
            "watering",
            1,
            "in",
            "watering/slot/1/sensor/1",
            str(index),
            None,
            _T0 + timedelta(seconds=index),
        )
    rows = repository.mqtt_log("watering", 1)
    assert len(rows) == 200
    assert rows[0].payload == "200"
    assert rows[-1].payload == "1"
    prefix_rows = repository.mqtt_log_for_prefix("watering")
    assert len(prefix_rows) == 200
    assert prefix_rows[0].payload == "200"
    connection.close()


def test_version_12_log_gains_a_null_slot_for_the_controller(tmp_path) -> None:
    """A bay line keeps its slot, and a controller line is stored with none."""
    connection = connect(str(tmp_path / "v12.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (12)")
    connection.execute(
        """
        CREATE TABLE controller (
            prefix TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL,
            name TEXT NOT NULL
        )
        """
    )
    connection.execute(
        "INSERT INTO controller (prefix, created_at, name) VALUES ('watering', 1, 'watering')"
    )
    connection.execute(
        """
        CREATE TABLE mqtt_message (
            id INTEGER PRIMARY KEY,
            received_at INTEGER NOT NULL,
            prefix TEXT NOT NULL REFERENCES controller(prefix) ON DELETE CASCADE,
            slot INTEGER NOT NULL,
            direction INTEGER NOT NULL CHECK (direction IN (0, 1)),
            topic TEXT NOT NULL,
            payload TEXT NOT NULL,
            object_id TEXT
        )
        """
    )
    connection.execute(
        """
        INSERT INTO mqtt_message (
            received_at, prefix, slot, direction, topic, payload, object_id
        ) VALUES (1, 'watering', 2, 0, 'watering/slot/2/pump', 'off', NULL)
        """
    )
    connection.commit()
    repository = Repository(connection)
    repository.migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 18
    columns = connection.execute("PRAGMA table_info(mqtt_message)").fetchall()
    nullable = next(row for row in columns if row["name"] == "slot")
    assert nullable["notnull"] == 0
    connection.execute(
        """
        INSERT INTO mqtt_message (
            received_at, prefix, slot, direction, topic, payload, object_id
        ) VALUES (2, 'watering', NULL, 0, 'watering/controller', 'board 1 firmware 8', NULL)
        """
    )
    mixed = [(row.slot, row.payload) for row in repository.mqtt_log_for_prefix("watering")]
    assert mixed == [(None, "board 1 firmware 8"), (2, "off")]
    assert [(row.slot, row.payload) for row in repository.mqtt_log("watering", 2)] == [(2, "off")]
    assert repository.mqtt_log_for_object("pump-house") == []
    connection.close()


def test_version_5_controller_gains_a_name(tmp_path) -> None:
    """An existing controller row is named with its prefix."""
    connection = connect(str(tmp_path / "v5.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (5)")
    connection.execute(
        """
        CREATE TABLE controller (
            prefix TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL
        )
        """
    )
    connection.execute("INSERT INTO controller (prefix, created_at) VALUES ('watering', 1)")
    connection.commit()
    repository = Repository(connection)
    repository.migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 18
    assert repository.controller_records() == [("watering", "watering")]
    connection.close()


def test_pump_sample_round_trips_and_an_empty_slot_clears_it(tmp_path) -> None:
    """The latest now, cycle, and totals survive a reload until the slot is empty."""
    connection = connect(str(tmp_path / "sample.sqlite"))
    repository = Repository(connection)
    assert repository.migrate() == 18
    assert repository.add_controller("watering", _T0)
    repository.save_pump_sample("watering", 1, "now", "held 0 1 0 12000 4000 0", _T0)
    repository.save_pump_sample("watering", 1, "totals", "1 2 3 4 5 6", _T0)
    stored = repository.load_pump_samples()
    assert len(stored) == 1
    assert stored[0].now_payload == "held 0 1 0 12000 4000 0"
    assert stored[0].cycle_payload is None
    assert stored[0].totals_payload == "1 2 3 4 5 6"
    repository.save_pump_sample("watering", 1, "now", "running 0 1 1 12000 4000 9", _T0)
    replaced = repository.load_pump_samples()[0]
    assert replaced.now_payload == "running 0 1 1 12000 4000 9"
    assert replaced.totals_payload == "1 2 3 4 5 6"
    repository.forget_slot("watering", 1)
    assert repository.load_pump_samples() == []
    connection.close()


def test_solenoid_sample_round_trips_and_leaves_with_the_slot(tmp_path) -> None:
    """The latest cycle and totals survive a reload until the module changes."""
    connection = connect(str(tmp_path / "solenoid-sample.sqlite"))
    repository = Repository(connection)
    assert repository.migrate() == 18
    assert repository.add_controller("watering", _T0)
    repository.save_solenoid_sample("watering", 1, 2, "cycle", "live 120 4 1 80 160 40 12", _T0)
    repository.save_solenoid_sample("watering", 1, 2, "totals", "3 120 2 40 110", _T0)
    stored = repository.load_solenoid_samples()
    assert len(stored) == 1
    assert stored[0].channel == 2
    assert stored[0].cycle_payload == "live 120 4 1 80 160 40 12"
    assert stored[0].totals_payload == "3 120 2 40 110"
    repository.save_solenoid_sample("watering", 1, 2, "cycle", "closed 1 1 1 1 1 1 1", _T0)
    replaced = repository.load_solenoid_samples()[0]
    assert replaced.cycle_payload == "closed 1 1 1 1 1 1 1"
    assert replaced.totals_payload == "3 120 2 40 110"
    repository.forget_other_module("watering", 1, "pump")
    assert repository.load_solenoid_samples() == []
    repository.save_solenoid_sample("watering", 1, 2, "totals", "1 2 3 4 5", _T0)
    repository.forget_slot("watering", 1)
    assert repository.load_solenoid_samples() == []
    connection.close()


def test_version_17_gains_solenoid_samples_and_the_fault_word(tmp_path) -> None:
    """A version 17 file gains the sample table and solenoid state id 5."""
    connection = connect(str(tmp_path / "v17.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (17)")
    connection.execute(
        """
        CREATE TABLE controller (
            prefix TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL,
            name TEXT NOT NULL
        )
        """
    )
    connection.execute(
        "INSERT INTO controller (prefix, created_at, name) VALUES ('watering', 1, 'watering')"
    )
    connection.execute(
        """
        CREATE TABLE solenoid_state (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL
        )
        """
    )
    connection.executemany(
        "INSERT INTO solenoid_state (id, name) VALUES (?, ?)",
        ((1, "on"), (2, "off"), (3, "disconnected"), (4, "unavailable")),
    )
    connection.commit()
    assert Repository(connection).migrate() == 18
    names = {
        int(row["id"]): str(row["name"])
        for row in connection.execute("SELECT id, name FROM solenoid_state")
    }
    assert names[1] == "on"
    assert names[5] == "fault"
    tables = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    assert "solenoid_sample" in tables
    connection.close()


def test_fault_reason_round_trips_and_a_non_fault_clears_it(tmp_path) -> None:
    """A fault reason is stored with the channel and cleared when it leaves fault."""
    connection = connect(str(tmp_path / "reasons.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    assert repository.add_controller("watering", _T0)
    repository.save_channel("watering", 1, "pump", None, "fault", _T0, "slow-start")
    repository.save_channel("watering", 1, "sensor", 2, "fault", _T0)
    repository.set_fault_reasons("watering", 1, "sensor", [(2, "overcurrent"), (3, "overcurrent")])
    stored = {(row.kind, row.channel): row.fault_reason for row in repository.load_channels()}
    assert stored[("pump", None)] == "slow-start"
    assert stored[("sensor", 2)] == "overcurrent"
    repository.save_channel("watering", 1, "pump", None, "off", _T0)
    cleared = next(row for row in repository.load_channels() if row.kind == "pump")
    assert cleared.fault_reason is None
    connection.close()


def test_version_7_channel_gains_a_null_fault_reason(tmp_path) -> None:
    """An existing fault row migrates with no reason until one is published."""
    connection = connect(str(tmp_path / "v7.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (7)")
    connection.execute(
        """
        CREATE TABLE channel_cache (
            prefix TEXT NOT NULL,
            slot INTEGER NOT NULL,
            kind TEXT NOT NULL,
            channel INTEGER NOT NULL,
            payload TEXT NOT NULL,
            received_at INTEGER NOT NULL,
            PRIMARY KEY (prefix, slot, kind, channel)
        )
        """
    )
    connection.execute(
        "INSERT INTO channel_cache VALUES ('watering', 1, 'pump', 0, 'fault', 1)"
    )
    connection.commit()
    Repository(connection).migrate()
    version = connection.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 18
    row = connection.execute("SELECT fault_reason FROM channel_cache").fetchone()
    assert row is not None
    assert row["fault_reason"] is None
    connection.close()
