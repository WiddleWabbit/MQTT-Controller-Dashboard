# Isometric view

The home view draws the layout as plain boxes with an orthographic camera. There is no model download and no loading bar. Three.js is a view over the yard data. It does not own layout, bindings, or desired state.

`web/src/yard/poses.ts` is pure and is what vitest runs. It does not construct a WebGL context.

- `blocksFromLayout` copies position, size, facing, and a colour token. It has no asset address.
- `homePose` looks at the scene from the +X +Y +Z side. Pitch is `asin(1 / sqrt(3))`. An empty yard frames a 32 by 32 ground. With objects, the ground is the rotated footprint plus a margin of 4, and still at least 32.
- `frontPose` sits on the front normal (facing 0 is `(0, 0, -1)`) and frames that face with padding 1.4. The camera does not fly there in this slice.
- `lerpPose` smoothsteps. `t` of 0 and 1 are the endpoints. The flight that uses it is a later slice.
- `editModeAvailable` is true only when the operator is signed in and the width is above 768. The edit button and the editor card are not mounted otherwise.

`web/src/yard/scene.ts` builds one scene: a cool light-gray ground, one shared `BoxGeometry`, one `MeshLambertMaterial` per colour token, a fill material, a highlight material, and one pump-on material. One ambient light and one directional light. The sun casts a soft shadow; the ground receives it and the blocks cast it. Tokens other than the accents are off-white, so the city reads as pale blocks on a pale ground. A tank with `fill_fraction` above 0 gets a blue fill on the inner floor. A zone whose solenoid reports `on` uses the blue `royal` token. A pump is peach-orange and, while it reports `on`, pulses `emissiveIntensity` on the existing material. Selecting a controller block recolours every object bound to that prefix in coral.

The yard canvas fills the viewport. The sidebar and the hardware card float above it. The scene is lit high-key, like a pale clay model. Lambert darkens a light of intensity 1 by π, so the ambient light is about two thirds of π and the sun makes up the rest. Shadowed faces stay light gray. Lit faces stay off-white. The sun's shadow is what separates the blocks from the ground. The yard is drawn in one pass from `GET /api/bootstrap`. The status socket connects after that commit. `web/src` does not name a model loader, a progress hook, or a suspense boundary.

The hardware list remains on the Hardware page. Linking is a dropdown there and on the selected block. Drag moves a block on the ground plane. The minimum corner is what is stored. The drag delta snaps with Python's half-to-even round, in `web/src/editor/edit.ts`. While a drag is in progress the camera stays on the pose it had when editing started, so the ground point under the pointer does not jump. Size is one integer field per axis, from 1 to 64. Rotate adds 90 degrees and wraps after 270. The palette adds the six object types. Save is `PUT /api/layout`.
