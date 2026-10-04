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
