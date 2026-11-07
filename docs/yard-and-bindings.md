# Yard and bindings

The yard is the operator's scene: boxes with a position, a size, a facing, and a type. Bindings attach a tank, zone, pump, or controller block to one discovered channel or one controller prefix. Calibration turns a tank's raw sensor count into litres.

A new database is seeded with one of each bindable kind plus a shrub and a path, revision 1, and no bindings. The operator links hardware from the Hardware page or from a tank, zone, pump, or controller page. The editor is `web/src/editor/`. It is mounted only when the operator is signed in and the viewport is wider than 768. Save sends `PUT /api/layout` with the revision the editor loaded. A 409 replaces the draft with the stored document.

## Layout

`domain/yard.py` owns the document. Position and size snap to integers. Facing is only 0, 90, 180, or 270: facing 0 looks toward -Z, and facing increases by a right-handed quarter turn about +Y. `north` is degrees clockwise from that same -Z, one of 0, 45, 90, 135, 180, 225, 270, and 315. A document that omits it means 0. Any other value is rejected. At most 200 objects. Each edge is 1..64. Names are 1..80 characters and ids are 1..64 and unique. Colour is `slate`, `royal`, `green`, `blue`, `amber`, or `soil`.

Shape is `box`, `cylinder`, `rounded-cylinder`, `pump`, `garden-bed`, `pot`, or `thin-pots`. A missing shape is `box`, and a saved box omits the field. `pump` is legal only on a pump block. `garden-bed`, `pot`, and `thin-pots` are legal only on a zone. Those four keep a flat face. The yard draws a pump inside the size box as a centrifugal pump: a skid, a motor with a terminal box, a volute, a suction pipe along the width, and a discharge elbow toward the block's front. A garden bed is a low rectangular tray on the ground. The rim rises half the block height, and the soil sits halfway down that rim. A pot is tapered and inset from the size box, wider at the top, with a lip and a soil disc under the rim. A `thin-pots` block is a grid of shallow trays on the front face, local -Z. `pots_across` is how many run along the width, from 1 to 16, and `pot_rows` is how many run up the height, from 1 to 12. A missing count is 4 across and 3 rows, and a saved set writes both. Each tray is 75% of its column wide. Its height is 16/23 of that width, 80% of a Series 2 ThinPot, and its depth is 9/23 of that width. The depth never exceeds the block. The lip toward the centre of the block is 15% lower than the outer lip. The lowest row sits on the bottom of the block and the highest sits on the top. Rows between those two are spaced evenly, so three rows put one at the bottom, one in the middle, and one at the top. A single row stays centred. A taller block or fewer rows moves the trays and leaves their size alone. Counts on any other shape are rejected. The size box stays the hit target. Profile is `flat`, a fence (`flute` of `trapezoid`, `square`, or `sawtooth`), `grooves`, or `cross`. Grooves and cross use `form` of `rectangle` or `trapezoid`, plus `depth`, `width`, and `spacing`. A missing profile is flat, and a flat profile is omitted. Depth is 0.01..0.5, width is 0.02..2, and spacing is 0.04..4 and wider than the width. Those numbers are yard units. The fence is drawn as a thin sheet; the stored size is still the placement box. Grooves cut every vertical face. Cross cuts a grid on the faces.

`save_layout` requires the proposed revision to match the stored one, then stores revision + 1. A mismatch raises `RevisionConflict` and writes nothing. It does not look at schedules. `PUT /api/layout` calls `layout_delete_conflicts` before that write. When a removed object is still named by a schedule, the response is 409 `schedule_ref` with those schedule ids and the layout is left as it was. Retyping a block keeps the id, so it is not a schedule conflict. The engine skips a stored id that is no longer a zone or a pump. Removing an object drops its binding in the same transaction, stores an abandoned solenoid or pump off with no manual hold, and increments the binding revision only when a binding row was deleted. Changing a block to a type that cannot keep its row does the same.

A building stores `roof` of `shed` or `gable` with a `rise` of 1..16, and may store `extends_yard`. The rise is the height of the roof above the walls. `size.y` is the wall height. Omitted `extends_yard` means the shell is cut off at the lawn and the building does not enlarge the yard. `outline` is an optional list of local corners. Omitted, it is the rectangle of `size`. Each of the four corners can be cut once, and those two wall lengths can change. `open` lists the edges with no wall and is omitted when every edge is a wall. A crossed outline, a diagonal edge, a `pillars` field, and any of those fields on another type are rejected. A building cannot carry a shape, a profile, calibration, or source tanks. See `docs/building.md`.

A tank may store `capacity_litres`, `raw_empty`, and `raw_full`. Those stay with the tank when it is rebound. Other object types cannot carry them.

A pump may store `source_tank_ids`, the tanks it draws from, in list order. The field is omitted when empty. Each id must be a tank in the same document, with no duplicates. Another type that carries the field is rejected, as is an unknown id. Deleting or retyping a tank in the editor removes that id from every pump before save. Retyping a pump drops the list. The pump page edits it. `server/tests/test_yard.py` `test_pump_source_tanks_round_trip_and_reject_a_bad_list` stores two ids and rejects a bad list.

## Bindings

`validate_bindings` checks the whole set:

| Object | Binding |
| --- | --- |
| `tank` | one sensor channel |
| `zone` | one solenoid channel |
| `pump` | pump channel 1 on an `Online Pump` slot |
| `controller` | one registered prefix, no slot and no channel |
| `decor`, `plant`, `building` | nothing |

An object may stay unbound. A slot discovery has never seen is allowed. An online module of a different kind is `contradictory_kind`. Two objects cannot share one `(prefix, slot, channel)`. Two controller blocks cannot share one prefix.

`PUT /api/bindings` sends `{revision, items}` and requires a session. A stale revision is 409 `binding_revision_conflict` with the current rows. Success is 204 and the stored revision increases by one. Rebinding or clearing a zone or pump stores the abandoned channel off with no manual hold, in the same transaction, and publishes that slot's mask or that pump's `off` when the mask is legal.

Deleting a controller that a binding still names is 409 `binding`.

## Calibration

```text
span = raw_full - raw_empty
fraction = (raw - raw_empty) / span
litres = clamp(fraction * capacity, 0, capacity)
```

A negative span inverts the scale. Empty 4000, full 1000, capacity 1000, raw 2500 is 500 litres. `disconnected` and `unavailable` have no litres and a fill of 0. Equal raw points, a missing point, a missing capacity, or `connected` without a raw value leave litres empty, fill 0, and keep the raw integer when one was parsed.

The live snapshot's `levels` array is one row per tank. The page does not recompute the span.

## Tests

`server/tests/test_yard.py` (`test_north_defaults_to_zero_and_keeps_an_eighth_turn`, `test_older_layout_blob_has_no_north`), `test_bindings.py`, and `test_calibration.py`. `test_api.py` `test_layout_north_survives_reopen` stores 90 and reads it back after the process opens the file again. The compass and the sun direction are `web/src/yard/frame.test.ts`, `Compass.test.tsx`, `north.test.ts`, and `scene.test.ts`. API coverage is in `test_api.py` (`test_bootstrap_returns_the_seeded_yard_and_live_snapshot`, `test_binding_revision_is_one_integer`, `test_rebind_turns_the_abandoned_solenoid_off`, `test_layout_put_uses_the_revision_and_snaps`, `test_deleting_a_zone_turns_the_abandoned_solenoid_off`, `test_retyping_decor_to_a_tank_keeps_the_block`, `test_retyping_a_tank_to_decor_rejects_leftover_calibration`, `test_retyping_a_bound_zone_drops_the_solenoid`). The editor tests are `web/src/editor/edit.test.ts`, `handles.test.ts`, `gizmo.test.ts`, and `Editor.test.tsx`: drag snap, resize limits, the quarter turn, the size arrow keeping the opposite face put at facing 90, the handle directions, the channel filter, the three editor tabs, and the rule that the editor is not mounted at 768 or while logged out. `web/src/yard/profile.test.ts` checks the fence rib, the groove land, and the Custom Orb wave. `web/src/yard/body.test.ts` checks that a fence is a thin sheet, a flat rectangle stays on the shared box, a pump stays inside its box with a skid, a front outlet, and a suction end, a garden bed keeps its soil below the rim, and a pot is wider at the lip than the foot. `server/tests/test_yard.py` `test_shape_and_profile_default_to_a_flat_box_and_round_trip` stores a fence and rejects a bad groove. `test_pump_shape_is_only_legal_on_a_pump` stores the pump shape on a pump and rejects it on a zone or with a fence. `test_zone_bed_and_pot_are_only_legal_on_a_zone` stores those two shapes on a zone and rejects them on a pump, a tank, or a decor, and with a fence. `web/src/yard/scene.test.ts` checks that an idle block paints its own token and that a fence mesh is separate from the shared box. `web/src/yard/walk.test.ts` orders a type by name, wraps the arrows, and checks that a flight is still easing at 150 ms and done at 600 ms. `web/src/yard/ObjectPage.test.tsx` checks that zone command rings are hidden until login, that the zone page says it does not run the pump, that a held control shows Overridden, and that a faulted pump offers Reset. History ranges appear after the History icon. The log follows `GET /api/objects/{object_id}/log`.
