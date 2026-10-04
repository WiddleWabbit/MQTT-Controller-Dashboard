# Isometric view

The home view draws the layout as plain boxes with an orthographic camera. There is no model download and no loading bar. Three.js is a view over the yard data. It does not own layout, bindings, or desired state.

`web/src/yard/poses.ts` is pure and is what vitest runs. It does not construct a WebGL context.

- `blocksFromLayout` copies position, size, facing, and a colour token. It has no asset address.
- `homePose` looks at the scene from the +X +Y +Z side. Pitch is `asin(1 / sqrt(3))`. An empty yard frames a 32 by 32 ground. With objects, the ground is the rotated footprint plus a margin of 4, and still at least 32.
- `frontPose` sits on the front normal (facing 0 is `(0, 0, -1)`) and frames that face with padding 1.4. The camera does not fly there in this slice.
- `lerpPose` smoothsteps. `t` of 0 and 1 are the endpoints. The flight that uses it is a later slice.
- `editModeAvailable` is true only when the operator is signed in and the width is above 768. The edit button and the editor card are not mounted otherwise.

`web/src/yard/scene.ts` builds one scene: a cool light-gray ground, one shared `BoxGeometry`, one `MeshLambertMaterial` per colour token, a fill material, and a highlight material. One ambient light and one directional light. The sun casts a soft shadow; the ground receives it and the blocks cast it. Each token is its own light colour: slate, royal, green, blue, amber, and soil. A tank with `fill_fraction` above 0 gets a blue fill on the inner floor. A zone whose solenoid reports `on` switches to royal, whatever token it stores. A pump that reports `on` keeps its own token and pulses `emissiveIntensity`. Selecting a controller block recolours every object bound to that prefix in coral.

The yard canvas fills the viewport. The sidebar and the hardware card float above it. The scene is lit high-key. Lambert darkens a light of intensity 1 by π, so the ambient light is about two thirds of π and the sun makes up the rest. Shadowed faces stay light gray. The yard is drawn in one pass from `GET /api/bootstrap`. The status socket connects after that commit. `web/src` does not name a model loader, a progress hook, or a suspense boundary.

The hardware list remains on the Hardware page. Linking is a dropdown there and on the selected block. While editing, the selected block is drawn at half opacity, with a dark outline and translucent blue handles: one arrow on each local edge, a four-way move handle above the block on the camera side, and two curved rotate buttons higher up and spaced apart. Clicking the block selects it. Dragging the move handle slides it on the ground plane `y = 0`. Dragging a size arrow changes that edge and leaves the opposite face put, including after a quarter turn. The length snaps from 1 to 64 with Python's half-to-even round, in `web/src/editor/edit.ts` and `web/src/editor/handles.ts`. The number fields change the same edges. The card's Rotate 90° button steps facing forward. The two curved buttons step it either way. While a drag is in progress the camera stays on the pose it had when editing started. The palette adds the six object types. The colour control is six round swatches. Save is `PUT /api/layout`.
