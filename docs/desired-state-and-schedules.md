# Desired state and schedules

Desired state is what the dashboard wants a pump or a solenoid to be. It is stored in SQLite and loaded on startup. Reported state is what the controller last published. The repeater publishes desired state every 60 seconds, and again immediately when a bit changes, so the firmware safety windows stay open. An all-off heartbeat is normal. Stopping the process publishes nothing.

There is no schedule engine in this slice. A channel is on only while a manual hold says so. A pump whose latest report is `fault` is published as `off`, and On is rejected until Reset. Reset publishes `off`, then one `reset`, and latches the pump off until the operator commands On. The heartbeat never repeats `reset`.

A solenoid mask is published only at the last confirmed output count. The count is confirmed by a retained inventory reply, `{prefix}/slot/N/solenoids`, whose first number is the output count and whose later numbers are the wired outputs (`4 1 2 4`). An unwired output is still a word in the mask, and that word is `off`. Until that reply arrives the dashboard publishes `{prefix}/solenoids/connected` with payload `N` immediately and every 180 seconds. That query is not a desired-state command. A board that does not answer is still confirmed at the end of a later poll cycle, not by a quiet gap. A higher channel, or a hole inside a walk-confirmed count, omits that slot. The page says the slot cannot be commanded yet, and the live document lists it in `cutoff_unprotected`. A sibling slot is still published. A command sent before the count is legal is stored and the API returns 202 `{"pending_hardware": true}`.

A zone command publishes that slot's solenoid mask only. It does not publish a pump topic.

Schedules, and Return to schedule, are specified in `docs/DESIGN.md` under "Schedules" and arrive in a later slice.
