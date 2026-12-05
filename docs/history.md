# History

Every accepted sensor, solenoid, and pump report, the runs those reports belong to, and the chart that reads them. Litres are computed when the chart is read, from the tank's current calibration, after subtracting `zero_litres`. Rows start when this process is running. Nothing is backfilled. MQTT topic text and payload words are unchanged. See [Persistence](persistence.md) for the tables and [Reports](reports.md) for how a finished run is measured.

## Purpose

Keep the reports and the schedule runs for the number of years chosen on Settings, so a later look can see when a schedule ran, which pump and zones it used, and what the sensors read. The default is 5 years. MQTT lines have their own week setting. The chart plots the arrays `GET /api/history` already returned.

## Classes

`SamplePoint` in `domain/history.py` is one stored instant and its payload text. The module rebuilds that text from the state id and, for a connected sensor, the raw count. It does not decide which arrivals become rows.

`bucket_samples(points, range_start, range_end, max_points=500)` splits a range into `min(max_points, len(in-range points))` equal buckets and keeps the last payload of each non-empty bucket. A payload change is added too, but only when that union still fits under `max_points`. Over the cap, the result is the bucket ends only. The length is at most `max_points`. The range end is exclusive. `max_points` below 1, or an end that is not after the start, raises `ValueError`.

`points_for_read` returns the stored points when `to - from` is 24 hours or less, including exactly 24 hours, even if that is more than 500 points. It does not call `bucket_samples` for those reads. Longer ranges are bucketed.

`on_seconds` counts whole seconds a zone or pump payload was `on`. It uses the raw samples inside the window plus the last sample before `from`, not the shortened chart points. The state at the start of the window is that earlier payload when one exists. Time is added while the state is `on`, up to the next point or `to`. The result is `int(total)`. Tanks return null from the route.

`domain/device_state.py` maps a payload to a stable state id. Sensor ids are 1 connected, 2 disconnected, 3 unavailable, 4 off, and 5 fault. Solenoid ids are 1 on, 2 off, 3 disconnected, 4 unavailable, and 5 fault. Pump ids are 1 on, 2 off, 3 fault, and 4 unavailable. A connected reading stores the raw count. Any other sensor state stores a null value. The words live once in `sensor_state`, `solenoid_state`, and `pump_state`. Ids are not reused.

`domain/retention.py` turns the site settings into cutoffs. `history_cutoff` steps back a number of calendar years and lands 29 February on 28 February. `mqtt_cutoff` steps back a number of weeks. Years are 1 through 20. Weeks are 1 through 52.

`FinishedRun` in `domain/runs.py` is one stored occurrence. Outcome `1` is `ran` and `0` is `skipped`. The wire and the report use the words.

## States

A minute with no message has no row. The chart holds the last value across that hole. A point with no litres (disconnected, unavailable, off, fault, or not a reading) still gaps. Slot lines are not history. They stay in the MQTT message table. A fault-reason list stays in that message, not on the reading. The solenoid status word `fault` is a history row. It is not counted as on, so a zone chart steps off.

A schedule run is written when a tick sees `starting`, `running`, or `stopping` return to `idle`. `started_at` is the instant the phase became `running`. Water, cycles, and pump-on seconds are measured then and kept, so a later calibration or duration edit does not remeasure them. A new occurrence that stays idle, because no zone is bound or the advisor skips it, stores one skipped run with no start time and zeros for water, cycles, and pump-on seconds. A second insert of the same schedule and occurrence start returns the existing row.

## Sequences

An accepted MQTT report updates the in-memory cache, then `remember_sample` in the same persist step as the hardware cache write. Sensor, solenoid, and pump reports are inserted even when the text is unchanged. The row stores the yard object linked at that moment, or null when nothing is linked. A pump uses a null channel even though the binding stores channel 1. Inventory replies, slot lines, malformed channel text, the fault-reason lists, and pump and solenoid cycle and totals samples are not stored. The solenoid status word `fault` is stored. Two messages in the same millisecond are both kept.

`GET /api/history` is unauthenticated and `async`, so SQLite stays on the event-loop thread. Query names are `object_id`, `from`, and `to`. Both instants must be timezone-aware ISO; a trailing `Z` is UTC. `to` must be after `from`.

The read follows the yard object. A row stored with that object id is included. A row stored with no object id is included when it is on the hardware linked now, so samples copied from the older tables still chart. After a rebind, those older rows stay on the previous hardware.

The body is the object id, its type, the window, `on_seconds`, and `points`. Each point has `received_at`, `payload`, `litres`, and `fill_fraction`. Zone and pump numbers are null. A tank point uses `tank_level` on the current capacity, raw points, and zero offset. Editing the two raw points or the zero offset reinterprets old samples. The UI does not recompute litres. The tank page, the phone row, and the chart axis show those litres as whole numbers.

An unknown object id is 404 `not_found`. A bad or missing window is 400 `bad_query`. An unbound object, or a decor, plant, or controller, is 200 with no points. A zone or pump with no samples has `on_seconds` 0.

The Reports page does not read this route. A window longer than 24 hours is shortened here. Reports walks the stored runs and the object readings for its own window. See [Reports](reports.md).

The chart lives on the tank, zone, and pump pages, in `web/src/reports/`. It mounts after the History icon is pressed. Buttons ask for 24 hours, 7 days, 30 days, and 1 year. uPlot draws a step for every series. A year view can show at most 500 points while `on_seconds` still uses every stored row. Empty history says "No samples yet. History starts from the next report." Bootstrap does not wait for this request. The log icon on the same card is MQTT, not this history. The controller page uses that document mark for its prefix history and has no chart icon.

Each tick compares the phase before and after. A run that returns to idle is measured from the pump and tanks linked then, over the occurrence window ending at that tick, and stored with the duration, pump, and zones of the schedule that just finished. `running_since` is stamped when the phase becomes `running`, and it is saved with the runtime so a restart still knows when the run entered `running`.

Changing the duration, the set of zones, or the pump stores a new schedule id. The old row is superseded and keeps its runs. Name, colour, weekdays, start time, the anchor, the sun offset, enabled, and the rain window keep the id. An edit while a window is open finishes that occurrence on the old id. The new id is seeded idle for that same start, so it does not start the pump as well. The next start uses the new id. Removing a schedule from the page sets `superseded_at`. The editor lists the current id, plus a superseded id that is still not idle. See [Desired state and schedules](desired-state-and-schedules.md).

## Errors

`400 {"error":"bad_query"}` when `from` or `to` is missing, naive, or not an instant, or when `to` is not after `from`.

`404 {"error":"not_found"}` when the yard has no object with that id.

A lost history row between the cache update and the insert is acceptable. A lost desired command is not. History inserts do not by themselves push a live snapshot.

A year outside 1 through 20, or a week count outside 1 through 52, is rejected by `PUT /api/site`. The stored values stay.

## Configuration

`history_years` on the site row is 1 through 20. The default is 5. `mqtt_retention_weeks` is 1 through 52. The default is 2, which is 14 days. Settings shows Keep history on Site and Keep messages on the MQTT tab. The time zone is edited on Settings. Style stays in this browser.

`DELETE_BATCH` is 5,000 rows. The lifespan task deletes one batch of readings, pump reports, and solenoid reports, yields, and repeats until a batch is smaller. It then deletes runs whose occurrence started before the same cutoff, deletes forecasts accepted before that cutoff, and deletes a superseded schedule that has no remaining run and whose runtime is idle or absent. It sleeps an hour. It runs at startup whether or not MQTT is connected, and it is cancelled on shutdown. Device rows stay. Deleting a controller does not delete readings, pump reports, solenoid reports, or runs. There is no foreign key from those devices to `controller`. Deleting a controller does delete its MQTT messages.

`received_at` and the run instants are unix milliseconds, UTC. The app converts with the site time zone. Changing the time zone does not rewrite rows. Schedule start minute and weekdays stay civil times in that zone. Readings are indexed by `(sensor_id, received_at)` and, where an object is set, by `(object_id, received_at)`. Pump reports and solenoid reports use the same pair. Runs are indexed by `(schedule_id, occurrence_start)` and by `occurrence_start`. MQTT messages are indexed by `(prefix, slot, received_at)`, `(object_id, received_at)`, and `received_at`. Each new MQTT line deletes messages older than the week setting.

Schema version 12 copies `sample` and `series` into the new tables, skips slot lines and text that is not a report, leaves `object_id` null on those copied rows, copies `mqtt_log` into `mqtt_message` (`in` is 0 and `out` is 1), and drops the old tables. Schema version 13 lets `mqtt_message.slot` be null so a `{prefix}/controller` receipt can be stored. Restart the Python process so an existing database migrates. Runs from before that restart are not invented.

## Tests

`server/tests/test_history_policy.py`

- `test_every_accepted_report_is_stored_and_a_slot_line_is_not` stores two identical solenoid reports one second apart, and leaves out a slot line and text that is not a report.
- `test_version_11_copies_reports_and_drops_slot_lines` copies one sensor reading and both message directions, and leaves out a slot line and an unreadable sensor payload.
- `test_history_cutoff_steps_back_a_calendar_year` lands 29 February on 28 February and steps MQTT retention back two weeks.
- `test_bucket_samples_keeps_edges_until_cap_then_bucket_ends_only` keeps a change while it fits, returns bucket ends once it does not, returns a 24-hour read unchanged, and buckets a range one second longer.
- `test_on_seconds_counts_time_the_channel_reported_on` counts an in-window `on` and an earlier `on` with no in-window points.
- `test_retention_deletes_rows_older_than_the_chosen_year` checks schema version 18, one old row removed, and a batch of two then one.
- `test_history_read_returns_tank_litres_and_zone_on_time` ingests a zone, the starter tank (`connected 12000` is 500 L and fill 0.5), and a pump, and reads them back.

`server/tests/test_schedule.py` `test_forks_when_water_per_run_changes` forks on duration, zones, and pump, and keeps the id for name, colour, weekdays, start time, the anchor, the sun offset, enabled, and the rain window. `server/tests/test_api.py` `test_schedule_edit_forks_water_changes_and_delete_keeps_the_row` does that through the routes and leaves both rows after delete. `test_fork_inside_the_window_does_not_start_the_new_schedule` keeps the old id in `starting` and the new id idle.

`web/src/reports/chart.test.ts` plots a fixture's litres and a zone's on/off values, and checks that the report sources do not shorten the series again. `web/src/yard/ObjectPage.test.tsx` expects the range buttons after History is opened on a zone page. A controller page has no range buttons. Its history is the prefix MQTT log, opened from the document mark. A strip of 1 2 3 4 narrows that read to one bay. Side marks in the header hide inbound or outbound lines.

## Source

`server/src/watering_dashboard/domain/history.py`

`server/src/watering_dashboard/domain/device_state.py`

`server/src/watering_dashboard/domain/retention.py`

`server/src/watering_dashboard/domain/runs.py`

`server/src/watering_dashboard/domain/schedule_edit.py`

`server/src/watering_dashboard/history_routes.py`

`server/src/watering_dashboard/persistence/migrations.py` (`migrate_to_12`, `migrate_to_13`)

`server/src/watering_dashboard/persistence/repository.py` (`remember_sample`, `samples_between`, `samples_for_object`, `append_mqtt_log`, `insert_run`, `delete_samples_before`, `delete_runs_before`)

`server/src/watering_dashboard/app.py` (record on persist, record a finished run, hourly purge)

`server/src/watering_dashboard/schedule_routes.py`

`web/src/reports/chart.ts`

`web/src/reports/HistoryChart.tsx`

`web/src/yard/ObjectPage.tsx`

`web/src/settings/SettingsPage.tsx`
