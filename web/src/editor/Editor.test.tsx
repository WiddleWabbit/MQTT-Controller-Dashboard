import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Editor, EditorFrame } from "./Editor";
import type { HardwareChoice } from "./edit";
import type { SceneObject, YardLayout } from "../yard/types";

function panelTag(html: string, name: string): string {
  return new RegExp(`<div[^>]*data-panel="${name}"[^>]*>`).exec(html)?.[0] ?? "";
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

const choices: HardwareChoice[] = [
  { prefix: "watering", slot: 1, channel: 2, kind: "sensor", label: "well sensor" },
  { prefix: "watering", slot: 1, channel: 1, kind: "solenoid", label: "bed solenoid" },
];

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
  it("offers one type box and an add button, and only sensor channels for a tank", () => {
    const html = renderToStaticMarkup(
      <Editor
        draft={layout}
        selectedId="tank-1"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Type"');
    expect(html).toContain("Add block");
    for (const label of ["Tank", "Zone", "Pump", "Controller", "Plant", "Decor", "Building"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("well sensor");
    expect(html).not.toContain("bed solenoid");
  });

  it("has a block type dropdown separate from the add box", () => {
    const decor: SceneObject = {
      ...tank,
      id: "path",
      type: "decor",
      name: "Path",
      colour: "soil",
    };
    const html = renderToStaticMarkup(
      <Editor
        draft={{ revision: 1, objects: [decor] }}
        selectedId="path"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Type"');
    const block = html.slice(html.indexOf('aria-label="Block type"'));
    expect(block).toContain('value="decor" selected=""');
    expect(block).toContain("Tank");
  });

  it("hides a link the selected type cannot keep", () => {
    const zone: SceneObject = {
      ...tank,
      id: "bed",
      type: "zone",
      name: "Bed",
      colour: "green",
    };
    const html = renderToStaticMarkup(
      <Editor
        draft={{ revision: 1, objects: [zone] }}
        selectedId="bed"
        choices={choices}
        bindings={[
          { object_id: "bed", prefix: "watering", slot: 1, channel: 2, kind: "sensor" },
        ]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain("bed solenoid");
    expect(html).not.toContain("watering sensor 1.2");
  });

  it("puts appearance third and keeps add-block on the yard tab", () => {
    const html = renderToStaticMarkup(
      <Editor
        draft={layout}
        selectedId="tank-1"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const yard = html.indexOf('aria-label="Yard"');
    const place = html.indexOf('aria-label="Place"');
    const appearance = html.indexOf('aria-label="Appearance"');
    const link = html.indexOf('aria-label="Link"');
    expect(yard).toBeGreaterThan(-1);
    expect(yard).toBeLessThan(place);
    expect(place).toBeLessThan(appearance);
    expect(appearance).toBeLessThan(link);
    const placePanel = html.slice(html.indexOf('data-panel="place"'), html.indexOf('data-panel="appearance"'));
    expect(panelTag(html, "place")).not.toContain("hidden");
    expect(placePanel).toContain("Block type");
    expect(placePanel).toContain('aria-label="Position X"');
    expect(placePanel).toContain('aria-label="Size X"');
    expect(placePanel).toContain("Rotate 90°");
    const yardPanel = html.slice(html.indexOf('data-panel="yard"'), html.indexOf('data-panel="place"'));
    expect(panelTag(html, "yard")).toContain("hidden");
    expect(yardPanel).toContain("Add block");
    const look = html.slice(html.indexOf('data-panel="appearance"'), html.indexOf('data-panel="link"'));
    expect(panelTag(html, "appearance")).toContain("hidden");
    expect(look).toContain("Rectangle");
    expect(look).toContain("Cylinder");
    expect(look).toContain("Rounded cylinder");
    expect(look).not.toContain("Garden bed");
    expect(look).not.toContain("Pot");
    expect(look).toContain("Fence");
    expect(look).toContain("Cross");
    expect(look).not.toContain("Custom Orb");
    expect(look).not.toContain("A thin sheet");
    expect(look).toContain('aria-label="blue"');
  });

  it("offers the pump shape only on a pump and hides the surface once it is chosen", () => {
    const pump: SceneObject = { ...tank, id: "pump-1", type: "pump", name: "House", colour: "amber" };
    const pumpHtml = renderToStaticMarkup(
      <Editor
        draft={{ revision: 1, objects: [pump] }}
        selectedId="pump-1"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const pumpLook = pumpHtml.slice(pumpHtml.indexOf('data-panel="appearance"'), pumpHtml.indexOf('data-panel="link"'));
    expect(pumpLook.indexOf("Rectangle")).toBeGreaterThan(-1);
    expect(pumpLook.indexOf("Cylinder")).toBeGreaterThan(pumpLook.indexOf("Rectangle"));
    expect(pumpLook.indexOf("Pump")).toBeGreaterThan(pumpLook.indexOf("Cylinder"));
    expect(pumpLook).not.toContain("Rounded cylinder");
    expect(pumpLook).not.toContain("Garden bed");
    expect(pumpLook).not.toContain("Pot");
    expect(pumpLook).toContain("Fence");
    const zone: SceneObject = { ...tank, id: "bed", type: "zone", name: "Bed", colour: "green" };
    const zoneHtml = renderToStaticMarkup(
      <Editor
        draft={{ revision: 1, objects: [zone] }}
        selectedId="bed"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const zoneLook = zoneHtml.slice(zoneHtml.indexOf('data-panel="appearance"'), zoneHtml.indexOf('data-panel="link"'));
    expect(zoneLook).toContain("Rectangle");
    expect(zoneLook).toContain("Rounded cylinder");
    expect(zoneLook).toContain("Garden bed");
    expect(zoneLook).toContain("Pot");
    expect(zoneLook).not.toContain("Pump");
    const chosenHtml = renderToStaticMarkup(
      <Editor
        draft={{ revision: 1, objects: [{ ...pump, shape: "pump" }] }}
        selectedId="pump-1"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const chosen = chosenHtml.slice(
      chosenHtml.indexOf('data-panel="appearance"'),
      chosenHtml.indexOf('data-panel="link"'),
    );
    expect(chosen).toContain("Pump");
    expect(chosen).not.toContain("Fence");
    expect(chosen).not.toContain("Flat");
    for (const shape of ["garden-bed", "pot"] as const) {
      const planted = renderToStaticMarkup(
        <Editor
          draft={{ revision: 1, objects: [{ ...zone, shape }] }}
          selectedId="bed"
          choices={choices}
          bindings={[]}
          notice=""
          onAdd={() => undefined}
          onChange={() => undefined}
          onDelete={() => undefined}
          onBind={() => undefined}
          onSave={() => undefined}
          onCancel={() => undefined}
        />,
      );
      const plantedLook = planted.slice(planted.indexOf('data-panel="appearance"'), planted.indexOf('data-panel="link"'));
      expect(plantedLook).not.toContain("Fence");
      expect(plantedLook).not.toContain("Flat");
    }
  });

  it("shows fence flutes and groove measurements on the appearance tab", () => {
    const fence = renderToStaticMarkup(
      <Editor
        draft={{
          revision: 1,
          objects: [{ ...tank, profile: { kind: "fence", flute: "trapezoid" } }],
        }}
        selectedId="tank-1"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const look = fence.slice(fence.indexOf('data-panel="appearance"'), fence.indexOf('data-panel="link"'));
    expect(look).toContain("Sawtooth");
    expect(look).toContain("Square");
    expect(look).not.toContain('aria-label="Groove depth"');
    expect(look).not.toContain("A thin sheet");

    const grooves = renderToStaticMarkup(
      <Editor
        draft={{
          revision: 1,
          objects: [
            {
              ...tank,
              profile: { kind: "grooves", form: "trapezoid", depth: 0.06, width: 0.12, spacing: 0.4 },
            },
          ],
        }}
        selectedId="tank-1"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const groovePanel = grooves.slice(
      grooves.indexOf('data-panel="appearance"'),
      grooves.indexOf('data-panel="link"'),
    );
    expect(groovePanel).toContain('aria-label="Groove depth"');
    expect(groovePanel).toContain('aria-label="Groove width"');
    expect(groovePanel).toContain('aria-label="Groove spacing"');
    expect(groovePanel).not.toContain("Sawtooth");
  });

  it("disables the block tabs until something is selected", () => {
    const html = renderToStaticMarkup(
      <Editor
        draft={layout}
        selectedId={null}
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toMatch(/aria-label="Place"[^>]*disabled=""/);
    expect(html).toMatch(/aria-label="Appearance"[^>]*disabled=""/);
    expect(html).toMatch(/aria-label="Link"[^>]*disabled=""/);
    expect(html).toContain("Add block");
    expect(html).not.toContain("Block type");
    expect(html).toContain("Select a block, or add one.");
  });

  it("says when the selected block cannot link", () => {
    const html = renderToStaticMarkup(
      <Editor
        draft={{
          revision: 1,
          objects: [{ ...tank, id: "path", type: "decor", name: "Path", colour: "soil" }],
        }}
        selectedId="path"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const link = html.slice(html.indexOf('data-panel="link"'));
    expect(link).toContain("This block does not link to hardware.");
  });

  it("offers a wall height, a shed or a gable, and the yard edge for a building", () => {
    const html = renderToStaticMarkup(
      <Editor
        draft={{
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
        }}
        selectedId="house"
        choices={choices}
        bindings={[]}
        notice=""
        onAdd={() => undefined}
        onChange={() => undefined}
        onDelete={() => undefined}
        onBind={() => undefined}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const place = html.slice(html.indexOf('data-panel="place"'), html.indexOf('data-panel="appearance"'));
    expect(place).toContain("Wall height");
    const look = html.slice(html.indexOf('data-panel="appearance"'), html.indexOf('data-panel="link"'));
    expect(look).toContain("Shed");
    expect(look).toContain("Gable");
    expect(look).toContain("Roof rise");
    expect(look).toContain("Extend the yard");
    expect(look).toContain("Cut Front left");
    expect(look).toContain("Cut Back right");
    expect(look).toContain("Open edge");
    expect(look).not.toContain("Post");
    expect(look).not.toContain("Fence");
    const link = html.slice(html.indexOf('data-panel="link"'));
    expect(link).toContain("This block does not link to hardware.");
  });
});
