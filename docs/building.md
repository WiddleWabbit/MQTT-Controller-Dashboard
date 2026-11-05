# Building

A building is scenery on the yard: a house at the back, or a shed in the garden. It is one block. It has no binding, no schedule, and no page of its own. Clicking it does not open a walk-up page.

The plan is an orthogonal outline. A missing outline is the rectangle of `size`. Each of the four box corners can have one rectangular bite, and the two walls of that bite can be made longer or shorter. A second bite on the same corner is not added. `size.y` is the wall height. The walls are a hollow shell 0.4 thick, so the lawn shows through. The roof sits above the walls. An edge can be open. One ridge is enough: the roof is the shed or gable over that box, clipped to the outline, so a notch stays open to the sky.

## Roof

`roof.kind` is `shed` or `gable`. `roof.rise` is how far the high point stands above the walls, from 1 to 16. A missing roof is rejected. The low edge of a shed is the front, the side facing 0 looks toward. A gable ridge runs across the front, through the middle of the plan. Turning the block with the usual quarter turn turns the roof with it.

## The lawn

`extends_yard` is omitted when false. The building is then left out of the ground and the home camera. Its shell stops at the lawn edge those other blocks already produce, including the usual margin. A side that crosses that edge ends there, and the cut stays open. The part past that edge is drawn pale while Edit yard is open, so the true size can still be dragged, and it continues the same sides. In the ordinary view that part is absent.

`extends_yard: true` joins the building to the lawn. The ground grows to include it, and the whole plan is drawn. A building that already sits inside the lawn looks the same either way.

Schedule lines go around the part that lies on the lawn. The notch of an L is not an obstacle. A building that misses the lawn entirely is not an obstacle.

## The view

The camera is orthographic. Walls and the roof are decided from the direction toward the camera, not stored. The shell is rebuilt when that direction changes by about 4°. A close-up zoom stays on the same diagonal, so it keeps the mesh already drawn. The shadow map is redrawn with that shell, and a camera move that leaves the shell alone keeps the map.

The points kept visible are the four ground corners of every block that is not a building, and the top corners of each tank, zone, pump, and controller. A plant does not pull a wall down. A yard that contains only a building protects nothing, so the shell stays at full height.

A wall that a view line meets drops to just under that line, and no lower than a short sill: the smaller of 0.6 and a quarter of the wall height. Every solid wall then uses that lowest top, including a side the line misses. From the garden side a house behind the lawn stays tall and keeps its roof. The roof is left off when the outline stands between the yard and the camera, even when the sight line clears the ridge. A ray through a notch does not drop the roof. From the house side the walls share the low top. A lowered shell stays down until the clearance rises by 0.3, so a slow orbit does not flicker. While Edit yard is open, the outline and the arrows draw in front of the shell. The pale piece past the lawn keeps the full wall height, and it continues the real sides only. An open edge is drawn on neither piece.

## Where it is stored

`domain/yard.py` checks the document. The editor fields are in `web/src/editor/`. The shell is planned in `web/src/yard/building.ts` and drawn by `web/src/yard/scene.ts`. The lawn skip is `countsTowardYard` in `web/src/yard/poses.ts`.

## Tests

`server/tests/test_yard.py` `test_building_roof_round_trip_and_rejects_a_bad_roof` stores a gable, omits the extend flag when it is off, and rejects a bad roof, a roof on a zone, a cylinder, and a fence. `test_building_plan_round_trip_and_rejects_a_bad_plan` stores an L and an opening, omits a rectangle outline, and rejects a crossed plan, a diagonal, a `pillars` field, and a plan on a zone. `server/tests/test_bindings.py` `test_building_rejects_a_binding` rejects a channel. `web/src/yard/building.test.ts` checks the shed and the gable, the garden side against the house side, a foreground roof the sight line clears, the open lawn cut, the edit ghost, the hold, an L with the notch open to the sky, an open edge, and the 4° shell bucket. A zoom along one diagonal stays in that bucket. `web/src/editor/gizmo.test.ts` checks that the outline and the arrows draw in front of the shell. `web/src/yard/poses.test.ts` checks that a building stays out of the frame until it extends the yard. `web/src/yard/route.test.ts` checks the on-lawn obstacle and the notch. `web/src/editor/edit.test.ts` and `Editor.test.tsx` check the roof controls, the wall height, one adjustable bite on each corner, and the open edge.
