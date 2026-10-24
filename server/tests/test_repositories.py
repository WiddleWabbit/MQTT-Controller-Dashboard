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
