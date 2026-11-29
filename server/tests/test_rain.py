"""Rain windows and the forecast archive they read.

A day is wet at or above the site rainfall minimum. A missing total is
not wet. Yesterday comes from an older stored forecast, not from a
request for past days.
"""

import json
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from watering_dashboard.domain.desired import ChannelId
from watering_dashboard.domain.rain import RainWindowAdvisor, rain_blocks, rain_dates
from watering_dashboard.domain.schedule import (
    ObjectBinding,
    Schedule,
    Site,
    parse_schedule,
    schedule_document,
    schedule_tick,
)
from watering_dashboard.domain.weather import (
    DayPoint,
    Forecast,
    HourPoint,
    StoredWeather,
    forecast_document,
)
from watering_dashboard.persistence.database import connect
from watering_dashboard.persistence.repository import Repository

_UTC = timezone.utc
_MONDAY = datetime(2026, 9, 28, 12, 0, tzinfo=_UTC)
_ZONE = ChannelId("watering", 1, "solenoid", 1)
_LAT = -31.8893
_LON = 116.0461


def test_rain_dates_follow_the_occurrence_day() -> None:
    """Day, three days, and the week ahead are counted from the start date."""
    day = _MONDAY.date()
    assert rain_dates(day, "off") == ()
    assert rain_dates(day, "day") == (day,)
    assert rain_dates(day, "three_days") == (day - timedelta(days=1), day, day + timedelta(days=1))
    assert rain_dates(day, "week")[0] == day
    assert rain_dates(day, "week")[-1] == day + timedelta(days=6)
    assert len(rain_dates(day, "week")) == 7


def test_a_missing_total_does_not_block_and_the_threshold_does() -> None:
    """Equal to the minimum skips. Below it, or missing, still waters."""
    day = _MONDAY.date()

    def totals(found: dict[str, float | None]):
        return lambda key: found.get(key)

    assert rain_blocks("day", day, totals({}), 0.5) is False
    assert rain_blocks("day", day, totals({day.isoformat(): None}), 0.5) is False
    assert rain_blocks("day", day, totals({day.isoformat(): 0.49}), 0.5) is False
    assert rain_blocks("day", day, totals({day.isoformat(): 0.5}), 0.5) is True
    assert rain_blocks("off", day, totals({day.isoformat(): 10.0}), 0.5) is False


def test_three_days_and_the_week_use_any_wet_date() -> None:
    """One wet date in the window skips. A dry window still waters."""
    day = _MONDAY.date()
    yesterday = (day - timedelta(days=1)).isoformat()
    today = day.isoformat()
    tomorrow = (day + timedelta(days=1)).isoformat()
    later = (day + timedelta(days=6)).isoformat()

    def blocks(window: str, found: dict[str, float]) -> bool:
        return rain_blocks(window, day, lambda key: found.get(key), 0.5)

    assert blocks("three_days", {yesterday: 0.5}) is True
    assert blocks("three_days", {today: 1.0}) is True
    assert blocks("three_days", {tomorrow: 2.0}) is True
    assert blocks("three_days", {yesterday: 0.1, today: 0.0, tomorrow: 0.4}) is False
    assert blocks("three_days", {today: 0.0, tomorrow: 0.0}) is False
    assert blocks("week", {later: 0.5}) is True
    assert blocks("week", {today: 0.0, later: 0.1}) is False


def test_day_window_skips_once_and_a_later_tick_does_not_ask_again() -> None:
    """A wet day stays idle. The next tick in that window does not look again."""
    calls: list[str] = []

    def precipitation(day: str) -> float | None:
        calls.append(day)
        return 4.5 if day == "2026-09-28" else None

    advisor = RainWindowAdvisor(Site("UTC", _LAT, _LON, weather_rain_mm=0.5), precipitation)
    schedule = _schedule(rain_window="day")
    first = _tick(schedule, _MONDAY, advisor)
    assert first.runtime["morning"].phase == "idle"
    assert first.runtime["morning"].occurrence_start == _MONDAY
    assert calls == ["2026-09-28"]
    second = _tick(schedule, _MONDAY + timedelta(minutes=5), advisor, first.runtime)
    assert second.runtime["morning"].phase == "idle"
    assert calls == ["2026-09-28"]


def test_off_still_starts_and_a_dry_day_starts() -> None:
    """Water anyway ignores a wet day. A dry day opens the valves."""
    wet = RainWindowAdvisor(Site("UTC", weather_rain_mm=0.5), lambda _day: 9.0)
    started = _tick(_schedule(rain_window="off"), _MONDAY, wet)
    assert started.runtime["morning"].phase == "starting"
    dry = RainWindowAdvisor(Site("UTC", weather_rain_mm=0.5), lambda _day: 0.1)
    assert _tick(_schedule(rain_window="day"), _MONDAY, dry).runtime["morning"].phase == "starting"


def test_the_rain_day_is_the_occurrence_start_not_the_later_tick() -> None:
    """A run that crosses midnight still uses the day it started."""
    schedule = _schedule(start_minute=23 * 60, duration_seconds=4 * 60 * 60, rain_window="day")
    later = datetime(2026, 9, 29, 1, 0, tzinfo=_UTC)
    wet_next = RainWindowAdvisor(
        Site("UTC", weather_rain_mm=0.5),
        lambda day: 3.0 if day == "2026-09-29" else 0.0,
    )
    assert _tick(schedule, later, wet_next).runtime["morning"].phase == "starting"
    wet_start = RainWindowAdvisor(
        Site("UTC", weather_rain_mm=0.5),
        lambda day: 3.0 if day == "2026-09-28" else 0.0,
    )
    assert _tick(schedule, later, wet_start).runtime["morning"].phase == "idle"


def test_parse_schedule_stores_the_rain_window() -> None:
    """An omitted window waters anyway. An unknown window is rejected."""
    body = {
        "name": "Morning",
        "enabled": True,
        "days": [0],
        "start_minute": 360,
        "duration_seconds": 900,
        "zone_ids": ["z1"],
        "pump_id": "p1",
        "colour": "royal",
    }
    assert parse_schedule(body, schedule_id="morning").rain_window == "off"
    stored = parse_schedule({**body, "rain_window": "three_days"}, schedule_id="morning")
    assert stored.rain_window == "three_days"
    assert schedule_document(stored, None, _MONDAY, ZoneInfo("UTC"))["rain_window"] == "three_days"
    with pytest.raises(ValueError):
        parse_schedule({**body, "rain_window": "month"}, schedule_id="morning")


def test_a_second_forecast_is_kept_and_the_newest_total_is_used(tmp_path) -> None:
    """The later fetch wins for a date, and the earlier forecast stays."""
    connection = connect(str(tmp_path / "forecast.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    early = datetime(2026, 9, 27, 6, 0, tzinfo=_UTC)
    late = datetime(2026, 9, 28, 6, 0, tzinfo=_UTC)
    repository.save_weather(_stored(early, "2026-09-28", 5.0))
    repository.save_weather(_stored(late, "2026-09-28", 0.2, also=("2026-09-29", 0.0)))
    assert connection.execute("SELECT COUNT(*) AS n FROM forecast").fetchone()["n"] == 2
    assert repository.precipitation_on(_LAT, _LON, "UTC", "2026-09-28") == 0.2
    loaded = repository.load_weather()
    assert loaded is not None
    assert loaded.fetched_at == late
    assert loaded.forecast.daily[0].precipitation_mm == 0.2
    older = connection.execute(
        """
        SELECT d.precipitation_mm
        FROM forecast_day d
        JOIN forecast f ON f.id = d.forecast_id
        WHERE d.date = '2026-09-28'
        ORDER BY f.fetched_at
        """
    ).fetchall()
    assert [float(row["precipitation_mm"]) for row in older] == [5.0, 0.2]
    assert repository.precipitation_on(1.0, 2.0, "UTC", "2026-09-28") is None
    assert repository.precipitation_on(_LAT, _LON, "UTC", "2026-09-27") is None
    connection.close()


def test_a_null_on_the_newest_forecast_does_not_reuse_the_older_total(tmp_path) -> None:
    """The newest row that contains the date supplies the total, even when it is missing."""
    connection = connect(str(tmp_path / "null.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    repository.save_weather(_stored(datetime(2026, 9, 27, 6, 0, tzinfo=_UTC), "2026-09-28", 5.0))
    repository.save_weather(_stored(datetime(2026, 9, 28, 6, 0, tzinfo=_UTC), "2026-09-28", None))
    assert repository.precipitation_on(_LAT, _LON, "UTC", "2026-09-28") is None
    connection.close()


def test_forecasts_older_than_history_are_removed_with_their_rows(tmp_path) -> None:
    """A forecast accepted before the cutoff goes, including its day and hour."""
    connection = connect(str(tmp_path / "keep.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    old = datetime(2020, 1, 1, tzinfo=_UTC)
    kept = datetime(2026, 9, 28, tzinfo=_UTC)
    repository.save_weather(_stored(old, "2020-01-01", 2.0))
    repository.save_weather(_stored(kept, "2026-09-28", 0.0))
    assert repository.delete_forecasts_before(datetime(2024, 1, 1, tzinfo=_UTC)) == 1
    assert connection.execute("SELECT COUNT(*) AS n FROM forecast").fetchone()["n"] == 1
    assert connection.execute("SELECT COUNT(*) AS n FROM forecast_day").fetchone()["n"] == 1
    assert connection.execute("SELECT COUNT(*) AS n FROM forecast_hour").fetchone()["n"] == 1
    assert repository.precipitation_on(_LAT, _LON, "UTC", "2020-01-01") is None
    assert repository.precipitation_on(_LAT, _LON, "UTC", "2026-09-28") == 0.0
    connection.close()


def test_version_14_weather_row_becomes_the_first_forecast(tmp_path) -> None:
    """The single weather document is copied, then that table is dropped."""
    connection = connect(str(tmp_path / "v14.sqlite"))
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version (version) VALUES (14)")
    connection.execute(
        """
        CREATE TABLE weather (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            fetched_at INTEGER NOT NULL,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            timezone TEXT NOT NULL,
            document TEXT NOT NULL
        )
        """
    )
    forecast = Forecast(
        (HourPoint("2026-09-27T10:00", 20.0, 1.0, 61, 80.0),),
        (DayPoint("2026-09-27", 22.0, 10.0, 61, 3.0),),
    )
    fetched = datetime(2026, 9, 27, 2, 0, tzinfo=_UTC)
    connection.execute(
        """
        INSERT INTO weather (id, fetched_at, latitude, longitude, timezone, document)
        VALUES (1, ?, ?, ?, 'UTC', ?)
        """,
        (int(fetched.timestamp() * 1000), _LAT, _LON, json.dumps(forecast_document(forecast))),
    )
    connection.commit()
    repository = Repository(connection)
    assert repository.migrate() == 17
    loaded = repository.load_weather()
    assert loaded is not None
    assert loaded.forecast.daily[0].precipitation_mm == 3.0
    assert loaded.forecast.hourly[0].cloud_cover == 80.0
    names = {
        str(row[0])
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    assert "weather" not in names
    assert repository.precipitation_on(_LAT, _LON, "UTC", "2026-09-27") == 3.0
    connection.close()


def _schedule(**overrides: object) -> Schedule:
    """Return a Monday noon run.

    Args:
        overrides: Fields to replace.

    Returns:
        A schedule on zone ``z1``.
    """
    values: dict[str, object] = {
        "id": "morning",
        "name": "Morning",
        "enabled": True,
        "days": frozenset({0}),
        "start_minute": 12 * 60,
        "duration_seconds": 600,
        "zone_ids": ("z1",),
        "pump_id": "p1",
    }
    values.update(overrides)
    return Schedule(**values)  # type: ignore[arg-type]


def _tick(schedule: Schedule, at: datetime, advisor: RainWindowAdvisor, runtime: dict | None = None):
    """Advance one schedule with the rain advisor.

    Args:
        schedule: Stored schedule.
        at: Timezone-aware UTC instant.
        advisor: Rain window under test.
        runtime: Phase before the tick. None is idle.

    Returns:
        The tick result.
    """
    return schedule_tick(
        [schedule],
        {} if runtime is None else runtime,
        {},
        set(),
        {},
        {"z1": ObjectBinding(_ZONE)},
        ZoneInfo("UTC"),
        advisor,
        at,
    )


def _stored(
    fetched_at: datetime,
    day: str,
    precipitation: float | None,
    also: tuple[str, float] | None = None,
) -> StoredWeather:
    """One forecast that contains ``day``.

    Args:
        fetched_at: When the forecast was accepted.
        day: Local date.
        precipitation: Daily millimetres. None was never supplied.
        also: An extra dry-or-wet day on the same forecast.

    Returns:
        A stored forecast for the fixture place.
    """
    days = [DayPoint(day, 20.0, 10.0, 61, precipitation)]
    hours = [HourPoint(f"{day}T06:00", 18.0, precipitation, 61, 40.0)]
    if also is not None:
        days.append(DayPoint(also[0], 20.0, 10.0, 0, also[1]))
    return StoredWeather(fetched_at, _LAT, _LON, "UTC", Forecast(tuple(hours), tuple(days)))
