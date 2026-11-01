# Site, weather, and sun

The household time zone and coordinates. Weather is still a stub: nothing is fetched and there is no API key. When both coordinates are set, the live snapshot still carries a sun position. The yard light does not follow that snapshot. The browser recomputes the sun about once a minute from the same coordinates. Without them the yard stays on the daytime rig.

## Purpose

Store an IANA time zone and an optional coordinate pair. The schedule tick asks `AlwaysAllow` once when an occurrence would start. The live snapshot asks `solar_position` with the same clock instant and the stored coordinates.

## Classes

`AlwaysAllow.allow(schedule, at)` returns true. Stop edges are not consulted.

`NoSun.elevation(at)` returns None. The schedule path still uses that stub. The yard does not.

`solar_position(at, latitude, longitude)` returns elevation and azimuth in degrees, or None when either coordinate is missing. Azimuth is clockwise from north. The instant must be timezone-aware. Sea level is assumed. The library is `astral`. The check against the NREL SPA example is in `server/tests/test_sun.py`.

`parse_site` accepts a time zone `zoneinfo` knows. Latitude and longitude are both null, or both set. Latitude is -90 to 90 and longitude is -180 to 180, inclusive. One side set, a boolean, or a value outside the range is rejected.

The yard grades are in `docs/isometric-view.md`. `daylight` there takes elevation and azimuth. A missing coordinate still keeps the daytime pair and the fixed rig. The browser calculation is `web/src/yard/solar.ts`. The server function remains for the snapshot.

## Sequences

The Settings page shows the time zone, latitude, and longitude. While the time zone is `UTC` it shows "Watering times are UTC until a time zone is set." Signed in, Save site sends `PUT /api/site` with both coordinates or with both null. The schedules page can still save a time zone, and that save keeps the coordinates already stored. Opening Settings does not discard an open yard edit.

`create_app` keeps `AlwaysAllow` on `app.state.advisor` and passes it into each tick. `NoSun` stays on `app.state.sun` for that stub. `compose_snapshot` fills `sun` from the site coordinates held in memory. Nothing calls a weather service.

## Errors

`PUT /api/site` without a session is 401. A bad time zone or a coordinate pair that fails the rules is 400 `bad_body`, and the stored site is left as it was.

## Configuration

No new config key and no schema change. The site row from version 3 starts as `UTC` with null coordinates. `tzdata` supplies the time-zone database on Windows.

## Tests

`server/tests/test_advisors.py`

- `test_always_allow_returns_true`
- `test_no_sun_elevation_is_none`
- `test_coordinates_are_paired_and_inside_range` covers both null, both edges, a half pair, and a value outside range.
- `test_app_wires_always_allow_and_no_sun`

`server/tests/test_sun.py` checks the NREL example (Golden, 2003-10-17 19:30:30 UTC, within half a degree), a missing coordinate, a naive instant, and local night.

`server/tests/test_api.py` `test_site_coordinates_are_stored_as_a_pair` stores -33.5, 151.25 and leaves that pair in place when a later write is rejected. `test_live_sun_is_null_until_coordinates_are_stored` checks that `sun` appears only after both coordinates are saved.

`web/src/settings/site.test.ts` covers the form body. `web/src/settings/SettingsPage.test.tsx` covers the read-only card, the signed-in fields, and the Style select for both. `web/src/yard/solar.test.ts` checks the NREL example within half a degree. `web/src/yard/daylight.test.ts` covers the daytime pair, the longer eastern sunrise, the two low-sun colours, the moon, the sky wash, and the weather grades. `web/src/yard/appearance.test.ts` covers the field plates and the fade of the warm sky. The live page still requests clear.

## Source

`server/src/watering_dashboard/domain/advisors.py`

`server/src/watering_dashboard/domain/sun.py`

`server/src/watering_dashboard/domain/schedule.py` (`parse_site`)

`server/src/watering_dashboard/app.py`

`web/src/settings/`

`web/src/yard/daylight.ts`

`web/src/yard/solar.ts`

`web/src/yard/appearance.ts`

`web/src/yard/scene.ts`
