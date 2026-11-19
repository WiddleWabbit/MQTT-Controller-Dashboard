# History

Stored MQTT text for tanks, zones, pumps, and slot lines, and the chart that reads it. Litres are computed when the chart is read, from the tank's current calibration, after subtracting `zero_litres`. Samples start when this process is running. Nothing is backfilled.

## Purpose

Keep about two years of reports in the same SQLite file without storing every unchanged republish. The chart plots the arrays `GET /api/history` already returned.

## Classes

`SamplePoint` in `domain/history.py` is one stored instant and its payload text.

`should_store_sample(previous_payload, previous_at, payload, received_at)` returns true when there is no previous row, when the text changed, or when the same text was last stored at least 5 minutes ago. Five minutes minus a microsecond is false. It does not invent rows for minutes with no message. The caller invokes it only when a message arrives.

`bucket_samples(points, range_start, range_end, max_points=500)` splits a range into `min(max_points, len(in-range points))` equal buckets and keeps the last payload of each non-empty bucket. A payload change is added too, but only when that union still fits under `max_points`. Over the cap, the result is the bucket ends only. The length is at most `max_points`. The range end is exclusive. `max_points` below 1, or an end that is not after the start, raises `ValueError`.

`points_for_read` returns the stored points when `to - from` is 24 hours or less, including exactly 24 hours, even if that is more than 500 points. It does not call `bucket_samples` for those reads. Longer ranges are bucketed.

`on_seconds` counts whole seconds a zone or pump payload was `on`. It uses the raw samples inside the window plus the last sample before `from`, not the shortened chart points. The state at the start of the window is that earlier payload when one exists. Time is added while the state is `on`, up to the next point or `to`. The result is `int(total)`. Tanks return null from the route.

## States

A series has no phase. A minute with no MQTT message is a gap on the chart, not a stored row. The same text is stored again only when a republish actually arrives after 5 minutes.

## Sequences

An accepted MQTT report updates the in-memory cache, then `remember_sample` in the same persist step as the hardware cache write. Slot lines store the stripped text. Sensor, solenoid, and pump series store the canonical channel text (`connected 2500`, `on`, `off`, and the other accepted words). A pump series has a null channel even though the binding stores channel 1. Inventory replies and malformed channel text are not stored. A recognised republish is still offered to the sampler; the 5-minute rule is what drops the duplicate.

`GET /api/history` is unauthenticated and `async`, so SQLite stays on the event-loop thread. Query names are `object_id`, `from`, and `to`. Both instants must be timezone-aware ISO; a trailing `Z` is UTC. `to` must be after `from`.

The body is the object id, its type, the window, `on_seconds`, and `points`. Each point has `received_at`, `payload`, `litres`, and `fill_fraction`. Zone and pump numbers are null. A tank point uses `tank_level` on the current capacity, raw points, and zero offset. A sample with no level (disconnected, unavailable, off, fault, uncalibrated, or not a reading) sends null litres and null fill, so the line gaps. Editing the two raw points or the zero offset reinterprets old samples. The UI does not recompute litres.

An unknown object id is 404 `not_found`. A bad or missing window is 400 `bad_query`. An unbound object, or a decor, plant, or controller, is 200 with no points. A zone or pump with no samples has `on_seconds` 0.

The Reports page does not read this route. A window longer than 24 hours is shortened here, and Reports walks every stored sample for its own window. See `docs/reports.md`.

The chart lives on the tank, zone, and pump pages, in `web/src/reports/`. It mounts after the History icon is pressed. Buttons ask for 24 hours, 7 days, 30 days, and 1 year. uPlot draws the returned arrays: litres for a tank, and a step between 1 and 0 for `on` and anything else. A year view can show at most 500 points while `on_seconds` still uses every stored row. Empty history says "No samples yet. History starts from the next report." Bootstrap does not wait for this request. The log icon on the same card is MQTT, not this series. The controller page uses that document mark for its prefix history and has no chart icon.

## Errors

`400 {"error":"bad_query"}` when `from` or `to` is missing, naive, or not an instant, or when `to` is not after `from`.

`404 {"error":"not_found"}` when the yard has no object with that id.

A lost history row between the cache update and the insert is acceptable. A lost desired command is not. History inserts do not by themselves push a live snapshot.

## Configuration

`RETENTION` is 730 days and 12 hours. `DELETE_BATCH` is 5,000 rows. The lifespan task deletes one batch, yields, and repeats until a batch is smaller, then sleeps an hour. It runs at startup whether or not MQTT is connected, and it is cancelled on shutdown. Deleting a controller does not delete samples. There is no foreign key from `series` to `controller`.

`received_at` is unix milliseconds, truncated. The index is `(series_id, received_at)`.

## Tests

`server/tests/test_history_policy.py`

- `test_should_store_sample_on_change_and_at_5_minutes_not_sooner` covers a change, a duplicate one microsecond early, and a duplicate at exactly 5 minutes.
- `test_bucket_samples_keeps_edges_until_cap_then_bucket_ends_only` keeps a change while it fits, returns bucket ends once it does not, returns a 24-hour read unchanged, and buckets a range one second longer.
- `test_on_seconds_counts_time_the_channel_reported_on` counts an in-window `on` and an earlier `on` with no in-window points.
- `test_retention_deletes_rows_older_than_two_years` checks schema version 11, one old row removed, and a batch of two then one.
- `test_history_read_returns_tank_litres_and_zone_on_time` ingests a zone, the starter tank (`connected 12000` is 500 L and fill 0.5), and a pump, and reads them back.

`web/src/reports/chart.test.ts` plots a fixture's litres and a zone's on/off values, and checks that the report sources do not shorten the series again. `web/src/yard/ObjectPage.test.tsx` expects the range buttons after History is opened on a zone page. A controller page has no range buttons. Its history is the prefix MQTT log, opened from the document mark. A strip of 1 2 3 4 narrows that read to one bay. Side marks in the header hide inbound or outbound lines.

## Source

`server/src/watering_dashboard/domain/history.py`

`server/src/watering_dashboard/history_routes.py`

`server/src/watering_dashboard/persistence/migrations.py` (`migrate_to_4`)

`server/src/watering_dashboard/persistence/repository.py` (`remember_sample`, `samples_between`, `sample_before`, `delete_samples_before`)

`server/src/watering_dashboard/app.py` (record on persist, hourly purge)

`web/src/reports/chart.ts`

`web/src/reports/HistoryChart.tsx`

`web/src/yard/ObjectPage.tsx`
