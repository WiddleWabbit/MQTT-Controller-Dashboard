# Site, weather, and sun

The household time zone and coordinates, and the two stubs a later weather or sun rule can replace. v1 does not fetch weather, does not hold an API key, and does not evaluate a sun equation. The yard stays in the same daylight.

## Purpose

Store an IANA time zone and an optional coordinate pair. The schedule tick asks `AlwaysAllow` once when an occurrence would start. The renderer asks `daylight` with a null elevation, which is what `NoSun` returns.

## Classes

`AlwaysAllow.allow(schedule, at)` returns true. Stop edges are not consulted.

`NoSun.elevation(at)` returns None. The instant is ignored.

`parse_site` accepts a time zone `zoneinfo` knows. Latitude and longitude are both null, or both set. Latitude is -90 to 90 and longitude is -180 to 180, inclusive. One side set, a boolean, or a value outside the range is rejected.

`daylight(elevation)` in `web/src/yard/daylight.ts` returns the same ambient and directional description for null and for any number: ambient `#f3f6fa` at about `0.62π`, sun `#ffffff` at about `0.85π`. The scene builds its two lights from that description. Their position is still the fixed rig in `scene.ts`.

## Sequences

The Settings page shows the time zone, latitude, and longitude. While the time zone is `UTC` it shows "Watering times are UTC until a time zone is set." Signed in, Save site sends `PUT /api/site` with both coordinates or with both null. The schedules page can still save a time zone, and that save keeps the coordinates already stored. Opening Settings does not discard an open yard edit.

`create_app` keeps `AlwaysAllow` on `app.state.advisor` and passes it into each tick. `NoSun` is `app.state.sun`. Nothing calls a weather service.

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

`server/tests/test_api.py` `test_site_coordinates_are_stored_as_a_pair` stores -33.5, 151.25 and leaves that pair in place when a later write is rejected.

`web/src/settings/site.test.ts` covers the form body. `web/src/settings/SettingsPage.test.tsx` covers the read-only card and the signed-in fields. `web/src/yard/daylight.test.ts` covers the null elevation.

## Source

`server/src/watering_dashboard/domain/advisors.py`

`server/src/watering_dashboard/domain/schedule.py` (`parse_site`)

`server/src/watering_dashboard/app.py`

`web/src/settings/`

`web/src/yard/daylight.ts`

`web/src/yard/scene.ts`
