# Site, weather, and sun

The household time zone, coordinates, and forecast. Fetching is on by default, every 6 hours, and only when both coordinates are set. The process asks Open-Meteo then, and again when the stored forecast is older than the interval. A restart does not ask again while that forecast is still fresh. The current hour is on the live snapshot and the yard follows its grade. Rain and storm are drawn only when that hour has at least the stored millimetres. The yard light follows the sun the browser computes about once a minute from the same coordinates. Without coordinates the yard stays on the daytime rig and no forecast is requested. A schedule set to water anyway still starts. The other rain windows can skip a start when a stored daily total reaches the same millimetres.

## Purpose

Store an IANA time zone, an optional coordinate pair, the command settings, and every accepted forecast that supplied a reading. The schedule tick asks `RainWindowAdvisor` once when an occurrence would start. The live snapshot asks `solar_position` with the same clock instant and the stored coordinates, and `view_weather` for the current hour. The repeater reads the repeat intervals from the same row.

## Classes

`AlwaysAllow.allow(schedule, at)` returns true. Stop edges are not consulted. `RainWindowAdvisor.allow(schedule, at)` returns true for `off`, a time zone it cannot read, or a start it cannot place. Otherwise it returns false when any date in the window has a stored total at or above `weather_rain_mm`. Those dates come from the occurrence start. A missing or null total is not wet. The newest forecast that still contains the date supplies the total, including a null.

`NoSun.elevation(at)` returns None. The schedule path still uses that stub. The yard does not.

`merge_forecast` keeps a stored reading when the new body does not supply that reading. A finite number is supplied, and `0` is supplied, including `0.0` millimetres and weather code `0`. `null`, a missing or empty series, a short series, a non-numeric value, an error object, and a failed call leave the stored forecast and its `fetched_at` unchanged. A supplied `0` replaces an earlier rain total. The first body that supplies no number stores nothing. Hours absent from a supplied time list drop because the window moved. A section that supplies no number keeps its previous times. An accepted merge is inserted as a new forecast. Older forecasts stay as they were. A failed call or a body with no reading inserts nothing.

`grade_for_code` maps WMO `0` and `1` to clear, `2` and `3` to cloud, and `45` and `48` to fog. Rain is `51`, `53`, `55`, `56`, `57`, `61`, `63`, `80`, `81`, and the snow codes `71`, `73`, `75`, `77`, `85`, and `86`. Storm is `65`, `66`, `67`, `82`, `95`, `96`, and `99`. Any other code is clear and is still stored.

`view_weather` returns the latest hourly time at or before now in the site time zone, as `{grade, temperature_c, precipitation_mm, weather_code}`. It returns None when display is off, a coordinate is missing, the stored place or time zone does not match the site, or that hour has no weather code. Rain and storm become cloud when that hour's rainfall is missing or below `weather_rain_mm`. The weather code on the report is unchanged. Open-Meteo times are local ISO text without an offset. The request stores the coordinates it asked for, to four decimal places, so the API's grid point does not look like a move. The reports page reads the newest stored forecast for this place, including when the yard hour is hidden. A date's rainfall is taken from the newest forecast that still contains that date. See [Reports](reports.md).

`solar_position(at, latitude, longitude)` returns elevation and azimuth in degrees, or None when either coordinate is missing. Azimuth is clockwise from north. The instant must be timezone-aware. Sea level is assumed. The library is `astral`. The check against the NREL SPA example is in `server/tests/test_sun.py`.

`parse_site` accepts a time zone `zoneinfo` knows. Latitude and longitude are both null, or both set. Latitude is -90 to 90 and longitude is -180 to 180, inclusive. One side set, a boolean, or a value outside the range is rejected. Pump repeats are 15, 30, 60, or 120 seconds. Solenoid repeats are 30, 60, 120, 300, or 600 seconds. `pump_repeat_off` and `solenoid_repeat_off` are booleans. `override_seconds` is 900, 1800, 3600, 7200, 14400, 28800, 86400, or null. `weather_shown` and `weather_fetch` are booleans. `weather_interval_hours` is 6, 12, or 24. `weather_rain_mm` is a finite number from 0 through 50. `history_years` is an integer from 1 through 20. `mqtt_retention_weeks` is an integer from 1 through 52. A boolean where a number is required is rejected. A field the body omits stays as stored, or uses the default when there is no previous site: repeat every 60 seconds, keep repeating offs, clear overrides after 7200 seconds, show the forecast, fetch it, use a 6 hour interval, draw rain from 0.5 mm, keep 5 years of history, and keep 2 weeks of MQTT messages. `weather_fetched_at` is not a setting. A time-zone-only save keeps the weather switches, the rain minimum, and both retention settings.

The yard grades are in `docs/isometric-view.md`. `daylight` there takes elevation and azimuth. A missing coordinate still keeps the daytime pair and the fixed rig. The browser calculation is `web/src/yard/solar.ts`. The server function remains for the snapshot.

## Sequences

The Settings page is the full-width sheet. Site, Weather, and MQTT are tabs under the title. Signed in, Site offers the time zone as a select: UTC, then Perth, Eucla, Darwin, Adelaide, Broken Hill, Brisbane, Lindeman, Sydney, Melbourne, Hobart, and Lord Howe. A stored name outside that list stays as one extra option. Site also shows latitude, longitude, Keep history (1 to 20 years), and a Style select. Weather shows or hides the hour on the yard, sets how many millimetres that hour needs before rain or storm is drawn, turns fetching on or off, and chooses 6 hours, 12 hours, or 1 day. It names the last accepted fetch, the last failed attempt when there is one, and attributes the data to Open-Meteo.com. The forecast uses the coordinates and time zone on Site. MQTT shows the pump repeat, whether pump offs keep repeating, the solenoid repeat, whether an all-off mask keeps repeating, how long a manual override lasts, and Keep messages (1 to 52 weeks). While the time zone is `UTC` it shows "Watering times are UTC until a time zone is set." Signed in, Save sends `PUT /api/site` with both coordinates or with both null, the weather switches, the rain minimum, the command settings, and both retention fields. Style stays in this browser and is not in that body. Logged out, the fields are read-only, including "Keep history 5 years" and "Keep messages 2 weeks" on a fresh site, and Style stays editable. The time zone line uses the place name, or the stored id when that name is not in the list. The schedules page can still save a time zone, and that save keeps the coordinates, the weather switches, the rain minimum, the command settings, and both retention settings already stored. Opening Settings does not discard an open yard edit.

`create_app` keeps a `RainWindowAdvisor` on `app.state.advisor`. Each tick builds a fresh one from the live site and the stored daily totals. Forecasts older than `history_years` are deleted on the hourly purge. `NoSun` stays on `app.state.sun` for that stub. `compose_snapshot` fills `sun` from the site coordinates held in memory, and `weather` from the stored forecast. The production process starts the forecast loop. Tests pass `start_weather=False` and their own client, and the default client refuses the network. A fetch is due when fetching is on, both coordinates are set, and the stored forecast is missing, the place or time zone changed, or the age has reached the interval. After a failed call or a body with no supplied number, the loop waits 30 minutes and does not change `fetched_at`. It wakes about once a minute so a settings change or an hour boundary updates the snapshot without another HTTP call. SQLite is touched on the asyncio thread. The HTTP call runs on a worker thread. Hiding the hour leaves the stored forecast in place. Turning fetch off stops requests and leaves that forecast in place. A place that does not match the stored row shows no hour and does not delete the row.

## Errors

`PUT /api/site` without a session is 401. A bad time zone, a coordinate pair that fails the rules, a command field outside the lists, a weather interval outside 6, 12, and 24, a history length outside 1 through 20 years, or a message length outside 1 through 52 weeks is 400 `bad_body`, and the stored site is left as it was. A failed forecast call leaves the stored forecast as it was. The Weather tab shows the time of that attempt and a short reason, such as `Timed out` or `The reply had no readings`. A later reading clears the line. The reason is kept in memory, so a restart clears it until the next attempt.

## Configuration

No API key and no new config key. The request is the Open-Meteo forecast URL with the site latitude, longitude, and time zone, `forecast_days` 7, and the hourly and daily variables named above. The client sends `User-Agent: watering-dashboard/0.1 (household forecast cache)` and gives up after 10 seconds. Schema version 9 adds the five command columns to `site`. Schema version 10 adds `weather_shown`, `weather_fetch`, and `weather_interval_hours` to `site`, and a `weather` row for the accepted forecast. Existing rows show the forecast, fetch it, and use 6 hours. Schema version 11 adds `weather_rain_mm`. Existing rows use 0.5 mm. Schema version 12 adds `history_years` and `mqtt_retention_weeks`. Existing rows keep 5 years and 2 weeks. Schema version 15 copies the `weather` row into `forecast`, `forecast_day`, and `forecast_hour`, then drops `weather`. An accepted fetch is appended. The request uses `forecast_days` 7 and does not ask for past days. Schema version 16 adds `schedule.rain_window`, default `off`. Schema version 17 adds `schedule.anchor` and `schedule.sun_offset_minutes`. Existing rows stay on the clock. A sunrise or sunset schedule uses these coordinates. Without them that schedule does not start. A new file and an older file opened by this process migrate. `tzdata` supplies the time-zone database on Windows. Restart the Python process so an existing database migrates.

## Tests

`server/tests/test_advisors.py`

- `test_always_allow_returns_true`
- `test_no_sun_elevation_is_none`
- `test_coordinates_are_paired_and_inside_range` covers both null, both edges, a half pair, and a value outside range.
- `test_app_wires_always_allow_and_no_sun`

`server/tests/test_sun.py` checks the NREL example (Golden, 2003-10-17 19:30:30 UTC, within half a degree), a missing coordinate, a naive instant, and local night.

`server/tests/test_api.py` `test_site_coordinates_are_stored_as_a_pair` stores -33.5, 151.25 and leaves that pair in place when a later write is rejected. `test_site_command_settings_merge_and_reject_a_repeat_the_board_would_outlast` stores the repeats, keeps them when only the time zone is saved, and rejects 180 seconds. `test_live_sun_is_null_until_coordinates_are_stored` checks that `sun` appears only after both coordinates are saved.

`server/tests/test_command_settings.py` covers parse, the repository round trip, the version 8 migration through the current schema, and override expiry.

`server/tests/test_weather.py` covers a dry body storing `0.0` millimetres and code `0`, rain replaced by zero, a null or missing value keeping the stored reading, an empty or failed body leaving the forecast, a first empty body storing nothing, the WMO grades, the current hour, when a fetch is due, a hidden or moved place, the rain minimum on the yard hour, the site field merge, the client query, why a call failed, a recorded failure cleared by the next reading, the version 9 migration, and a fetch that stores rain, then zero, then keeps both when the next body is empty. The suite does not call Open-Meteo. `server/tests/test_rain.py` covers the rain windows, a null total on the newest forecast, and the version 15 copy.

`web/src/settings/site.test.ts` covers the form body, including a rejected repeat, a rejected forecast interval, a rejected history length, a rejected message length, the time zone list, and the fetched-at label. `web/src/settings/SettingsPage.test.tsx` covers the read-only page, the signed-in fields, the time zone select, the Site, Weather, and MQTT tabs, Keep history, Keep messages, and the Style select. `web/src/yard/solar.test.ts` checks the NREL example within half a degree. `web/src/yard/daylight.test.ts` covers the daytime pair, the longer eastern sunrise, the two low-sun colours, the moon, the sky wash, and the weather grades. `web/src/yard/appearance.test.ts` covers the field plates and the fade of the warm sky. The live page uses the snapshot grade, and clear when that hour is absent.

## Source

`server/src/watering_dashboard/domain/advisors.py`

`server/src/watering_dashboard/domain/sun.py`

`server/src/watering_dashboard/domain/schedule.py` (`parse_site`)

`server/src/watering_dashboard/domain/weather.py`

`server/src/watering_dashboard/weather_client.py`

`server/src/watering_dashboard/weather_refresh.py`

`server/src/watering_dashboard/app.py`

`web/src/settings/`

`web/src/yard/daylight.ts`

`web/src/yard/solar.ts`

`web/src/yard/appearance.ts`

`web/src/yard/scene.ts`
