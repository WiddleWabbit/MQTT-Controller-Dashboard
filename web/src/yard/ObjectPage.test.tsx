import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReportedChannel } from "../live/types";
import { ObjectPage } from "./ObjectPage";
import type { BindingItem, SceneObject } from "./types";

const zone: SceneObject = {
  id: "zone-garden",
  type: "zone",
  name: "Garden",
  position: { x: 0, y: 0, z: 0 },
  size: { x: 4, y: 1, z: 4 },
  facing: 0,
  colour: "green",
};

const binding: BindingItem = {
  object_id: "zone-garden",
  prefix: "watering",
  slot: 1,
  channel: 2,
  kind: "solenoid",
};

const reported: ReportedChannel = {
  prefix: "watering",
  slot: 1,
  kind: "solenoid",
  channel: 2,
  payload: "off",
  received_at: 0,
  stale: false,
};

describe("ObjectPage", () => {
  it("hides zone commands until login and says a zone does not run the pump", () => {
    const html = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(html).toContain("Garden");
    expect(html).toContain("does not start or stop the pump");
    expect(html).not.toContain("Edit zone");
    expect(html).not.toContain(">On<");
    expect(html).not.toContain(">Off<");
  });

  it("offers On and Off for a linked zone once signed in", () => {
    const html = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: false }]}
        levels={[]}
        cutoff={false}
        authenticated={true}
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain(">On<");
    expect(html).toContain(">Off<");
    expect(html).toContain("does not start or stop the pump");
    expect(html).toContain("Wanted off");
    expect(html).not.toContain(">Reset<");
    expect(html).not.toContain("Return to schedule");
  });

  it("offers Return to schedule when that control is held", () => {
    const html = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: true }]}
        levels={[]}
        cutoff={false}
        authenticated={true}
        onCommand={() => undefined}
        onStep={() => undefined}
      />,
    );
    expect(html).toContain("Return to schedule");
    expect(html).toContain("Wanted off, held");
    expect(html).toContain("does not start or stop the pump");
    expect(html).not.toContain("Edit zone");

    const signedOut = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: true }]}
        levels={[]}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(signedOut).not.toContain("Return to schedule");
  });

  it("withholds zone commands while the slot is unprotected and offers pump reset on a fault", () => {
    const blocked = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[]}
        levels={[]}
        cutoff={true}
        authenticated={true}
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(blocked).toContain("cannot be commanded yet");
    expect(blocked).not.toContain(">On<");

    const pump: SceneObject = { ...zone, id: "pump-house", type: "pump", name: "House pump", colour: "amber" };
    const faulted = renderToStaticMarkup(
      <ObjectPage
        type="pump"
        object={pump}
        binding={{ ...binding, object_id: "pump-house", channel: 1, kind: "pump" }}
        reported={[{ ...reported, kind: "pump", channel: null, payload: "fault" }]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated={true}
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(faulted).toContain(">On<");
    expect(faulted).toContain(">Off<");
    expect(faulted).toContain(">Reset<");
    expect(faulted).not.toContain("does not start or stop the pump");

    const running = renderToStaticMarkup(
      <ObjectPage
        type="pump"
        object={pump}
        binding={{ ...binding, object_id: "pump-house", channel: 1, kind: "pump" }}
        reported={[{ ...reported, kind: "pump", channel: null, payload: "off" }]}
        desired={[{ prefix: "watering", slot: 1, kind: "pump", channel: null, on: false, manual_hold: false }]}
        levels={[]}
        cutoff={false}
        authenticated={true}
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(running).toContain(">On<");
    expect(running).toContain(">Off<");
    expect(running).toContain("Wanted off");
    expect(running).not.toContain(">Reset<");
  });

  it("shows history ranges for a zone and not for a controller", () => {
    const zoneHtml = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(zoneHtml).toContain("24 hours");
    expect(zoneHtml).toContain("7 days");
    expect(zoneHtml).toContain("30 days");
    expect(zoneHtml).toContain("1 year");
    expect(zoneHtml).toContain('aria-label="History"');

    const board: SceneObject = { ...zone, id: "controller-board", type: "controller", name: "Board", colour: "slate" };
    const boardHtml = renderToStaticMarkup(
      <ObjectPage
        type="controller"
        object={board}
        binding={undefined}
        reported={[]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(boardHtml).not.toContain("24 hours");
    expect(boardHtml).not.toContain('aria-label="History"');
  });

  it("shows a tank's level, fullness, and history, and keeps calibration on the edit screen", () => {
    const tank: SceneObject = {
      id: "tank-house",
      type: "tank",
      name: "House tank",
      position: { x: 0, y: 0, z: 0 },
      size: { x: 3, y: 2, z: 3 },
      facing: 0,
      colour: "blue",
      capacity_litres: 12000,
      raw_empty: 400,
      raw_full: 800,
    };
    const levels = [{ object_id: "tank-house", litres: 8400, fill_fraction: 0.7, raw: 612 }];
    const binding = {
      object_id: "tank-house",
      prefix: "watering",
      slot: 1,
      channel: 2,
      kind: "sensor" as const,
    };
    const signedOut = renderToStaticMarkup(
      <ObjectPage
        type="tank"
        object={tank}
        binding={binding}
        reported={[]}
        desired={[]}
        levels={levels}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(signedOut).toContain("House tank");
    expect(signedOut).toContain((8400).toLocaleString("en-AU"));
    expect(signedOut).toContain("70");
    expect(signedOut).toContain((12000).toLocaleString("en-AU"));
    expect(signedOut).toContain("612");
    expect(signedOut).toContain("watering · slot 1 · channel 2");
    expect(signedOut).toContain("24 hours");
    expect(signedOut).not.toContain("Edit tank");
    expect(signedOut).not.toContain("Empty raw");
    expect(signedOut).not.toContain(">Save<");

    const view = renderToStaticMarkup(
      <ObjectPage
        type="tank"
        object={tank}
        binding={binding}
        reported={[]}
        desired={[]}
        levels={levels}
        cutoff={false}
        authenticated
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(view).toContain('aria-label="Edit tank"');
    expect(view).not.toContain('aria-label="Edit zone"');
    expect(view).toContain("70");
    expect(view).toContain("24 hours");
    expect(view).not.toContain("Empty raw");
    expect(view).not.toContain(">Save<");

    const editing = renderToStaticMarkup(
      <ObjectPage
        type="tank"
        object={tank}
        binding={binding}
        reported={[]}
        desired={[]}
        levels={levels}
        cutoff={false}
        authenticated
        startEditing
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(editing).toContain('aria-label="Close edit"');
    expect(editing).toContain('aria-label="Capacity"');
    expect(editing).toContain('aria-label="Empty raw"');
    expect(editing).toContain('aria-label="Full raw"');
    expect(editing).toContain(">Cancel<");
    expect(editing).toContain(">Save<");
    expect(editing).not.toContain("tank-hero");
    expect(editing).not.toContain("24 hours");

    const bare = renderToStaticMarkup(
      <ObjectPage
        type="tank"
        object={{ ...tank, capacity_litres: null }}
        binding={undefined}
        reported={[]}
        desired={[]}
        levels={[{ object_id: "tank-house", litres: null, fill_fraction: 0, raw: 480 }]}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(bare).toContain("Not calibrated.");
    expect(bare).toContain("480");
    expect(bare).toContain("Not linked.");
  });

  it("keeps a zone, pump, and controller on their readings until the pencil opens the name", () => {
    const zoneView = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: false }]}
        levels={[]}
        cutoff={false}
        authenticated
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(zoneView).toContain('aria-label="Edit zone"');
    expect(zoneView).toContain("Garden");
    expect(zoneView).toContain(">On<");
    expect(zoneView).toContain("24 hours");
    expect(zoneView).not.toContain(">Save<");
    expect(zoneView).not.toContain('aria-label="Name"');

    const zoneEdit = renderToStaticMarkup(
      <ObjectPage
        type="zone"
        object={zone}
        binding={binding}
        reported={[reported]}
        desired={[{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: false }]}
        levels={[]}
        cutoff={false}
        authenticated
        startEditing
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(zoneEdit).toContain('aria-label="Close edit"');
    expect(zoneEdit).toContain('aria-label="Name"');
    expect(zoneEdit).toContain(">Cancel<");
    expect(zoneEdit).toContain(">Save<");
    expect(zoneEdit).not.toContain("24 hours");
    expect(zoneEdit).not.toContain(">On<");
    expect(zoneEdit).not.toContain("does not start or stop the pump");
    expect(zoneEdit).not.toContain('aria-label="Capacity"');

    const pump: SceneObject = { ...zone, id: "pump-house", type: "pump", name: "House pump", colour: "amber" };
    const pumpView = renderToStaticMarkup(
      <ObjectPage
        type="pump"
        object={pump}
        binding={{ ...binding, object_id: "pump-house", channel: 1, kind: "pump" }}
        reported={[{ ...reported, kind: "pump", channel: null, payload: "fault" }]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(pumpView).toContain('aria-label="Edit pump"');
    expect(pumpView).toContain("House pump");
    expect(pumpView).toContain(">Reset<");
    expect(pumpView).toContain("24 hours");
    expect(pumpView).not.toContain(">Save<");

    const pumpEdit = renderToStaticMarkup(
      <ObjectPage
        type="pump"
        object={pump}
        binding={{ ...binding, object_id: "pump-house", channel: 1, kind: "pump" }}
        reported={[{ ...reported, kind: "pump", channel: null, payload: "fault" }]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated
        startEditing
        onCommand={() => undefined}
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(pumpEdit).toContain('aria-label="Name"');
    expect(pumpEdit).toContain(">Cancel<");
    expect(pumpEdit).toContain(">Save<");
    expect(pumpEdit).not.toContain("24 hours");
    expect(pumpEdit).not.toContain(">Reset<");
    expect(pumpEdit).not.toContain('aria-label="Capacity"');

    const board: SceneObject = { ...zone, id: "controller-board", type: "controller", name: "Board", colour: "slate" };
    const boardView = renderToStaticMarkup(
      <ObjectPage
        type="controller"
        object={board}
        binding={undefined}
        reported={[]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(boardView).toContain('aria-label="Edit controller"');
    expect(boardView).toContain("Board");
    expect(boardView).toContain("Not linked.");
    expect(boardView).not.toContain("24 hours");
    expect(boardView).not.toContain(">Save<");

    const boardEdit = renderToStaticMarkup(
      <ObjectPage
        type="controller"
        object={board}
        binding={{ ...binding, object_id: "controller-board", channel: null, kind: "controller" }}
        reported={[]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated
        startEditing
        onStep={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(boardEdit).toContain('aria-label="Name"');
    expect(boardEdit).toContain(">Cancel<");
    expect(boardEdit).toContain(">Save<");
    expect(boardEdit).not.toContain("watering");
    expect(boardEdit).not.toContain("Not linked.");
    expect(boardEdit).not.toContain("24 hours");
  });

  it("says when a type has no blocks", () => {
    const html = renderToStaticMarkup(
      <ObjectPage
        type="tank"
        object={null}
        binding={undefined}
        reported={[]}
        desired={[]}
        levels={[]}
        cutoff={false}
        authenticated={false}
        onStep={() => undefined}
      />,
    );
    expect(html).toContain("No tanks in the yard.");
  });
});
