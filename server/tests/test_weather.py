"""Forecast merge, the current hour, and when a fetch is due.

Open-Meteo sends precipitation as a number. ``0`` and ``0.0`` are supplied
readings, including a dry hour. ``null``, a missing series, and a failed
call are not readings, so they leave the stored value in place.
"""

from datetime import datetime, timedelta, timezone

import pytest

from watering_dashboard.domain.schedule import Site, parse_site
from watering_dashboard.domain.weather import (
    DayPoint,
    Forecast,
    HourPoint,
    StoredWeather,
    build_weather_report,
    current_hour,
    fetch_due,
    grade_for_code,
    merge_forecast,
    view_weather,
)


_AT = datetime(2026, 11, 18, 6, 30, tzinfo=timezone.utc)


def _hour(
    time: str,
    *,
    temperature_c: float | None = 20.0,
    precipitation_mm: float | None = 1.2,
    weather_code: int | None = 61,
    cloud_cover: float | None = 80.0,
) -> HourPoint:
    """One stored hour.

    Args:
        time: Local hour start, without an offset.
        temperature_c: Celsius, or None when never supplied.
        precipitation_mm: Millimetres, or None when never supplied.
        weather_code: WMO code, or None when never supplied.
        cloud_cover: Percent, or None when never supplied.

    Returns:
        The hour.
    """
    return HourPoint(time, temperature_c, precipitation_mm, weather_code, cloud_cover)


def _stored(forecast: Forecast, *, fetched_at: datetime | None = None) -> StoredWeather:
    """A forecast fetched for the sample place.

    Args:
        forecast: Hours and days.
        fetched_at: When it was accepted. Defaults to one hour before ``_AT``.

    Returns:
        The stored row.
    """
    return StoredWeather(
        fetched_at if fetched_at is not None else _AT - timedelta(hours=1),
        -31.8893,
        116.0461,
        "Asia/Singapore",
        forecast,
    )


def _payload(**overrides: object) -> dict[str, object]:
    """An Open-Meteo body for one dry hour and one dry day.

    Precipitation is ``0.0`` and the weather code is ``0``, which is the
    shape a dry hour uses. Keys in ``overrides`` replace the top-level
    fields.

    Args:
        overrides: Top-level fields to replace.

    Returns:
        The JSON object.
    """
    body: dict[str, object] = {
        "latitude": -31.875,
        "longitude": 116.0,
        "timezone": "Asia/Singapore",
        "hourly_units": {"precipitation": "mm", "weather_code": "wmo code"},
        "hourly": {
            "time": ["2026-11-18T14:00"],
            "temperature_2m": [22.0],
            "precipitation": [0.0],
            "weather_code": [0],
            "cloud_cover": [0],
        },
        "daily_units": {"precipitation_sum": "mm"},
        "daily": {
            "time": ["2026-11-18"],
            "temperature_2m_max": [27.4],
            "temperature_2m_min": [13.1],
            "weather_code": [0],
            "precipitation_sum": [0.0],
        },
    }
    body.update(overrides)
    return body


def _rainy() -> Forecast:
    """One rainy hour and one rainy day.

    Returns:
        A forecast a later dry payload can update.
    """
    return Forecast(
        (_hour("2026-11-18T14:00"),),
        ((_day()),),
    )


def _day(
    date: str = "2026-11-18",
    *,
    temperature_max_c: float | None = 24.0,
    temperature_min_c: float | None = 16.0,
    weather_code: int | None = 61,
    precipitation_mm: float | None = 4.5,
):
    """One stored day.

    Args:
        date: Local date.
        temperature_max_c: Celsius, or None when never supplied.
        temperature_min_c: Celsius, or None when never supplied.
        weather_code: WMO code, or None when never supplied.
        precipitation_mm: Millimetres, or None when never supplied.

    Returns:
        The day.
    """
    return DayPoint(date, temperature_max_c, temperature_min_c, weather_code, precipitation_mm)


def test_a_dry_open_meteo_body_stores_zero_millimetres_and_clear() -> None:
    """Numeric 0 and 0.0 are supplied, including weather code 0."""
    merged, accepted = merge_forecast(None, _payload())
    assert accepted is True
    assert merged is not None
    hour = merged.hourly[0]
    assert hour.precipitation_mm == 0.0
    assert hour.weather_code == 0
    assert hour.cloud_cover == 0.0
    assert hour.temperature_c == 22.0
    assert merged.daily[0].precipitation_mm == 0.0
    assert grade_for_code(0) == "clear"


def test_integer_zero_precipitation_is_supplied() -> None:
    """A JSON 0, not only 0.0, replaces a stored rainfall total."""
    body = _payload()
    hourly = dict(body["hourly"])  # type: ignore[arg-type]
    hourly["precipitation"] = [0]
    daily = dict(body["daily"])  # type: ignore[arg-type]
    daily["precipitation_sum"] = [0]
    merged, accepted = merge_forecast(_rainy(), {**body, "hourly": hourly, "daily": daily})
    assert accepted is True
    assert merged is not None
    assert merged.hourly[0].precipitation_mm == 0.0
    assert merged.daily[0].precipitation_mm == 0.0
    assert merged.hourly[0].weather_code == 0


def test_rain_going_to_none_replaces_the_stored_hour() -> None:
    """A complete dry hour replaces rain, and the grade follows the code."""
    merged, accepted = merge_forecast(_rainy(), _payload())
    assert accepted is True
    assert merged is not None
    assert merged.hourly[0].precipitation_mm == 0.0
    assert grade_for_code(merged.hourly[0].weather_code or 0) == "clear"
    stored = _stored(merged)
    site = Site("Asia/Singapore", -31.8893, 116.0461, weather_shown=True)
    assert view_weather(site, stored, _AT)["grade"] == "clear"
    assert view_weather(site, stored, _AT)["precipitation_mm"] == 0.0


def test_a_null_or_missing_value_keeps_the_stored_reading() -> None:
    """Null, a short series, and a missing series do not clear a stored number."""
    body = _payload()
    hourly = {
        "time": ["2026-11-18T14:00", "2026-11-18T15:00"],
        "temperature_2m": [23.5, None],
        "precipitation": [None],
        "weather_code": [2, 3],
    }
    merged, accepted = merge_forecast(_rainy(), {**body, "hourly": hourly, "daily": {"time": []}})
    assert accepted is True
    assert merged is not None
    hour = merged.hourly[0]
    assert hour.temperature_c == 23.5
    assert hour.precipitation_mm == 1.2
    assert hour.weather_code == 2
    assert hour.cloud_cover == 80.0
    later = merged.hourly[1]
    assert later.temperature_c is None
    assert later.precipitation_mm is None
    assert later.weather_code == 3
    assert merged.daily[0].precipitation_mm == 4.5


def test_an_empty_or_failed_payload_does_not_replace_the_forecast() -> None:
    """Nothing supplied leaves the previous forecast object in place."""
    previous = _rainy()
    for payload in (
        None,
        "",
        [],
        {"error": True, "reason": "not found"},
        {"hourly": {"time": []}, "daily": {"time": []}},
        {"hourly": {"time": ["2026-11-18T14:00"], "precipitation": [None], "temperature_2m": [None]}},
        {"hourly": "nope"},
    ):
        merged, accepted = merge_forecast(previous, payload)
        assert accepted is False
        assert merged is previous


def test_the_first_payload_with_no_numbers_stores_nothing() -> None:
    """A body of nulls does not create an empty forecast."""
    merged, accepted = merge_forecast(
        None,
        {"hourly": {"time": ["2026-11-18T14:00"], "precipitation": [None]}, "daily": {"time": ["2026-11-18"]}},
    )
    assert accepted is False
    assert merged is None


def test_grades_follow_the_wmo_code() -> None:
    """Clear, cloud, fog, rain, storm, and an unknown code."""
    assert grade_for_code(1) == "clear"
    assert grade_for_code(3) == "cloud"
    assert grade_for_code(45) == "fog"
    assert grade_for_code(63) == "rain"
    assert grade_for_code(71) == "rain"
    assert grade_for_code(65) == "storm"
    assert grade_for_code(95) == "storm"
    assert grade_for_code(999) == "clear"


def test_current_hour_is_the_latest_start_at_or_before_now() -> None:
    """14:30 local uses the 14:00 slot. A time before the first slot matches nothing."""
    forecast = Forecast(
        (
            _hour("2026-11-18T13:00", weather_code=1, precipitation_mm=0.0),
            _hour("2026-11-18T14:00", weather_code=61, precipitation_mm=2.0),
            _hour("2026-11-18T15:00", weather_code=0, precipitation_mm=0.0),
        ),
        (),
    )
    at = datetime(2026, 11, 18, 6, 30, tzinfo=timezone.utc)
    assert current_hour(forecast, at, "Asia/Singapore").weather_code == 61
    earlier = datetime(2026, 11, 18, 4, 0, tzinfo=timezone.utc)
    assert current_hour(forecast, earlier, "Asia/Singapore") is None
    with pytest.raises(ValueError):
        current_hour(forecast, datetime(2026, 11, 18, 6, 30), "Asia/Singapore")


def test_fetch_is_due_for_a_missing_stale_or_moved_forecast_only() -> None:
    """Off, no coordinates, a fresh row, and a recent failure do not call."""
    fresh = _AT - timedelta(hours=1)
    assert fetch_due(
        enabled=True,
        latitude=-31.8893,
        longitude=116.0461,
        timezone_name="Asia/Singapore",
        stored_latitude=None,
        stored_longitude=None,
        stored_timezone=None,
        fetched_at=None,
        last_failure=None,
        now=_AT,
        interval_hours=6,
    )
    assert not fetch_due(
        enabled=False,
        latitude=-31.8893,
        longitude=116.0461,
        timezone_name="Asia/Singapore",
        stored_latitude=None,
        stored_longitude=None,
        stored_timezone=None,
        fetched_at=None,
        last_failure=None,
        now=_AT,
        interval_hours=6,
    )
    assert not fetch_due(
        enabled=True,
        latitude=None,
        longitude=None,
        timezone_name="Asia/Singapore",
        stored_latitude=-31.8893,
        stored_longitude=116.0461,
        stored_timezone="Asia/Singapore",
        fetched_at=fresh,
        last_failure=None,
        now=_AT,
        interval_hours=6,
    )
    assert not fetch_due(
        enabled=True,
        latitude=-31.8893,
        longitude=116.0461,
        timezone_name="Asia/Singapore",
        stored_latitude=-31.8893,
        stored_longitude=116.0461,
        stored_timezone="Asia/Singapore",
        fetched_at=fresh,
        last_failure=None,
        now=_AT,
        interval_hours=6,
    )
    assert fetch_due(
        enabled=True,
        latitude=-31.8893,
        longitude=116.0461,
        timezone_name="Asia/Singapore",
        stored_latitude=-31.8893,
        stored_longitude=116.0461,
        stored_timezone="Asia/Singapore",
        fetched_at=_AT - timedelta(hours=6),
        last_failure=None,
        now=_AT,
        interval_hours=6,
    )
    assert fetch_due(
        enabled=True,
        latitude=-31.9,
        longitude=116.0461,
        timezone_name="Asia/Singapore",
        stored_latitude=-31.8893,
        stored_longitude=116.0461,
        stored_timezone="Asia/Singapore",
        fetched_at=fresh,
        last_failure=None,
        now=_AT,
        interval_hours=6,
    )
    assert not fetch_due(
        enabled=True,
        latitude=-31.8893,
        longitude=116.0461,
        timezone_name="Australia/Perth",
        stored_latitude=-31.8893,
        stored_longitude=116.0461,
        stored_timezone="Asia/Singapore",
        fetched_at=fresh,
        last_failure=_AT - timedelta(minutes=5),
        now=_AT,
        interval_hours=6,
    )


def test_view_hides_weather_when_display_is_off_or_the_place_differs() -> None:
    """The yard stays clear until this place has an accepted current hour."""
    stored = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=61, precipitation_mm=2.0),), ()))
    hidden = Site("Asia/Singapore", -31.8893, 116.0461, weather_shown=False)
    assert view_weather(hidden, stored, _AT) is None
    elsewhere = Site("Asia/Singapore", -33.5, 151.25, weather_shown=True)
    assert view_weather(elsewhere, stored, _AT) is None
    shown = Site("Asia/Singapore", -31.8893, 116.0461, weather_shown=True)
    assert view_weather(shown, stored, _AT)["grade"] == "rain"


def test_view_weather_holds_rain_until_the_hour_meets_the_minimum() -> None:
    """Rain and storm need the site's millimetres. The report keeps the code."""
    place = Site("Asia/Singapore", -31.8893, 116.0461, weather_shown=True)
    light = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=61, precipitation_mm=0.4),), ()))
    shown = view_weather(place, light, _AT)
    assert shown is not None
    assert shown["grade"] == "cloud"
    assert shown["precipitation_mm"] == 0.4
    assert shown["weather_code"] == 61
    report = build_weather_report(place, light, _AT)
    assert report.now is not None
    assert report.now.grade == "rain"
    enough = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=61, precipitation_mm=0.5),), ()))
    assert view_weather(place, enough, _AT)["grade"] == "rain"
    missing = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=65, precipitation_mm=None),), ()))
    assert view_weather(place, missing, _AT)["grade"] == "cloud"
    storm = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=95, precipitation_mm=0.4),), ()))
    assert view_weather(place, storm, _AT)["grade"] == "cloud"
    heavy = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=95, precipitation_mm=0.5),), ()))
    assert view_weather(place, heavy, _AT)["grade"] == "storm"
    clear = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=0, precipitation_mm=2.0),), ()))
    assert view_weather(place, clear, _AT)["grade"] == "clear"
    strict = Site("Asia/Singapore", -31.8893, 116.0461, weather_shown=True, weather_rain_mm=2)
    held = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=61, precipitation_mm=1.2),), ()))
    assert view_weather(strict, held, _AT)["grade"] == "cloud"
    open_gate = Site("Asia/Singapore", -31.8893, 116.0461, weather_shown=True, weather_rain_mm=0)
    dry_code = _stored(Forecast((_hour("2026-11-18T14:00", weather_code=61, precipitation_mm=0.0),), ()))
    assert view_weather(open_gate, dry_code, _AT)["grade"] == "rain"


def test_site_weather_fields_default_merge_and_reject() -> None:
    """Display and fetch default on. Rain starts at 0.5 mm. The interval is 6, 12, or 24 hours."""
    fresh = parse_site({"timezone": "UTC", "latitude": None, "longitude": None})
    assert fresh.weather_shown is True
    assert fresh.weather_fetch is True
    assert fresh.weather_interval_hours == 6
    assert fresh.weather_rain_mm == 0.5
    previous = Site(
        "Asia/Singapore",
        -31.8893,
        116.0461,
        weather_shown=False,
        weather_fetch=False,
        weather_interval_hours=24,
        weather_rain_mm=2,
    )
    merged = parse_site({"timezone": "UTC", "latitude": None, "longitude": None}, previous)
    assert merged.weather_shown is False
    assert merged.weather_fetch is False
    assert merged.weather_interval_hours == 24
    assert merged.weather_rain_mm == 2
    body = {"timezone": "UTC", "latitude": None, "longitude": None}
    with pytest.raises(ValueError):
        parse_site({**body, "weather_interval_hours": 5})
    with pytest.raises(ValueError):
        parse_site({**body, "weather_shown": "yes"})
    with pytest.raises(ValueError):
        parse_site({**body, "weather_fetch": 1})
    with pytest.raises(ValueError):
        parse_site({**body, "weather_rain_mm": True})
    with pytest.raises(ValueError):
        parse_site({**body, "weather_rain_mm": -0.1})
    with pytest.raises(ValueError):
        parse_site({**body, "weather_rain_mm": 50.1})
    with pytest.raises(ValueError):
        parse_site({**body, "weather_rain_mm": "0.5"})
    assert parse_site({**body, "weather_rain_mm": 0}).weather_rain_mm == 0.0
    assert parse_site({**body, "weather_rain_mm": 1}).weather_rain_mm == 1.0
    assert parse_site({**body, "weather_rain_mm": 50}).weather_rain_mm == 50.0


class _Clock:
    """Manual clock."""

    def __init__(self, instant: datetime) -> None:
        """Start at one instant.

        Args:
            instant: The first reading.
        """
        self.instant = instant

    def now(self) -> datetime:
        """Return the pinned instant.

        Returns:
            The test time.
        """
        return self.instant


class _Source:
    """Forecast client that returns a scripted body."""

    def __init__(self, payload: object) -> None:
        """Store the next body.

        Args:
            payload: JSON value returned by the next call.
        """
        self.payload = payload
        self.calls: list[tuple[float, float, str]] = []

    def fetch(self, latitude: float, longitude: float, timezone_name: str) -> object:
        """Record one request and return the scripted body.

        Args:
            latitude: Requested latitude.
            longitude: Requested longitude.
            timezone_name: Requested time zone.

        Returns:
            The scripted body, with no failure reason.
        """
        from watering_dashboard.weather_client import ForecastReply

        self.calls.append((latitude, longitude, timezone_name))
        return ForecastReply(self.payload, None)


class _FastHasher:
    """Stand-in hasher so the weather tests do not run argon2."""

    def hash(self, password: str) -> str:
        """Store the password with a prefix.

        Args:
            password: Operator password.

        Returns:
            A reversible stand-in hash.
        """
        return f"fast:{password}"

    def verify(self, stored: str, password: str) -> bool:
        """Compare a stand-in hash.

        Args:
            stored: Value from ``hash``.
            password: Presented password.

        Returns:
            True when the password matches.
        """
        return stored == f"fast:{password}"


def _rain_body() -> dict[str, object]:
    """The sample hour with rain instead of a dry reading.

    Returns:
        An Open-Meteo object whose precipitation and code say rain.
    """
    body = _payload()
    hourly = dict(body["hourly"])  # type: ignore[arg-type]
    hourly["precipitation"] = [1.2]
    hourly["weather_code"] = [61]
    daily = dict(body["daily"])  # type: ignore[arg-type]
    daily["precipitation_sum"] = [4.5]
    daily["weather_code"] = [61]
    return {**body, "hourly": hourly, "daily": daily}


def _on_loop(app: object, function: object) -> None:
    """Run one callable on the application thread.

    Args:
        app: Application whose lifespan stored ``loop``.
        function: Callable with no arguments.
    """
    import asyncio

    future = asyncio.run_coroutine_threadsafe(
        _await(function),
        app.state.loop,  # type: ignore[attr-defined]
    )
    future.result()


async def _await(function: object) -> None:
    """Call a synchronous function.

    Args:
        function: Callable with no arguments.
    """
    function()  # type: ignore[operator]


def test_a_failed_call_records_why_and_a_reading_clears_it() -> None:
    """A timeout keeps the stored hour and names the reason. A later reading clears it."""
    from watering_dashboard.weather_client import ForecastReply
    from watering_dashboard.weather_refresh import refresh_weather

    site = Site("Asia/Singapore", -31.8893, 116.0461)
    stored = StoredWeather(
        _AT,
        -31.8893,
        116.0461,
        "Asia/Singapore",
        Forecast((_hour("2026-11-18T14:00", precipitation_mm=0.0, weather_code=0),), ()),
    )

    class _Script:
        def __init__(self, reply: ForecastReply) -> None:
            self.reply = reply

        def fetch(self, latitude: float, longitude: float, timezone_name: str) -> ForecastReply:
            return self.reply

    failed = refresh_weather(
        site,
        stored,
        _AT + timedelta(hours=6),
        _Script(ForecastReply(None, "Timed out")),
        None,
        None,
    )
    assert failed.changed is False
    assert failed.stored is stored
    assert failed.last_failure == _AT + timedelta(hours=6)
    assert failed.failure_reason == "Timed out"
    waiting = refresh_weather(
        site,
        stored,
        _AT + timedelta(hours=6, minutes=10),
        _Script(ForecastReply({"error": True}, None)),
        failed.last_failure,
        failed.failure_reason,
    )
    assert waiting.last_failure == failed.last_failure
    assert waiting.failure_reason == "Timed out"
    accepted = refresh_weather(
        site,
        stored,
        _AT + timedelta(hours=7),
        _Script(ForecastReply(_payload(), None)),
        failed.last_failure,
        failed.failure_reason,
    )
    assert accepted.changed is True
    assert accepted.last_failure is None
    assert accepted.failure_reason is None
    assert accepted.stored is not None
    assert accepted.stored.forecast.hourly[0].precipitation_mm == 0.0


def test_open_meteo_client_names_why_a_call_failed() -> None:
    """Each kind of failed reply becomes one short sentence."""
    from io import BytesIO
    from urllib.error import HTTPError, URLError

    from watering_dashboard.weather_client import OpenMeteoClient

    class _Body:
        def __init__(self, raw: bytes, status: int = 200) -> None:
            self._raw = raw
            self.status = status

        def read(self) -> bytes:
            return self._raw

        def __enter__(self) -> "_Body":
            return self

        def __exit__(self, *_args: object) -> bool:
            return False

    def fetch(opener: object) -> str | None:
        reply = OpenMeteoClient(opener).fetch(-31.8893, 116.0461, "Australia/Perth")  # type: ignore[arg-type]
        assert reply.body is None
        return reply.reason

    assert fetch(lambda request, timeout: (_ for _ in ()).throw(TimeoutError("slow"))) == "Timed out"
    assert fetch(lambda request, timeout: (_ for _ in ()).throw(URLError(TimeoutError()))) == "Timed out"
    assert fetch(lambda request, timeout: (_ for _ in ()).throw(URLError("The handshake operation timed out"))) == "Timed out"
    assert fetch(lambda request, timeout: (_ for _ in ()).throw(URLError("down"))) == "Could not connect"
    refused = HTTPError("https://api.open-meteo.com/v1/forecast", 503, "unavailable", {}, BytesIO(b""))
    assert fetch(lambda request, timeout: (_ for _ in ()).throw(refused)) == "Open-Meteo returned HTTP 503"
    explained = HTTPError(
        "https://api.open-meteo.com/v1/forecast",
        400,
        "bad",
        {},
        BytesIO(b'{"error": true, "reason": "Latitude must be between -90 and 90"}'),
    )
    assert fetch(lambda request, timeout: (_ for _ in ()).throw(explained)) == "Latitude must be between -90 and 90"
    assert fetch(lambda request, timeout: _Body(b"not-json")) == "The reply was not JSON"
    assert fetch(lambda request, timeout: _Body(b'{"error": true}')) == "Open-Meteo rejected the request."
    long_reason = "x" * 200
    shortened = fetch(lambda request, timeout: _Body(f'{{"error": true, "reason": "{long_reason}"}}'.encode()))
    assert shortened is not None
    assert shortened.startswith("x" * 40)
    assert len(shortened) <= 120
    assert fetch(lambda request, timeout: _Body(b"", status=404)) == "Open-Meteo returned HTTP 404"


def test_open_meteo_client_requests_the_sample_variables() -> None:
    """The URL carries the household variables, and a failure supplies nothing."""
    from urllib.error import URLError

    from watering_dashboard.weather_client import OpenMeteoClient

    class _Body:
        def __init__(self, raw: bytes) -> None:
            self._raw = raw

        def read(self) -> bytes:
            return self._raw

        def __enter__(self) -> "_Body":
            return self

        def __exit__(self, *_args: object) -> bool:
            return False

    seen: dict[str, object] = {}

    def opener(request: object, timeout: float) -> _Body:
        seen["url"] = request.full_url  # type: ignore[attr-defined]
        seen["agent"] = request.get_header("User-agent")  # type: ignore[attr-defined]
        seen["timeout"] = timeout
        return _Body(b'{"hourly": {"time": ["2026-11-18T14:00"], "precipitation": [0.0]}}')

    client = OpenMeteoClient(opener)
    reply = client.fetch(-31.8893, 116.0461, "Asia/Singapore")
    assert reply.body == {"hourly": {"time": ["2026-11-18T14:00"], "precipitation": [0.0]}}
    assert reply.reason is None
    url = str(seen["url"])
    assert "latitude=-31.8893" in url
    assert "longitude=116.0461" in url
    assert "precipitation_sum" in url
    assert "cloud_cover" in url
    assert "timezone=Asia%2FSingapore" in url
    assert "past_days" not in url
    assert seen["agent"] == "watering-dashboard/0.1 (household forecast cache)"
    assert seen["timeout"] == 10

    def fail(request: object, timeout: float) -> _Body:
        raise URLError("down")

    down = OpenMeteoClient(fail).fetch(-31.8893, 116.0461, "Asia/Singapore")
    assert down.body is None
    assert down.reason == "Could not connect"
    garbled = OpenMeteoClient(lambda request, timeout: _Body(b"not-json")).fetch(0, 0, "UTC")
    assert garbled.body is None
    assert garbled.reason == "The reply was not JSON"


def test_zero_millimetres_round_trip_and_version_9_gains_the_switches(tmp_path) -> None:
    """A dry hour survives SQLite, and a version 9 file fetches every 6 hours."""
    import sqlite3

    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    connection = connect(str(tmp_path / "weather.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    merged, accepted = merge_forecast(None, _payload())
    assert accepted is True and merged is not None
    repository.save_weather(StoredWeather(_AT, -31.8893, 116.0461, "Asia/Singapore", merged))
    loaded = repository.load_weather()
    assert loaded is not None
    assert loaded.forecast.hourly[0].precipitation_mm == 0.0
    assert loaded.forecast.hourly[0].weather_code == 0
    assert loaded.forecast.daily[0].precipitation_mm == 0.0
    connection.close()

    older = sqlite3.connect(tmp_path / "v9.sqlite")
    older.row_factory = sqlite3.Row
    older.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    older.execute("INSERT INTO schema_version (version) VALUES (9)")
    older.execute(
        """
        CREATE TABLE site (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            timezone TEXT NOT NULL,
            latitude REAL,
            longitude REAL,
            pump_repeat_seconds INTEGER NOT NULL DEFAULT 60,
            pump_repeat_off INTEGER NOT NULL DEFAULT 1,
            solenoid_repeat_seconds INTEGER NOT NULL DEFAULT 60,
            solenoid_repeat_off INTEGER NOT NULL DEFAULT 1,
            override_seconds INTEGER
        )
        """
    )
    older.execute(
        """
        INSERT INTO site (
            id, timezone, latitude, longitude, override_seconds
        ) VALUES (1, 'Asia/Singapore', -31.8893, 116.0461, 7200)
        """
    )
    older.commit()
    migrated = Repository(older)
    migrated.migrate()
    version = older.execute("SELECT version FROM schema_version").fetchone()
    assert version is not None
    assert int(version["version"]) == 18
    site = migrated.load_site()
    assert site.weather_shown is True
    assert site.weather_fetch is True
    assert site.weather_interval_hours == 6
    assert site.weather_rain_mm == 0.5
    assert site.pump_repeat_seconds == 60
    assert migrated.load_weather() is None
    older.close()


def test_fetch_stores_supplied_rain_then_zero_and_keeps_both_when_the_next_body_is_empty(tmp_path) -> None:
    """A reading replaces the stored hour. A body of nulls does not."""
    from fastapi.testclient import TestClient

    from watering_dashboard.app import create_app
    from watering_dashboard.config import AppConfig

    clock = _Clock(_AT)
    source = _Source(_rain_body())
    app = create_app(
        AppConfig(
            bind="127.0.0.1",
            port=8080,
            cookie_secure=False,
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_username="dashboard",
            mqtt_password="replace-me",
            prefixes=("watering",),
            sqlite_path=str(tmp_path / "dash.sqlite"),
        ),
        clock_now=clock.now,
        start_mqtt=False,
        hasher=_FastHasher(),
        weather_client=source,
    )
    with TestClient(app) as client:
        client._transport.client = ("127.0.0.1", 50000)  # type: ignore[attr-defined]
        assert client.post("/api/setup", json={"password": "correct-horse"}).status_code == 201
        stored = client.put(
            "/api/site",
            json={
                "timezone": "Asia/Singapore",
                "latitude": -31.8893,
                "longitude": 116.0461,
                "weather_shown": True,
                "weather_fetch": True,
                "weather_interval_hours": 6,
            },
        )
        assert stored.status_code == 204
        _on_loop(app, app.state.refresh_weather)
        assert source.calls == [(-31.8893, 116.0461, "Asia/Singapore")]
        rainy = client.get("/api/live").json()["weather"]
        assert rainy["grade"] == "rain"
        assert rainy["precipitation_mm"] == 1.2
        clock.instant = _AT + timedelta(hours=6)
        source.payload = _payload()
        _on_loop(app, app.state.refresh_weather)
        assert len(source.calls) == 2
        dry = client.get("/api/live").json()["weather"]
        assert dry["grade"] == "clear"
        assert dry["precipitation_mm"] == 0.0
        assert dry["weather_code"] == 0
        clock.instant = _AT + timedelta(hours=12)
        source.payload = {
            "hourly": {
                "time": ["2026-11-18T14:00"],
                "temperature_2m": [None],
                "precipitation": [None],
                "weather_code": [None],
                "cloud_cover": [None],
            },
            "daily": {"time": ["2026-11-18"], "precipitation_sum": [None]},
        }
        _on_loop(app, app.state.refresh_weather)
        assert len(source.calls) == 3
        kept = client.get("/api/live").json()
        assert kept["weather"]["precipitation_mm"] == 0.0
        assert kept["weather"]["weather_code"] == 0
        assert kept["weather_fetched_at"] == (_AT + timedelta(hours=6)).isoformat()
        assert kept["weather_failed_at"] == (_AT + timedelta(hours=12)).isoformat()
        assert kept["weather_failure"] == "The reply had no readings"
        site_body = client.get("/api/site").json()
        assert site_body["weather_failed_at"] == kept["weather_failed_at"]
        assert site_body["weather_failure"] == "The reply had no readings"
        hidden = client.put(
            "/api/site",
            json={"timezone": "Asia/Singapore", "latitude": -31.8893, "longitude": 116.0461, "weather_shown": False},
        )
        assert hidden.status_code == 204
        assert client.get("/api/live").json()["weather"] is None
        clock.instant = _AT + timedelta(hours=20)
        paused = client.put(
            "/api/site",
            json={
                "timezone": "Asia/Singapore",
                "latitude": -31.8893,
                "longitude": 116.0461,
                "weather_shown": True,
                "weather_fetch": False,
            },
        )
        assert paused.status_code == 204
        _on_loop(app, app.state.refresh_weather)
        assert len(source.calls) == 3
        assert client.get("/api/live").json()["weather"]["grade"] == "clear"
        assert client.get("/api/site").json()["weather_failure"] == "The reply had no readings"


def _report_site(**overrides: object) -> Site:
    """The sample place, with any field replaced.

    Args:
        overrides: Site fields to replace.

    Returns:
        A site at the stored forecast's coordinates.
    """
    values: dict[str, object] = {
        "timezone": "Asia/Singapore",
        "latitude": -31.8893,
        "longitude": 116.0461,
        "weather_shown": True,
    }
    values.update(overrides)
    return Site(**values)  # type: ignore[arg-type]


def _report_forecast() -> Forecast:
    """Hours around 14:30 local, and days before, on, and after that date."""
    return Forecast(
        (
            _hour("2026-11-17T23:00", precipitation_mm=9.0, weather_code=61),
            _hour("2026-11-18T08:00", temperature_c=16.24, precipitation_mm=0.0, weather_code=2),
            _hour("2026-11-18T14:00", temperature_c=22.0, precipitation_mm=1.25, weather_code=61),
            _hour("2026-11-18T15:00", temperature_c=21.0, precipitation_mm=None, weather_code=None),
            _hour("2026-11-19T00:00", precipitation_mm=3.0, weather_code=3),
        ),
        (
            DayPoint("2026-11-17", 30.0, 15.0, 61, 12.0),
            DayPoint("2026-11-18", 27.44, 13.16, 61, 6.24),
            DayPoint("2026-11-19", 20.06, 11.0, 3, 0.0),
            DayPoint("2026-11-20", 19.0, 10.0, 0, None),
        ),
    )


def test_weather_report_keeps_today_hours_and_later_days() -> None:
    """Today's hours stay in stored order. Coming days start tomorrow."""
    report = build_weather_report(_report_site(), _stored(_report_forecast()), _AT)
    assert report.reason is None
    assert report.now is not None
    assert report.now.grade == "rain"
    assert report.now.temperature_c == 22.0
    assert report.now.precipitation_mm == 1.25
    assert [hour.time for hour in report.hours] == [
        "2026-11-18T08:00",
        "2026-11-18T14:00",
        "2026-11-18T15:00",
    ]
    assert report.hours[0].grade == "cloud"
    assert report.hours[0].temperature_c == 16.24
    assert report.hours[2].grade is None
    assert report.today is not None
    assert report.today.date == "2026-11-18"
    assert report.today.grade == "rain"
    assert report.today.temperature_max_c == 27.44
    assert report.today.precipitation_mm == 6.24
    assert [day.date for day in report.days] == ["2026-11-19", "2026-11-20"]
    assert report.days[0].precipitation_mm == 0.0
    assert report.days[1].grade == "clear"
    assert report.rain_ahead_mm == 6.24
    assert report.coming_rain_mm == 0.0
    assert report.hour_rain_mm == 1.25


def test_weather_report_sums_supplied_rain_and_skips_null() -> None:
    """Zero counts. A day or hour that was never supplied does not."""
    dry = Forecast(
        (_hour("2026-11-18T14:00", precipitation_mm=None, weather_code=1),),
        (
            DayPoint("2026-11-18", 20.0, 10.0, 1, None),
            DayPoint("2026-11-19", 20.0, 10.0, 1, None),
        ),
    )
    empty = build_weather_report(_report_site(), _stored(dry), _AT)
    assert empty.rain_ahead_mm is None
    assert empty.coming_rain_mm is None
    assert empty.hour_rain_mm is None
    zero = Forecast(
        (_hour("2026-11-18T14:00", precipitation_mm=0.0, weather_code=0),),
        (
            DayPoint("2026-11-18", 20.0, 10.0, 0, None),
            DayPoint("2026-11-19", 20.0, 10.0, 0, 0.0),
        ),
    )
    counted = build_weather_report(_report_site(), _stored(zero), _AT)
    assert counted.rain_ahead_mm == 0.0
    assert counted.coming_rain_mm == 0.0
    assert counted.hour_rain_mm == 0.0
    assert counted.today is not None
    assert counted.today.precipitation_mm is None


def test_weather_report_is_returned_while_the_yard_hour_is_hidden() -> None:
    """Hiding the yard hour leaves the stored forecast on the report."""
    hidden = _report_site(weather_shown=False)
    report = build_weather_report(hidden, _stored(_report_forecast()), _AT)
    assert view_weather(hidden, _stored(_report_forecast()), _AT) is None
    assert report.reason is None
    assert [hour.time for hour in report.hours] == [
        "2026-11-18T08:00",
        "2026-11-18T14:00",
        "2026-11-18T15:00",
    ]


def test_weather_report_leaves_now_blank_when_the_hour_has_no_code() -> None:
    """An hour without a weather code is still listed. Now stays empty."""
    forecast = Forecast(
        (_hour("2026-11-18T14:00", temperature_c=18.0, precipitation_mm=1.0, weather_code=None),),
        (),
    )
    report = build_weather_report(_report_site(), _stored(forecast), _AT)
    assert report.now is None
    assert report.hours[0].grade is None
    assert report.hours[0].temperature_c == 18.0
    assert report.today is not None
    assert report.today.date == "2026-11-18"
    assert report.today.precipitation_mm is None


def test_weather_report_is_empty_without_a_place_or_a_matching_forecast() -> None:
    """A missing place, a move, another zone, and no row each return no hours."""
    stored = _stored(_report_forecast())
    missing = build_weather_report(Site(), stored, _AT)
    assert missing.reason == "no_place"
    assert missing.now is None
    assert missing.today is None
    assert missing.hours == ()
    assert missing.days == ()
    assert missing.fetched_at is None
    moved = build_weather_report(_report_site(longitude=116.05), stored, _AT)
    assert moved.reason == "no_forecast"
    assert moved.hours == ()
    other_zone = build_weather_report(_report_site(timezone="Australia/Perth"), stored, _AT)
    assert other_zone.reason == "no_forecast"
    assert other_zone.now is None
    absent = build_weather_report(_report_site(), None, _AT)
    assert absent.reason == "no_forecast"
    assert absent.days == ()


def test_weather_report_rejects_a_naive_instant() -> None:
    """A clock value without a zone is not a report instant."""
    with pytest.raises(ValueError):
        build_weather_report(
            _report_site(),
            _stored(_report_forecast()),
            datetime(2026, 11, 18, 6, 30),
        )


def test_weather_read_reports_a_missing_place(tmp_path) -> None:
    """The read needs no session. No coordinates is an empty report."""
    from fastapi.testclient import TestClient

    from watering_dashboard.app import create_app
    from watering_dashboard.config import AppConfig

    app = create_app(
        AppConfig(
            bind="127.0.0.1",
            port=8080,
            cookie_secure=False,
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_username="dashboard",
            mqtt_password="replace-me",
            prefixes=("watering",),
            sqlite_path=str(tmp_path / "dash.sqlite"),
        ),
        clock_now=lambda: _AT,
        start_mqtt=False,
        hasher=_FastHasher(),
    )
    with TestClient(app) as client:
        body = client.get("/api/weather")
        assert body.status_code == 200, body.text
        report = body.json()
        assert report["reason"] == "no_place"
        assert report["timezone"] == "UTC"
        assert report["now"] is None
        assert report["hours"] == []
        assert report["days"] == []


def test_weather_read_returns_the_forecast_without_a_session(tmp_path) -> None:
    """A hidden yard hour is still on the report. Numbers are one decimal."""
    from fastapi.testclient import TestClient

    from watering_dashboard.app import create_app
    from watering_dashboard.config import AppConfig
    from watering_dashboard.persistence.database import connect
    from watering_dashboard.persistence.repository import Repository

    connection = connect(str(tmp_path / "dash.sqlite"))
    repository = Repository(connection)
    repository.migrate()
    repository.save_site(_report_site(weather_shown=False))
    repository.save_weather(
        _stored(
            Forecast(
                (
                    _hour("2026-11-18T08:00", temperature_c=16.24, precipitation_mm=0.0, weather_code=2),
                    _hour("2026-11-18T14:00", temperature_c=22.26, precipitation_mm=1.24, weather_code=61),
                ),
                (
                    DayPoint("2026-11-18", 27.44, 13.16, 61, 6.26),
                    DayPoint("2026-11-19", 20.0, 11.0, 3, 0.0),
                ),
            )
        )
    )
    connection.close()
    app = create_app(
        AppConfig(
            bind="127.0.0.1",
            port=8080,
            cookie_secure=False,
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_username="dashboard",
            mqtt_password="replace-me",
            prefixes=("watering",),
            sqlite_path=str(tmp_path / "dash.sqlite"),
        ),
        clock_now=lambda: _AT,
        start_mqtt=False,
        hasher=_FastHasher(),
    )
    with TestClient(app) as client:
        assert client.get("/api/live").json()["weather"] is None
        body = client.get("/api/weather")
        assert body.status_code == 200, body.text
        report = body.json()
        assert report["reason"] is None
        assert report["now"] == {"grade": "rain", "temperature_c": 22.3, "precipitation_mm": 1.2}
        assert report["today"]["temperature_max_c"] == 27.4
        assert report["today"]["temperature_min_c"] == 13.2
        assert report["today"]["precipitation_mm"] == 6.3
        assert report["hours"][0]["temperature_c"] == 16.2
        assert report["hours"][1]["precipitation_mm"] == 1.2
        assert report["days"][0]["date"] == "2026-11-19"
        assert report["days"][0]["precipitation_mm"] == 0.0
        assert report["rain_ahead_mm"] == 6.3
        assert report["coming_rain_mm"] == 0.0
        assert report["hour_rain_mm"] == 1.2
        assert report["fetched_at"] == (_AT - timedelta(hours=1)).isoformat()
