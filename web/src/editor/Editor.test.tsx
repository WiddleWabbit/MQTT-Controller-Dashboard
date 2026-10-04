import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Editor, EditorFrame } from "./Editor";
import type { HardwareChoice } from "./edit";
import type { SceneObject, YardLayout } from "../yard/types";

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
    for (const label of ["Tank", "Zone", "Pump", "Controller", "Plant", "Decor"]) {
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
});
