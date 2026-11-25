# Reports

Daily water change and the schedule runs stored when each occurrence finished. The object chart still uses `GET /api/history`. This page does not. See [History](history.md) for how readings and runs are stored.

## Purpose

Show how much water the tanks gained and used over a chosen window, how much they held at the end, and what each schedule run did. Litres on the tank days are computed when the report is read, from the tank's current calibration, after subtracting `zero_litres`. Water, cycles, and pump-on seconds on a finished run were snapshotted when that run returned to idle, so a later calibration or duration edit does not remeasure them. Readings start when this process is running. Runs from before that are not invented. With no stored runs, manual use is all of the pump-on time. The domain still infers runs from the schedule clock when the caller omits the ledger. The route always passes the stored runs. The Weather tab reads the stored forecast: the current hour, today's hours, and the days after today. It does not use the date window, and past weather is not stored.

## Classes

`LevelReading`, `DayWater`, `PumpHistory`, `ReportRun`, and `ManualUse` in `domain/report.py` are the values the calculation returns. `water_days` splits one tank into site-local days. `build_report` returns those days, the finished runs newest first, and the manual pump use. `measured_tank_ids` chooses which tanks a pump's falls count against. `occurrence_starts` in `domain/schedule.py` lists the civil starts inside the window.

The route in `report_routes.py` loads the reading before the window and the readings up to four hours after it, because a run can last that long. It does not call the history shortener. It also loads runs whose start is inside the window, and ran runs whose planned window overlaps it.

`build_weather_report` in `domain/weather.py` returns today's hours, the days after today, and the rain totals. A missing reading is left out of a total. Zero counts. Hiding the hour on the yard does not hide the report. `GET /api/weather` rounds temperatures and millimetres to one decimal.

`web/src/reports/window.ts` turns the presets and the table grouping into civil dates. `web/src/reports/charts.ts` draws the usage bars, the two line charts, the schedule bars, and the forecast chart, and returns a hover column for each time-series point. `web/src/reports/weather.ts` names the grades, the hours, and the empty forecast. `ReportsPage` fetches the window and draws the cards, the charts, and the tables. The Weather tab fetches `GET /api/weather` when it is opened.

## States

A day with no sample keeps the last numeric level. A day before the first numeric level has no end level. A reading with no litres (disconnected, unavailable, off, fault, or uncalibrated) adds no gain and no use, and it clears the carried level until the next number. Current is the end level of the ticked tanks. It is unknown when any ticked tank's end level is unknown.

A stored run whose start is inside the window is listed, including a skip. `outcome` is `ran` or `skipped`. A skipped run has no water, no cycles, and no pump-on seconds. A run that started before the window is in the tank totals. It is not listed and it is not called manual. When the ledger is omitted, a finished run is still an enabled occurrence whose start is inside the window and whose pump was on for at least one second, or whose measured tanks fell.

Manual use is pump-on time inside the window that no ran occurrence of that pump already claimed, including a run that started before the window. A skip does not claim that time. The claimed window is the occurrence start plus the duration stored on the run. A window in the middle splits the interval. A level sample stamped at the same instant the pump turns off sits outside that half-open on interval. Manual use is a footnote. It is not part of the schedule averages. Averages are the mean of the stored runs for that one schedule id. A 15-minute version and a 30-minute version stay separate.

## Sequences

`GET /api/reports` is unauthenticated. Query names are `from` and `to`. Both instants must be timezone-aware ISO. A trailing `Z` is UTC. `to` must be after `from`. The site timezone comes from the stored site, or UTC when no site is loaded. Day boundaries are local midnights.

The body is `timezone`, `tanks`, `schedules`, `runs`, and `manual`. Each tank has `id`, `name`, the yard colour token, and `days`. Each day has `date`, `gained_l`, `used_l`, and `end_l`. `end_l` is null when the level is unknown. `schedules` is the live list plus any superseded schedule a run in this window names. Runs are newest first: `schedule_id`, `start`, `water_l`, `cycles`, `on_seconds`, and `outcome`. Manual has `runs`, `water_l`, `cycles`, and `on_seconds`. Litres are rounded to one decimal on the wire.

Water stored on a ran run is the sum of the falls on the pump's source tanks from the occurrence start until the tick that saw idle. An empty source list measures every tank. A list that names no tank that exists measures none. A missing pump measures none. Cycles are the off-to-on transitions inside that window, plus one when the pump was already on at the start. Pump-on time is `on_seconds` from the raw reports. The route returns those stored numbers. A fall up to four hours after the report end still counts on a run that started inside the window when the ledger is inferred.

Overlapping schedules each count the same fall. Two pumps that share a tank can each count the same manual fall.

The page opens on Last week, Water usage, and the Usage chart. Today is local midnight through now, so that end moves. Last week is the previous seven local days ending yesterday. Last month is the previous calendar month. Custom keeps the menu open. An end date before the start shows "The end is before the start." and does not fetch. A failed read shows "The report could not be loaded."

Weather opens on Today. That chart is one rain bar for each stored hour of the local date, including hours already passed, and a temperature line on its own scale. The axis is labelled at 00:00, 06:00, 12:00, and 18:00. Millimetres are labelled on the left and the temperature range on the right. A missing temperature breaks the line. The table lists every hour: time, weather word, temperature, and millimetres. Its footer sums the hours. Coming days is one rain bar, a low line, a high line, and one row for each later day: day, weather word, low, high, and millimetres. The four cards stay on both charts: Now, Temperature Today, Rain today, and Rain ahead. Temperature Today is the daily low, then the daily high. Rain today is the daily total. Rain ahead is that total plus the later days. The hourly footer is the sum of the hours, so the two can be read separately. The date control stays in the corner and keeps its label. It is disabled, and it is drawn faded. Water usage and Schedules enable it again and keep the range that was already chosen.

Grades are Clear, Cloud, Fog, Rain, and Storm. A missing reading is an em dash. Zero millimetres stays 0.0 mm. No coordinates says "Set a place on Settings to fetch a forecast." Nothing stored, or a stored place that does not match Site, says "No forecast yet." An hour with no weather code leaves Now as an em dash. No stored hours says "No hours for today." No day after today says "No further days in this forecast." The line under the table credits Open-Meteo.com and names the last accepted forecast.

Usage stacks used water by ticked tank. The green gained line shares that scale only when the largest gain is at most 1.2 times the largest use. Otherwise a window of 45 days or fewer marks each gain above its day, and a longer window points at Gain / loss. Gain / loss is two lines from zero. Supply is one line of the water held at the end of each day, padded around the high and low of the window. One ticked tank uses that tank's colour. Several use blue. Unticked tanks leave the cards, the chart, and the table.

Moving the pointer across a chart shows a card for the column underneath. The card names that date or hour and each value drawn there. Usage includes every ticked tank, and the gained litres when the green line or the + marks are drawn. Gain / loss includes each line that has a number that day. Supply includes the water held. A weather column includes the rain, and the temperature, low, or high when that reading was supplied. Zero is shown. A missing level or temperature is left out of that column. A missing rainfall stays an em dash. The card sits just above the highest mark in the column, and shifts inward when it would leave the plot. The schedule bars already print their litres.

The table stays one row per day until the operator picks another grouping. Week appears once the window is longer than seven days. Month appears from 28 days. The window opens on Day under 28 days, Week from 28 days, and Month from 365 days. A week row is Monday through Sunday, clipped to days inside the window. Used and gained are sums. "In the tanks" is the level at the end of that row. The Window footer uses the window's used, gained, and current held.

The Schedules tab averages every selected run, so a busier schedule counts more. Each schedule id has its own bar. A superseded id appears when the window contains one of its runs. Two bars that share a name show the duration in minutes. When the duration matches as well, the bar also shows the first four characters of the id. All schedules start selected. None selected says "Choose a schedule." Selected schedules with no runs say "No finished runs in this window."

On the phone the header Reports control opens this page. Now, Week, and Hardware stay the tabs, and none of them is current while Reports is open. A Now crumb returns to the home list. The desktop rail item sits after Schedules. The card fills the width beside the rail, and the schedule clock and summary stay hidden.

## Errors

`400 {"error":"bad_query"}` when `from` or `to` is missing, naive, or not an instant, or when `to` is not after `from`.

`GET /api/weather` has no query. A missing coordinate is 200 with `reason` `no_place`. No stored forecast, or a stored place or time zone that does not match the site, is 200 with `reason` `no_forecast`. Both leave `now`, `today`, the hours, and the days empty.

An unbound tank contributes days with no end level. An unbound pump contributes no samples.

## Configuration

The sample read extends four hours past `to`. The maximum schedule duration is 14400 seconds. The page asks again when the window changes. Today changes as the clock moves, about once a minute.

Chart height is 210. The width matches the slot after layout, and stays 640 until that width has been measured, so the plot fills the column and the type stays the same size. Supply and temperature padding is 18 percent of the range, and at least 1. Dots are drawn when a line has 16 points or fewer. A hover column fills its slot from the top of the plot to the baseline, so a thin bar can still be hovered. The card follows the pointer's x.

## Tests

`server/tests/test_report.py`

- `test_water_days_counts_a_rise_as_gained_and_a_fall_as_used` counts a rise and a fall, and leaves out a sample exactly at the end.
- `test_water_days_does_not_jump_across_a_missing_level` adds no delta across a missing level, and a missing level at the end of a day clears the end level.
- `test_water_days_carries_the_level_across_a_day_with_no_sample` keeps the last number across an empty day.
- `test_water_days_uses_site_local_midnights` uses the site zone.
- `test_water_days_rejects_a_naive_or_empty_window` rejects a naive instant and an empty window.
- `test_occurrence_starts_lists_selected_days_inside_the_window` includes a start inside the window and leaves out a disabled schedule and a start one second later.
- `test_occurrence_starts_skips_a_dst_gap_and_keeps_the_first_fold` skips a missing civil time and keeps the first fold only.
- `test_measured_tank_ids_uses_every_tank_only_when_the_pump_lists_none` covers an empty source list, a named list, and a list that matches nothing.
- `test_build_report_counts_a_run_when_the_pump_ran_or_the_tank_fell` keeps a run that ran and leaves out a quiet slot.
- `test_build_report_keeps_a_drop_without_pump_on_and_ignores_other_tanks` counts a named tank and ignores the others.
- `test_build_report_shares_a_drop_between_overlapping_schedules` gives each overlapping schedule the same fall.
- `test_build_report_splits_manual_time_around_a_schedule` splits pump-on time around a schedule, and treats a disabled schedule as uncovered.
- `test_build_report_counts_a_fall_after_the_window_when_the_run_started_inside_it` counts a later fall on a run that started inside, and does not call that time manual.
- `test_build_report_counts_a_cycle_when_the_pump_was_already_on` counts an already-on pump and a later start.
- `test_report_read_uses_raw_samples_and_a_real_schedule` reads the route from stored readings and a saved schedule. The unbound zone is a skip, both pump-on intervals stay manual, and a naive window is rejected.

`server/tests/test_weather.py`

- `test_weather_report_keeps_today_hours_and_later_days` keeps today's hours in stored order, including an hour before now and an hour with no code, and starts the later days tomorrow.
- `test_weather_report_sums_supplied_rain_and_skips_null` counts zero and skips a reading that was never supplied.
- `test_weather_report_is_returned_while_the_yard_hour_is_hidden` returns the hours while the yard hour is hidden.
- `test_weather_report_leaves_now_blank_when_the_hour_has_no_code` lists that hour and leaves Now empty.
- `test_view_weather_holds_rain_until_the_hour_meets_the_minimum` keeps the report's rain word when the yard hour is held back.
- `test_weather_report_is_empty_without_a_place_or_a_matching_forecast` covers a missing place, a moved place, another time zone, and no stored forecast.
- `test_weather_report_rejects_a_naive_instant` rejects a naive instant.
- `test_weather_read_reports_a_missing_place` reads the route with no session.
- `test_weather_read_returns_the_forecast_without_a_session` returns the rounded forecast while the live hour is hidden.

`web/src/reports/window.test.ts` covers the presets, the table grouping, the net sign, and the empty captions. `web/src/reports/charts.test.ts` covers the shared scale, the gain marks, the supply scale, the schedule bars, the rain bars, the temperature line, a wider figure, and the hover card text and placement. `ReportsPage.test.tsx` expects that card text in the usage chart and both weather charts. `web/src/reports/weather.test.ts` covers the grade words, the hour labels, and the empty forecast. `web/src/reports/ReportsPage.test.tsx` renders the water, schedule, and weather tabs from fixtures and does not fetch. `web/src/shell/MenuRail.test.tsx` expects Reports on the rail. `web/src/shell/PhoneFrame.test.tsx` expects the header control, with no tab current while that page is open. `web/src/reports/chart.test.ts` still checks that these sources do not shorten the object-chart series.

## Source

`server/src/watering_dashboard/domain/report.py`

`server/src/watering_dashboard/domain/weather.py` (`build_weather_report`)

`server/src/watering_dashboard/domain/schedule.py` (`occurrence_starts`)

`server/src/watering_dashboard/report_routes.py`

`server/src/watering_dashboard/app.py`

`web/src/reports/window.ts`

`web/src/reports/weather.ts`

`web/src/reports/charts.ts`

`web/src/reports/ReportsPage.tsx`

`web/src/App.tsx`

`web/src/shell/MenuRail.tsx`

`web/src/shell/PhoneFrame.tsx`
