import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Editor, EditorFrame } from "./Editor";
import type { BindingItem, SceneObject, YardLayout } from "../yard/types";

/**
 * Markup of one editor tab panel.
 *
 * @param html - Rendered editor.
 * @param name - Panel name.
 * @returns The panel, up to the next panel or the save row.
 */
function panel(html: string, name: string): string {
  const start = html.indexOf(`data-panel="${name}"`);
  if (start < 0) {
    return "";
  }
  const next = html.indexOf("data-panel=", start + 12);
  const actions = html.indexOf('class="editor-actions"');
  const end = next === -1 ? actions : Math.min(next, actions === -1 ? next : actions);
  return html.slice(start, end === -1 ? undefined : end);
}

const tank: SceneObject = {
  id: "tank-1",
  type: "tank",
  name: "Main",
  position: { x: 0, y: 0, z: 0 },
  size: { x: 3, y: 3, z: 3 },
  facing: 0,
  colour: "blue",
};

const layout: YardLayout = { revision: 1, objects: [tank] };

/**
 * Render the editor with the handlers the tests do not use.
 *
 * @param props - Draft, selection, and any bindings.
 * @returns Static markup.
 */
function editor(props: { draft: YardLayout; selectedId: string | null; bindings?: BindingItem[] }): string {
  return renderToStaticMarkup(
    <Editor
      draft={props.draft}
      selectedId={props.selectedId}
      bindings={props.bindings ?? []}
      notice=""
      onAdd={() => undefined}
      onChange={() => undefined}
      onDelete={() => undefined}
      onSave={() => undefined}
      onCancel={() => undefined}
    />,
  );
}

describe("Editor", () => {
  it("keeps the draft reminder and hides an empty one", () => {
    const shown = renderToStaticMarkup(
      <Editor
        draft={layout}
        selectedId={null}
        bindings={[]}
        notice="Updated in this edit. Save the yard to keep it."
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(shown).toContain("Updated in this edit. Save the yard to keep it.");
    expect(shown).toContain('class="notice"');
    expect(editor({ draft: layout, selectedId: null })).not.toContain("Save the yard to keep it.");
    expect(editor({ draft: layout, selectedId: null })).not.toContain('class="notice"');
  });
});

describe("EditorFrame", () => {
  it("mounts nothing at 768px or when logged out", () => {
    expect(
      renderToStaticMarkup(
        <EditorFrame widthPx={768} authenticated={true}>
          <p>palette</p>
        </EditorFrame>,
      ),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        <EditorFrame widthPx={1024} authenticated={false}>
          <p>palette</p>
        </EditorFrame>,
      ),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        <EditorFrame widthPx={1024} authenticated={true}>
          <button type="button">Tank</button>
        </EditorFrame>,
      ),
    ).toContain("Tank");
  });
});

describe("Editor", () => {
  it("offers one type group and an add button, and no hardware list", () => {
    const html = editor({ draft: layout, selectedId: "tank-1" });
    expect(html).toContain('aria-label="Type"');
    expect(html).toContain("Add block");
    for (const label of ["Tank", "Zone", "Pump", "Controller", "Plant", "Decor", "Building"]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain("well sensor");
    expect(html).not.toContain("bed solenoid");
    expect(html).not.toContain('aria-label="Link"');
    expect(html).not.toContain('aria-label="Colour"');
  });

  it("has a block type dropdown separate from the add group", () => {
    const decor: SceneObject = {
      ...tank,
      id: "path",
      type: "decor",
      name: "Path",
      colour: "soil",
    };
    const html = editor({ draft: { revision: 1, objects: [decor] }, selectedId: "path" });
    expect(html).toContain('aria-label="Type"');
    const block = html.slice(html.indexOf('aria-label="Block type"'));
    expect(block).toContain('value="decor" selected=""');
    expect(block).toContain("Tank");
    const types = panel(html, "yard");
    expect(types).toContain('aria-pressed="true"');
    expect(types).toContain("Decor");
  });

  it("names the block and shows a linked chip only when a binding exists", () => {
    const bare = editor({ draft: layout, selectedId: "tank-1" });
    expect(bare).toContain('aria-label="Name"');
    expect(bare).toContain('value="Main"');
    expect(bare).not.toContain(">Linked<");
    const linked = editor({
      draft: layout,
      selectedId: "tank-1",
      bindings: [{ object_id: "tank-1", prefix: "watering", slot: 1, channel: 2, kind: "sensor" }],
    });
    expect(linked).toContain(">Linked<");
    expect(linked).toContain('aria-label="Rotate 90°"');
    expect(linked).toContain('aria-label="Delete"');
  });

  it("puts appearance third and keeps add-block on the yard tab", () => {
    const html = editor({ draft: layout, selectedId: "tank-1" });
    const yard = html.indexOf('aria-label="Yard"');
    const place = html.indexOf('aria-label="Place"');
    const appearance = html.indexOf('aria-label="Appearance"');
    expect(yard).toBeGreaterThan(-1);
    expect(yard).toBeLessThan(place);
    expect(place).toBeLessThan(appearance);
    expect(html).not.toContain('aria-label="Link"');
    expect(html.indexOf('class="editor-actions"')).toBeGreaterThan(appearance);
    const body = html.slice(html.indexOf('class="editor-body"'), html.indexOf('class="editor-actions"'));
    expect(body).toContain('data-panel="place"');
    expect(html).not.toContain('class="sheet"');
    const placePanel = panel(html, "place");
    expect(placePanel).not.toContain("hidden");
    expect(placePanel).toContain("Block type");
    expect(placePanel).toContain('aria-label="Position X"');
    expect(placePanel).toContain('aria-label="Size X"');
    expect(placePanel).not.toContain("Rotate 90°");
    const yardPanel = panel(html, "yard");
    expect(yardPanel).toContain("hidden");
    expect(yardPanel).toContain("Add block");
    const look = panel(html, "appearance");
    expect(look).toContain("hidden");
    expect(look).toContain("Rectangle");
    expect(look).toContain("Cylinder");
    expect(look).toContain("Rounded cylinder");
    expect(look).not.toContain("Garden bed");
    expect(look).not.toContain("Thin pots");
    expect(look).not.toContain("Pot");
    expect(look).toContain("Fence");
    expect(look).toContain("Cross");
    expect(look).not.toContain("Custom Orb");
    expect(look).not.toContain("A thin sheet");
    expect(look).not.toContain('aria-label="blue"');
    expect(look).not.toContain('aria-label="Colour"');
  });

  it("offers the pump shape only on a pump and hides the surface once it is chosen", () => {
    const pump: SceneObject = { ...tank, id: "pump-1", type: "pump", name: "House", colour: "amber" };
    const pumpLook = panel(editor({ draft: { revision: 1, objects: [pump] }, selectedId: "pump-1" }), "appearance");
    expect(pumpLook.indexOf("Rectangle")).toBeGreaterThan(-1);
    expect(pumpLook.indexOf("Cylinder")).toBeGreaterThan(pumpLook.indexOf("Rectangle"));
    expect(pumpLook.indexOf("Pump")).toBeGreaterThan(pumpLook.indexOf("Cylinder"));
    expect(pumpLook).not.toContain("Rounded cylinder");
    expect(pumpLook).not.toContain("Garden bed");
    expect(pumpLook).not.toContain("Thin pots");
    expect(pumpLook).not.toContain("Pot");
    expect(pumpLook).toContain("Fence");
    const zone: SceneObject = { ...tank, id: "bed", type: "zone", name: "Bed", colour: "green" };
    const zoneLook = panel(editor({ draft: { revision: 1, objects: [zone] }, selectedId: "bed" }), "appearance");
    expect(zoneLook).toContain("Rectangle");
    expect(zoneLook).toContain("Rounded cylinder");
    expect(zoneLook).toContain("Garden bed");
    expect(zoneLook).toContain("Pot");
    expect(zoneLook).toContain("Thin pots");
    expect(zoneLook).not.toContain("Pump");
    const chosen = panel(
      editor({ draft: { revision: 1, objects: [{ ...pump, shape: "pump" }] }, selectedId: "pump-1" }),
      "appearance",
    );
    expect(chosen).toContain("Pump");
    expect(chosen).not.toContain("Fence");
    expect(chosen).not.toContain("Flat");
    for (const shape of ["garden-bed", "pot"] as const) {
      const plantedLook = panel(
        editor({ draft: { revision: 1, objects: [{ ...zone, shape }] }, selectedId: "bed" }),
        "appearance",
      );
      expect(plantedLook).not.toContain("Fence");
      expect(plantedLook).not.toContain("Flat");
    }
    const potsLook = panel(
      editor({
        draft: {
          revision: 1,
          objects: [{ ...zone, shape: "thin-pots", pots_across: 8, pot_rows: 5 }],
        },
        selectedId: "bed",
      }),
      "appearance",
    );
    expect(potsLook).toContain("Thin pots");
    expect(potsLook.indexOf(">Pots<")).toBeGreaterThan(potsLook.indexOf('aria-label="Shape"'));
    expect(potsLook).toContain('aria-label="Across"');
    expect(potsLook).toContain('aria-label="Rows"');
    expect(potsLook).toContain('value="8"');
    expect(potsLook).toContain('value="5"');
    expect(potsLook).not.toContain("Fence");
    expect(potsLook).not.toContain("Flat");
  });

  it("offers a trellis, a tree, and a shrub on a plant and a zone", () => {
    const plant: SceneObject = { ...tank, id: "plant-1", type: "plant", name: "Bay", colour: "green" };
    const plantLook = panel(editor({ draft: { revision: 1, objects: [plant] }, selectedId: "plant-1" }), "appearance");
    expect(plantLook).toContain("Trellis");
    expect(plantLook).toContain("Tree");
    expect(plantLook).toContain("Shrub");
    expect(plantLook).not.toContain("Garden bed");
    expect(plantLook).not.toContain("Pump");
    const zone: SceneObject = { ...tank, id: "bed", type: "zone", name: "Bed", colour: "green" };
    const zoneLook = panel(editor({ draft: { revision: 1, objects: [zone] }, selectedId: "bed" }), "appearance");
    expect(zoneLook).toContain("Trellis");
    expect(zoneLook).toContain("Tree");
    expect(zoneLook).toContain("Shrub");
    const tankLook = panel(editor({ draft: { revision: 1, objects: [tank] }, selectedId: "tank-1" }), "appearance");
    expect(tankLook).not.toContain("Trellis");
    expect(tankLook).not.toContain(">Tree<");
    expect(tankLook).not.toContain("Shrub");
    const grown = panel(
      editor({
        draft: { revision: 1, objects: [{ ...zone, shape: "tree", growth: "mid" }] },
        selectedId: "bed",
      }),
      "appearance",
    );
    expect(grown).toContain('aria-label="Growth"');
    expect(grown).toContain("Small");
    expect(grown).toContain("Mid");
    expect(grown).toContain("Full");
    expect(grown).toContain('aria-pressed="true">Mid');
    expect(grown).not.toContain("Uprights");
    expect(grown).not.toContain("Fence");
    expect(grown).not.toContain("Flat");
    const trellis = panel(
      editor({
        draft: { revision: 1, objects: [{ ...zone, shape: "trellis", growth: "full", uprights: 11 }] },
        selectedId: "bed",
      }),
      "appearance",
    );
    expect(trellis).toContain('aria-label="Uprights"');
    expect(trellis).toContain('value="11"');
    const bare = panel(
      editor({
        draft: { revision: 1, objects: [{ ...zone, shape: "trellis" }] },
        selectedId: "bed",
      }),
      "appearance",
    );
    expect(bare).toContain('value="8"');
  });

  it("shows fence flutes and groove measurements below the surface", () => {
    const look = panel(
      editor({
        draft: {
          revision: 1,
          objects: [{ ...tank, profile: { kind: "fence", flute: "trapezoid" } }],
        },
        selectedId: "tank-1",
      }),
      "appearance",
    );
    expect(look).toContain("Sawtooth");
    expect(look).toContain("Square");
    expect(look.indexOf(">Flute<")).toBeGreaterThan(look.indexOf('aria-label="Surface"'));
    expect(look).not.toContain('aria-label="Groove depth"');
    expect(look).not.toContain("A thin sheet");

    const groovePanel = panel(
      editor({
        draft: {
          revision: 1,
          objects: [
            {
              ...tank,
              profile: { kind: "grooves", form: "trapezoid", depth: 0.06, width: 0.12, spacing: 0.4 },
            },
          ],
        },
        selectedId: "tank-1",
      }),
      "appearance",
    );
    expect(groovePanel.indexOf(">Cut<")).toBeGreaterThan(groovePanel.indexOf('aria-label="Surface"'));
    expect(groovePanel).toContain('aria-label="Groove depth"');
    expect(groovePanel).toContain('aria-label="Groove width"');
    expect(groovePanel).toContain('aria-label="Groove spacing"');
    expect(groovePanel).not.toContain("Sawtooth");
  });

  it("disables the block tabs until something is selected", () => {
    const html = editor({ draft: layout, selectedId: null });
    expect(html).toMatch(/aria-label="Place"[^>]*disabled=""/);
    expect(html).toMatch(/aria-label="Appearance"[^>]*disabled=""/);
    expect(html).not.toContain('aria-label="Link"');
    expect(html).toContain("Add block");
    expect(html).not.toContain("Block type");
    expect(html).toContain("Select a block, or add one.");
  });

  it("offers a wall height, a shed or a gable, and the yard edge for a building", () => {
    const html = editor({
      draft: {
        revision: 1,
        objects: [
          {
            ...tank,
            id: "house",
            type: "building",
            name: "House",
            colour: "slate",
            size: { x: 8, y: 4, z: 6 },
            roof: { kind: "shed", rise: 2 },
          },
        ],
      },
      selectedId: "house",
    });
    const place = panel(html, "place");
    expect(place).toContain("Wall height");
    const look = panel(html, "appearance");
    expect(look).toContain("Shed");
    expect(look).toContain("Gable");
    expect(look).toContain("Roof rise");
    expect(look).toContain("Extend the yard");
    expect(look).toContain("Cut Front left");
    expect(look).toContain("Cut Back right");
    expect(look).toContain("Open edge");
    expect(look).not.toContain("Post");
    expect(look).not.toContain("Fence");
    expect(look).not.toContain('aria-label="slate"');
    expect(html).not.toContain("This block does not link to hardware.");
  });
});
