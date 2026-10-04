# Web UI

The home page is the isometric yard, drawn edge to edge. A sidebar floats on the left of the map with Yard, Hardware, the broker line, and sign-in. Hardware opens as a card beside that sidebar. The React application reads `GET /api/bootstrap` first, draws that document, then opens one WebSocket. It does not open MQTT.

Logged out, both pages are read-only. Logged in on a viewport wider than 768, the sidebar has Edit yard. That opens a card on the right: a type box, one Add block button, six colour swatches, per-axis size, a 90 degree rotate, and Save. On the map, the selected block fades to half opacity and shows a translucent blue arrow per edge, a move handle above it, and one rotate button off to the side. The card is not mounted on a narrow viewport. A tank's link lists sensor channels only. A new block has to be saved before it can be linked. Logged in, the hardware page can also link a discovered channel to a yard object with a dropdown, and each confirmed solenoid has On and Off. Each pump has On, Off, and Reset when the payload is `fault`. A zone command body is `{state}` and has no pump field. Desired and reported values are both shown. A slot in `cutoff_unprotected` says it cannot be commanded yet. A link whose module kind no longer matches the slot says so.

`web/src/live/applySnapshot.ts` replaces the previous snapshot with the server document. `channelShowsStale` is the stale badge. `slotShowsStale` is always false: slot lines are not badged for age. `StatusPage` lists each configured prefix, its four slots, and the channels last reported under them.

Vite proxies `/api` and the WebSocket to `http://127.0.0.1:8080`, so the browser stays on the Vite origin during development.

Tests: `web/src/live/applySnapshot.test.ts`, `web/src/live/commands.test.ts`, `web/src/StatusPage.test.tsx`, `web/src/yard/`, and `web/src/editor/`. They do not start a browser GL context. The scene test builds a Three.js scene graph in Node.

The HTTP document is in `docs/api.md`. The yard camera and materials are in `docs/isometric-view.md`. Later pages are specified in `docs/DESIGN.md` under "PR Plan".
