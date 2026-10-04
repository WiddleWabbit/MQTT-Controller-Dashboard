# Persistence

One SQLite file in WAL mode, `synchronous=NORMAL`, foreign keys on, busy timeout 5 seconds. The domain does not open it. `persistence/repository.py` does, on the asyncio thread. Routes that touch it are `async def` so they are not run on FastAPI's thread pool.

Schema version 1 holds `operator`, `session`, `controller`, `slot_cache`, `channel_cache`, `desired_solenoid`, and `desired_pump`. The operator row is the argon2id hash. The session row stores the SHA-256 of the cookie, not the cookie. An empty controller table is filled from `[mqtt] prefixes` once; later prefixes come from the logged-in page.

Version 2, in `persistence/migrations.py`, adds `layout` (one JSON document and a revision), `binding_set` (one revision for the whole set), and `binding` (one row per linked object). A new file, and a version 1 file opened by this process, are seeded with the starter yard and binding revision 1. Replacing the binding set increments that one integer and, in the same transaction, writes any solenoid or pump row the rebind turned off.

The hardware cache is overwritten by MQTT so a restart can show the last report before the retained burst. It does not confirm a solenoid count. Desired bits are committed before a command is published. Reopening the file keeps them. The process copies the yard into memory at startup and after a binding or layout save, so a live read does not use the SQLite connection from another thread. A layout save that drops a binding writes that channel off in the same transaction.

Version 3 adds `site` (timezone, latitude, longitude; both coordinates null or both set), `schedule` (days as `days_mask`, zone ids as JSON, one pump object id), and `schedule_runtime` (phase, the pump-off deadline, both occurrence instants, and whether this run commanded the pump). A new file and a version 2 file opened by this process migrate to 3. The site row starts as `UTC` with null coordinates. Runtime is written only when its persisted fields change, so the one-second tick does not rewrite SQLite while a schedule sits still. `tzdata` is a dependency because Windows has no system time-zone database. History tables are not created yet.
