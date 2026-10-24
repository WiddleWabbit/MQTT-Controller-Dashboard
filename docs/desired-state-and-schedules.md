# Desired state and schedules

Desired state is what the dashboard wants a pump or a solenoid to be. It is stored in SQLite and loaded on startup. Reported state is what the controller last published. The repeater publishes desired state every 60 seconds, and again immediately when a bit changes, so the firmware safety windows stay open. An all-off heartbeat is normal. Stopping the process publishes nothing.

A pump whose latest report is `fault` is published as `off`, and On is rejected until Reset. Reset publishes `off`, then one `reset`, and latches the pump off until the operator commands On or a later schedule start edge includes that pump. The occurrence already starting or running does not clear the latch. The heartbeat never repeats `reset`.

A solenoid mask is published only at the last confirmed output count. The count is confirmed by a retained inventory reply, `{prefix}/slot/N/solenoids`, whose first number is the output count and whose later numbers are the wired outputs (`4 1 2 4`). An unwired output is still a word in the mask, and that word is `off`. Until that reply arrives the dashboard publishes `{prefix}/solenoids/connected` with payload `N` immediately and every 180 seconds. That query is not a desired-state command. A board that does not answer is still confirmed at the end of a later poll cycle, not by a quiet gap. A higher channel, or a hole inside a walk-confirmed count, omits that slot. The page says the slot cannot be commanded yet, and the live document lists it in `cutoff_unprotected`. A sibling slot is still published. A command sent before the count is legal is stored and the API returns 202 `{"pending_hardware": true}`.

A zone command publishes that slot's solenoid mask only. It does not publish a pump topic. `state` `schedule` on a zone or a pump clears the manual hold on that one control and applies the current schedule result immediately. It does not wait for the next edge, and a zone call still does not publish a pump topic.

## Schedules

A schedule stores an id, a name, an enabled flag, at least one weekday, a local start minute, a duration, zone object ids, one pump object id, and a colour. Weekdays are Monday = 0 through Sunday = 6. The wire field is `days`. The table stores `days_mask`, bit 0 = Monday. Duration on the wire is `duration_seconds`, 60 to 14400. The form asks for 1 to 240 minutes. Colour is one of `royal`, `green`, `amber`, `violet`, or `teal`. A missing or unknown colour is rejected. A new schedule uses `royal`. Schedules store object ids, not slot numbers. Rebinding a zone does not edit the schedule. Decor and plant are not targets.

`schedule_covers` is true while the instant falls inside a run that started on a selected local day and has not yet reached the duration. The stop may fall on the next civil day, and that day does not have to be selected. A disabled schedule never covers. A start minute that does not exist on that civil date is skipped and is not moved. A start minute that happens twice uses the first occurrence only, and the duration is measured from that instant. The site timezone defaults to `UTC`. The schedules page and the settings page say "Watering times are UTC until a time zone is set." until the operator saves an IANA name. Latitude and longitude are both null or both set, and are edited on the settings page. The process uses `AlwaysAllow`, which allows every occurrence. A refusing advisor is consulted once per occurrence. `NoSun` and the coordinate rules are in `docs/site.md`.

The process ticks at least once a second and on each reported-state update. On MQTT connect, before that session's first publish, it compares the stored phase with `schedule_covers` at now. A window that still contains now is resumed. A window that has ended is stopped without clearing manual holds or the post-reset latch, and without an all-off blast. Open browsers hear that change on the status socket.

Phases are `idle`, `starting`, `running`, and `stopping`. A start turns the bound zones on and leaves the pump off until one of those zones reports `on` in a message after the session's retained replay. Five seconds with no such report does not start the pump. The zones stay wanted, and a later live `on` can still start it. A stop turns the pump off, waits until it reports off or five seconds, then turns this schedule's zones off unless another schedule or a remaining hold still wants them. Shared zones stay on. If the schedule never commanded the pump, or something else still wants that pump, the wait is skipped.

A manual on or off holds until the next start or stop of a schedule that includes that channel, or until Return to schedule. A manual on for a channel no schedule includes stays on until Return to schedule. A manual zone command does not start or stop the pump.

Deleting a yard object that a schedule still names is 409 `schedule_ref` and writes nothing. Deleting an active schedule disables it and removes the row once the pump-off wait reaches idle. If the process restarts during that wait, the disabled row remains until it is deleted again.

Schema version 3 adds `site`, `schedule`, and `schedule_runtime` (`phase`, `phase_deadline`, `suppressed_occurrence_start`, `occurrence_start`, `pump_started`). `phase_deadline` is the pump-off wait, not a deadline that starts the pump. Schema version 5 adds `schedule.colour`. Existing rows cycle through the five tokens in row order.

Tests: `server/tests/test_schedule.py` and the schedule cases in `server/tests/test_api.py`. The form payload is `web/src/schedules/form.test.ts`. The morning film is `web/src/schedules/film.test.ts` and `web/src/shell/ScheduleBar.test.tsx`.

Source: `domain/schedule.py`, `schedule_service.py`, `schedule_routes.py`, `web/src/schedules/`.
