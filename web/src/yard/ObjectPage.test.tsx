import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ComponentProps } from "react";
import type { PumpStats, ReportedChannel, SlotView, SolenoidStats } from "../live/types";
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

function markup(overrides: Partial<ComponentProps<typeof ObjectPage>> = {}): string {
  return renderToStaticMarkup(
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
      {...overrides}
    />,
  );
}

describe("ObjectPage", () => {
  it("hides zone commands until login and says a zone does not run the pump", () => {
    const html = markup();
    expect(html).toContain("Garden");
    expect(html).toContain("does not start or stop the pump");
    expect(html).toContain('aria-label="Log for Garden"');
    expect(html).toContain('aria-label="History for Garden"');
    expect(html).toContain("M3.5 12.5V8");
    expect(html).toContain("M4.2 2.4h5.1L12.6 5.6V13.6H4.2V2.4Z");
    expect(html).not.toContain("Edit zone");
    expect(html).not.toContain('aria-label="On"');
    expect(html).not.toContain('aria-label="Off"');
    expect(html).not.toContain("24 hours");
  });

  it("offers On and Off rings for a linked zone once signed in", () => {
    const html = markup({
      authenticated: true,
      desired: [{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: false }],
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(html).toContain('aria-label="On"');
    expect(html).toContain('aria-label="Off"');
    expect(html).toContain("does not start or stop the pump");
    expect(html).toContain("Wanted");
    expect(html).toContain(">off<");
    expect(html).not.toContain('aria-label="Reset"');
    expect(html).not.toContain("Return to schedule");
    expect(html).not.toContain("Overridden");
    expect(html).toContain('aria-label="Rename Garden"');
    expect(html).toContain('aria-label="Edit zone"');
  });

  it("fills the play ring when the schedule has started the output", () => {
    const html = markup({
      authenticated: true,
      reported: [{ ...reported, payload: "on" }],
      desired: [{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: true, manual_hold: false }],
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(html).toContain("cmd go is-live");
    expect(html).toContain(">On<");
    expect(html).not.toContain("cmd cal is-live");
  });

  it("offers Overridden and Return to schedule when that control is held", () => {
    const html = markup({
      authenticated: true,
      desired: [{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: true }],
      onCommand: () => undefined,
      onStep: () => undefined,
    });
    expect(html).toContain("Overridden");
    expect(html).toContain('aria-label="Return to schedule"');
    expect(html).toContain("cmd cal is-live");
    expect(html).toContain("does not start or stop the pump");
    expect(html).not.toContain("Edit zone");
    expect(html).not.toContain("cmd go is-live");

    const signedOut = markup({
      desired: [{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: true }],
    });
    expect(signedOut).toContain("Overridden");
    expect(signedOut).not.toContain("Return to schedule");
    expect(signedOut).not.toContain("<button type=\"button\" class=\"overridden\"");
  });

  it("withholds zone commands while the slot is unprotected and offers pump reset on a fault", () => {
    const blocked = markup({
      cutoff: true,
      authenticated: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(blocked).toContain("cannot be commanded yet");
    expect(blocked).not.toContain('aria-label="On"');

    const pump: SceneObject = { ...zone, id: "pump-house", type: "pump", name: "House pump", colour: "amber" };
    const faulted = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "fault" }],
      authenticated: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(faulted).toContain('aria-label="On"');
    expect(faulted).toContain('aria-label="Off"');
    expect(faulted).toContain('aria-label="Reset"');
    expect(faulted).toContain("cmd reset is-live");
    expect(faulted).not.toContain("does not start or stop the pump");

    const running = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "off" }],
      desired: [{ prefix: "watering", slot: 1, kind: "pump", channel: null, on: false, manual_hold: false }],
      authenticated: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(running).toContain('aria-label="On"');
    expect(running).toContain('aria-label="Off"');
    expect(running).toContain("Wanted");
    expect(running).toContain(">off<");
    expect(running).not.toContain('aria-label="Reset"');
  });

  it("shows history ranges when that pane is open and never on a controller", () => {
    const closed = markup();
    expect(closed).toContain('aria-label="History for Garden"');
    expect(closed).not.toContain("24 hours");
    expect(closed).not.toContain('aria-label="History"');

    const zoneHtml = markup({ openPane: "history" });
    expect(zoneHtml).toContain("24 hours");
    expect(zoneHtml).toContain("7 days");
    expect(zoneHtml).toContain("30 days");
    expect(zoneHtml).toContain("1 year");
    expect(zoneHtml).toContain('aria-label="History"');
    expect(zoneHtml).toContain('aria-label="Close history"');

    const board: SceneObject = { ...zone, id: "controller-board", type: "controller", name: "Board", colour: "slate" };
    const boardHtml = markup({
      type: "controller",
      object: board,
      binding: undefined,
      reported: [],
      openPane: "history",
    });
    expect(boardHtml).not.toContain("24 hours");
    expect(boardHtml).toContain('aria-label="History for Board"');
    expect(boardHtml).toContain('aria-label="History"');
    expect(boardHtml).toContain("Link this block to a controller to read its MQTT history.");
    expect(boardHtml).not.toContain('aria-label="Log for Board"');
    expect(boardHtml).not.toContain("All");
    expect(boardHtml).not.toContain('aria-label="Direction"');
    expect(boardHtml).not.toContain('class="slot-strip"');
  });

  it("opens the MQTT log pane without waiting for a fetch", () => {
    const html = markup({ openPane: "log" });
    expect(html).toContain('aria-label="MQTT log"');
    expect(html).toContain("No messages.");
    expect(html).toContain('aria-label="Close log"');
    expect(html).toContain('aria-label="Show inbound"');
    expect(html).toContain('aria-label="Show outbound"');
    expect(html).not.toContain("24 hours");
    expect(html).not.toContain('class="slot-strip"');
  });

  it("shows a tank's level, fullness, and keeps calibration on the edit screen", () => {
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
    const tankBinding = {
      object_id: "tank-house",
      prefix: "watering",
      slot: 1,
      channel: 2,
      kind: "sensor" as const,
    };
    const signedOut = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [],
      levels,
    });
    expect(signedOut).toContain("House tank");
    expect(signedOut).toContain((8400).toLocaleString("en-AU"));
    expect(signedOut).toContain("70");
    expect(signedOut).toContain((12000).toLocaleString("en-AU"));
    expect(signedOut).toContain("612");
    expect(signedOut).toContain("watering · slot 1 · channel 2");
    expect(signedOut).toContain('aria-label="Log for House tank"');
    expect(signedOut).not.toContain("24 hours");
    expect(signedOut).not.toContain("Edit tank");
    expect(signedOut).not.toContain("Empty raw");
    expect(signedOut).not.toContain(">Save<");
    expect(signedOut).not.toContain('aria-label="On"');

    const view = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [],
      levels,
      authenticated: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(view).toContain('aria-label="Edit tank"');
    expect(view).not.toContain('aria-label="Edit zone"');
    expect(view).toContain("70");
    expect(view).not.toContain("24 hours");
    expect(view).not.toContain("Empty raw");
    expect(view).not.toContain(">Save<");

    const editing = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [],
      levels,
      authenticated: true,
      startEditing: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(editing).toContain('aria-label="Close edit"');
    expect(editing).toContain('aria-label="Capacity"');
    expect(editing).toContain('aria-label="Empty raw"');
    expect(editing).toContain('aria-label="Full raw"');
    expect(editing).toContain(">Cancel<");
    expect(editing).toContain(">Save<");
    expect(editing).toContain('aria-label="Zero offset"');
    expect(editing).not.toContain("tank-hero");
    expect(editing).not.toContain('aria-label="On"');
    expect(editing).not.toContain('aria-label="Read"');
    expect(editing).not.toContain("24 hours");

    const bare = markup({
      type: "tank",
      object: { ...tank, capacity_litres: null },
      binding: undefined,
      reported: [],
      levels: [{ object_id: "tank-house", litres: null, fill_fraction: 0, raw: 480 }],
    });
    expect(bare).toContain("Not calibrated.");
    expect(bare).toContain("480");
    expect(bare).toContain("Not linked.");
    expect(bare).not.toContain('aria-label="On"');
    expect(bare).not.toContain('aria-label="Zero"');
  });

  it("shows a tank reading as whole litres", () => {
    const tank: SceneObject = {
      id: "tank-house",
      type: "tank",
      name: "House tank",
      position: { x: 0, y: 0, z: 0 },
      size: { x: 3, y: 2, z: 3 },
      facing: 0,
      colour: "blue",
      capacity_litres: 2000,
    };
    const html = markup({
      type: "tank",
      object: tank,
      binding: undefined,
      reported: [],
      levels: [{ object_id: "tank-house", litres: 148.798, fill_fraction: 0.07, raw: 5546 }],
    });
    expect(html).toContain("149");
    expect(html).not.toContain("148.798");
    expect(html).toContain("2,000");
    expect(html).toContain("5546");
  });

  it("offers sensor rings on a linked tank and Reset only while faulted", () => {
    const tank: SceneObject = {
      id: "tank-house",
      type: "tank",
      name: "House tank",
      position: { x: 0, y: 0, z: 0 },
      size: { x: 3, y: 2, z: 3 },
      facing: 0,
      colour: "blue",
      capacity_litres: 1000,
      zero_litres: 200,
    };
    const tankBinding = {
      object_id: "tank-house",
      prefix: "watering",
      slot: 1,
      channel: 2,
      kind: "sensor" as const,
    };
    const sensor = {
      prefix: "watering",
      slot: 1,
      kind: "sensor" as const,
      channel: 2,
      payload: "connected 12000",
      received_at: 0,
      stale: false,
    };
    const signedOut = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [sensor],
      levels: [],
    });
    expect(signedOut).toContain("On (Connected)");
    expect(signedOut).toContain("status-word is-on");
    expect(signedOut).not.toContain('aria-label="On"');
    expect(signedOut).not.toContain('aria-label="Off"');
    expect(signedOut).not.toContain('aria-label="Read"');
    expect(signedOut).not.toContain('aria-label="Reset"');
    expect(signedOut).not.toContain('aria-label="Zero"');

    const linked = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [sensor],
      desired: [{ prefix: "watering", slot: 1, kind: "sensor", channel: 2, on: false, manual_hold: true }],
      authenticated: true,
      onCommand: () => undefined,
    });
    expect(linked).toContain('aria-label="On"');
    expect(linked).toContain('aria-label="Off"');
    expect(linked).toContain('aria-label="Read"');
    expect(linked).toContain('aria-label="Zero"');
    expect(linked).toContain("M4.6 8h6.8");
    expect(linked).toContain("M3.2 8.2h1.6l1.1-2.8");
    expect(linked).not.toContain('aria-label="Reset"');
    expect(linked).not.toContain("Return to schedule");
    expect(linked).toContain('<span class="overridden">Overridden</span>');
    expect(linked).not.toContain('<button type="button" class="overridden"');

    const faulted = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [{ ...sensor, payload: "fault" }],
      authenticated: true,
      onCommand: () => undefined,
    });
    expect(faulted).toContain('aria-label="Reset"');
    expect(faulted).toContain("status-word is-fault");
    expect(faulted).toContain("Fault");
    expect(faulted).not.toContain("Overcurrent");
    expect(faulted).not.toContain("Overridden");

    const named = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [{ ...sensor, payload: "fault", fault_reason: "overcurrent" }],
      authenticated: true,
      onCommand: () => undefined,
    });
    expect(named.indexOf("Fault")).toBeLessThan(named.indexOf("Overcurrent"));
    expect(named).toContain("status-word is-fault");

    const quiet = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [{ ...sensor, payload: "connected 12000", fault_reason: "overcurrent" }],
    });
    expect(quiet).not.toContain("Overcurrent");
    expect(quiet).not.toContain("Fault");

    const openJack = markup({
      type: "tank",
      object: tank,
      binding: tankBinding,
      reported: [{ ...sensor, payload: "disconnected" }],
      authenticated: true,
      onCommand: () => undefined,
    });
    expect(openJack).toContain("On (Disconnected)");
    expect(openJack).not.toContain("is-on");
    expect(openJack).not.toContain('aria-label="Reset"');

    const unlinked = markup({
      type: "tank",
      object: tank,
      binding: undefined,
      reported: [sensor],
      authenticated: true,
      onCommand: () => undefined,
    });
    expect(unlinked).not.toContain('aria-label="On"');
    expect(unlinked).not.toContain('aria-label="Read"');
    expect(unlinked).not.toContain('aria-label="Zero"');
  });

  it("keeps a zone, pump, and controller on their readings until the name is edited", () => {
    const zoneView = markup({
      authenticated: true,
      desired: [{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: false }],
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(zoneView).toContain('aria-label="Edit zone"');
    expect(zoneView).toContain("Garden");
    expect(zoneView).toContain('aria-label="On"');
    expect(zoneView).not.toContain("24 hours");
    expect(zoneView).not.toContain(">Save<");
    expect(zoneView).not.toContain('aria-label="Name"');

    const zoneEdit = markup({
      authenticated: true,
      startEditing: true,
      desired: [{ prefix: "watering", slot: 1, kind: "solenoid", channel: 2, on: false, manual_hold: false }],
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(zoneEdit).toContain('aria-label="Name"');
    expect(zoneEdit).toContain('aria-label="On"');
    expect(zoneEdit).toContain("does not start or stop the pump");
    expect(zoneEdit).not.toContain(">Save<");
    expect(zoneEdit).not.toContain('aria-label="Capacity"');

    const pump: SceneObject = { ...zone, id: "pump-house", type: "pump", name: "House pump", colour: "amber" };
    const pumpView = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "fault" }],
      authenticated: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(pumpView).toContain('aria-label="Edit pump"');
    expect(pumpView).toContain("House pump");
    expect(pumpView).toContain('aria-label="Reset"');
    expect(pumpView).toContain("Fault");
    expect(pumpView).not.toContain("Slow start");
    expect(pumpView).not.toContain("24 hours");

    const pumpReason = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "fault", fault_reason: "slow-start" }],
      authenticated: true,
      onCommand: () => undefined,
    });
    expect(pumpReason.indexOf("Fault")).toBeLessThan(pumpReason.indexOf("Slow start"));

    const pumpNumber = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "fault", fault_reason: "9" }],
    });
    expect(pumpNumber).toMatch(/status-word is-fault">\s*9\s*</);

    const pumpOff = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "off", fault_reason: "slow-start" }],
    });
    expect(pumpOff).not.toContain("Slow start");
    expect(pumpOff).not.toContain("Fault");
    expect(pumpView).not.toContain(">Save<");

    const pumpEdit = markup({
      type: "pump",
      object: pump,
      binding: { ...binding, object_id: "pump-house", channel: 1, kind: "pump" },
      reported: [{ ...reported, kind: "pump", channel: null, payload: "fault" }],
      authenticated: true,
      startEditing: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(pumpEdit).toContain('aria-label="Close edit"');
    expect(pumpEdit).toContain('aria-label="Name"');
    expect(pumpEdit).toContain("Source tanks");
    expect(pumpEdit).toContain(">Save<");
    expect(pumpEdit).toContain(">Cancel<");
    expect(pumpEdit).not.toContain('aria-label="Reset"');
    expect(pumpEdit).not.toContain('aria-label="Capacity"');

    const board: SceneObject = { ...zone, id: "controller-board", type: "controller", name: "Board", colour: "slate" };
    const boardView = markup({
      type: "controller",
      object: board,
      binding: undefined,
      reported: [],
      authenticated: true,
      onSave: () => undefined,
    });
    expect(boardView).toContain('aria-label="Edit controller"');
    expect(boardView).toContain("Board");
    expect(boardView).toContain("Not linked.");
    expect(boardView).not.toContain("24 hours");
    expect(boardView).not.toContain(">Save<");
    expect(boardView).not.toContain('aria-label="On"');

    const boardEdit = markup({
      type: "controller",
      object: board,
      binding: { ...binding, object_id: "controller-board", channel: null, kind: "controller" },
      reported: [],
      authenticated: true,
      startEditing: true,
      onSave: () => undefined,
    });
    expect(boardEdit).toContain('aria-label="Name"');
    expect(boardEdit).not.toContain("Not linked.");
    expect(boardEdit).toContain("watering");
    expect(boardEdit).not.toContain("24 hours");
  });

  it("ticks the pump's source tanks and hides that form until login", () => {
    const pump: SceneObject = {
      ...zone,
      id: "pump-house",
      type: "pump",
      name: "House pump",
      colour: "amber",
      source_tank_ids: ["tank-main"],
    };
    const tanks: SceneObject[] = [
      { ...zone, id: "tank-spare", type: "tank", name: "Spare tank", colour: "blue" },
      { ...zone, id: "tank-main", type: "tank", name: "Main tank", colour: "blue" },
    ];
    const signedOut = markup({
      type: "pump",
      object: pump,
      binding: undefined,
      reported: [],
      objects: tanks,
    });
    expect(signedOut).not.toContain("Source tanks");
    expect(signedOut).not.toContain(">Save<");

    const editing = markup({
      type: "pump",
      object: pump,
      binding: undefined,
      reported: [],
      objects: [pump, ...tanks],
      authenticated: true,
      startEditing: true,
      onSave: () => undefined,
    });
    expect(editing.indexOf("Main tank")).toBeLessThan(editing.indexOf("Spare tank"));
    expect(editing.slice(editing.indexOf("Main tank") - 60, editing.indexOf("Main tank"))).toContain("checked");
    expect(editing.slice(editing.indexOf("Spare tank") - 60, editing.indexOf("Spare tank"))).not.toContain("checked");

    const empty = markup({
      type: "pump",
      object: { ...pump, source_tank_ids: undefined },
      binding: undefined,
      reported: [],
      objects: [],
      authenticated: true,
      startEditing: true,
      onSave: () => undefined,
    });
    expect(empty).toContain("No tanks in the yard.");
  });

  it("lists the four bays and the prefix history on a linked controller", () => {
    const board: SceneObject = { ...zone, id: "controller-board", type: "controller", name: "House controller", colour: "slate" };
    const slots: SlotView[] = [
      {
        prefix: "watering",
        slot: 1,
        state: "online",
        kind: "Sensor",
        address: "0x10",
        type_id: null,
        reason: null,
        received_at: 1,
        address_warning: false,
      },
      {
        prefix: "watering",
        slot: 2,
        state: "online",
        kind: "Pump",
        address: "0x10",
        type_id: null,
        reason: null,
        received_at: 1,
        address_warning: true,
      },
      {
        prefix: "watering",
        slot: 3,
        state: "empty",
        kind: null,
        address: null,
        type_id: null,
        reason: null,
        received_at: 1,
        address_warning: false,
      },
      {
        prefix: "watering",
        slot: 4,
        state: "online",
        kind: "Solenoid",
        address: "0x13",
        type_id: null,
        reason: null,
        received_at: 1,
        address_warning: false,
      },
    ];
    const html = markup({
      type: "controller",
      object: board,
      binding: { object_id: "controller-board", prefix: "watering", slot: null, channel: null, kind: "controller" },
      reported: [
        { ...reported, kind: "sensor", channel: 2, payload: "connected 612", stale: true },
        { ...reported, slot: 2, kind: "pump", channel: null, payload: "on", stale: false },
      ],
      slots,
      objects: [
        board,
        { ...zone, id: "tank-house", type: "tank", name: "House tank" },
        { ...zone, id: "pump-house", type: "pump", name: "House pump" },
      ],
      bindings: [
        { object_id: "tank-house", prefix: "watering", slot: 1, channel: 2, kind: "sensor" },
        { object_id: "pump-house", prefix: "watering", slot: 2, channel: 1, kind: "pump" },
      ],
      cutoffs: [{ prefix: "watering", slot: 4 }],
      openPane: "history",
      authenticated: true,
      onSave: () => undefined,
    });
    expect(html).toContain("3 online · 1 empty");
    expect(html).toContain("Sensor · 0x10");
    expect(html).toContain("House tank");
    expect(html).toContain("Stale");
    expect(html).toContain("Pump · 0x10");
    expect(html).toContain("House pump · on");
    expect(html).toContain("Address does not match this slot.");
    expect(html).toContain("cannot be commanded yet");
    expect(html).toContain("Empty");
    expect(html).toContain('aria-label="History for House controller"');
    expect(html).toContain("M4.2 2.4h5.1L12.6 5.6V13.6H4.2V2.4Z");
    expect(html).not.toContain("M3.5 12.5V8");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="slot-strip"');
    expect(html).toContain('aria-label="Slot 1"');
    expect(html).toContain('aria-label="Slot 4"');
    expect(html).toContain('aria-label="Show inbound"');
    expect(html).toContain('aria-label="Show outbound"');
    expect(html).not.toContain(">All<");
    expect(html).toContain(">Slot 4<");
    expect(html).toContain("Every line for watering. Newest first.");
    expect(html).toContain("No messages.");
    expect(html).not.toContain("24 hours");
    expect(html).not.toContain('aria-label="Log for House controller"');
    expect(html).not.toContain('aria-label="On"');
    expect(html).not.toContain(">Save<");
  });

  it("says when a type has no blocks", () => {
    const html = markup({ type: "tank", object: null, binding: undefined, reported: [] });
    expect(html).toContain("No tanks in the yard.");
  });

  it("shows pump volts, the last cycle, and lifetime totals beside On", () => {
    const pump: SceneObject = { ...zone, id: "pump-house", type: "pump", name: "House pump", colour: "amber" };
    const link: BindingItem = { ...binding, object_id: "pump-house", channel: 1, kind: "pump" };
    const html = markup({
      type: "pump",
      object: pump,
      binding: link,
      reported: [{ ...reported, kind: "pump", channel: null, payload: "on", stats: pumpSample(false) }],
    });
    expect(html).toContain("On");
    expect(html).toContain("Held");
    expect(html).toContain("12.0 V");
    expect(html).toContain("4.0 A");
    expect(html).toContain("42 s");
    expect(html).toContain("8.0 A");
    expect(html).toContain("3.6 A");
    expect(html).toContain("180 ms");
    expect(html).toContain("420 ms");
    expect(html).toContain("12 min");
    expect(html).toContain("142");
    expect(html).toContain("38 h");
    expect(html).toContain("Failed starts");
    expect(html).toContain(">3<");
    expect(html).toContain("14.2 A");
    expect(html).toContain("12.4 V");
    expect(html).not.toContain("11.0");
    expect(html).not.toContain("Soft start 180 ms, power good 420 ms.");

    const faulted = markup({
      type: "pump",
      object: pump,
      binding: link,
      reported: [
        {
          ...reported,
          kind: "pump",
          channel: null,
          payload: "fault",
          fault_reason: "slow-start",
          stats: pumpSample(true),
        },
      ],
    });
    expect(faulted).toContain("Soft start 180 ms, power good 420 ms.");
    expect(faulted).not.toContain("Held");
    expect(faulted.indexOf("Slow start")).toBeLessThan(faulted.indexOf("Soft start 180 ms"));

    const stale = markup({
      type: "pump",
      object: pump,
      binding: link,
      reported: [{ ...reported, kind: "pump", channel: null, payload: "on", stats: pumpSample(true) }],
    });
    expect(stale).not.toContain("Held");
    expect(stale).toContain("Stale");
    expect(stale).toContain("12.0 V");

    const editing = markup({
      type: "pump",
      object: pump,
      binding: link,
      reported: [{ ...reported, kind: "pump", channel: null, payload: "on", stats: pumpSample(false) }],
      authenticated: true,
      startEditing: true,
      onSave: () => undefined,
    });
    expect(editing).toContain("Source tanks");
    expect(editing).not.toContain("12.0 V");
    expect(editing).not.toContain("Last cycle");
  });

  it("shows a zone hold, a lifetime, Live, and Reset only while faulted", () => {
    const live = markup({
      reported: [{ ...reported, payload: "on", stats: zoneSample(false) }],
    });
    expect(live).toContain("Live");
    expect(live).toContain("Hold current");
    expect(live).toContain("120 mA");
    expect(live).toContain("Ripple");
    expect(live).toContain("This hold");
    expect(live).toContain("Lifetime");
    expect(live).toContain("1,200 mA");
    expect(live).not.toContain("80 mA");
    expect(live).not.toContain('aria-label="Reset"');

    const stale = markup({
      reported: [{ ...reported, payload: "on", stats: zoneSample(true) }],
    });
    expect(stale).toContain("120 mA");
    expect(stale).toContain("Stale");
    expect(stale).not.toContain('class="status-word is-on">Live');

    const dropout = markup({
      reported: [{ ...reported, payload: "fault", fault_reason: "dropout", stats: zoneSample(false) }],
      authenticated: true,
      onCommand: () => undefined,
      onSave: () => undefined,
    });
    expect(dropout).toContain("Dropout");
    expect(dropout).toContain("The plunger fell.");
    expect(dropout).toContain('aria-label="Reset"');
    expect(dropout).toContain("cmd reset is-live");
    expect(dropout.indexOf("Dropout")).toBeLessThan(dropout.indexOf("The plunger fell."));

    const shorted = markup({
      reported: [{ ...reported, payload: "fault", fault_reason: "short", stats: zoneSample(false) }],
    });
    expect(shorted).toContain("Drop peak 40 mA.");

    const low = markup({
      reported: [{ ...reported, payload: "fault", fault_reason: "undercurrent", stats: zoneSample(false) }],
    });
    expect(low).toContain("Average hold 120 mA.");

    const noPower = markup({
      reported: [{ ...reported, payload: "fault", fault_reason: "no-power" }],
    });
    expect(noPower).toContain("No power");
    expect(noPower).toContain("The hold rail did not become good.");
    expect(noPower.indexOf("No power")).toBeLessThan(noPower.indexOf("The hold rail did not become good."));

    const lost = markup({
      reported: [{ ...reported, payload: "fault", fault_reason: "power-lost", stats: zoneSample(false) }],
    });
    expect(lost).toContain("Power lost");
    expect(lost).toContain("The hold rail was good, then dropped.");
    expect(lost).not.toContain("Drop peak");

    const decimal = markup({
      reported: [{ ...reported, payload: "fault", fault_reason: "9", stats: zoneSample(false) }],
    });
    expect(decimal).toContain(">9<");
    expect(decimal).not.toContain("The plunger fell.");
    expect(decimal).not.toContain("Drop peak");
    expect(decimal).not.toContain("The hold rail");

    const renaming = markup({
      reported: [{ ...reported, payload: "on", stats: zoneSample(false) }],
      authenticated: true,
      startEditing: true,
      onSave: () => undefined,
    });
    expect(renaming).toContain("Hold current");
    expect(renaming).toContain("120 mA");
  });
});

/**
 * A solenoid sample whose quiet current must not appear as 80 mA.
 *
 * @param stale - Whether the newest part is stale.
 * @returns Cycle and totals.
 */
function zoneSample(stale: boolean): SolenoidStats {
  return {
    stale,
    cycle: {
      phase: "live",
      average_hold_milliamps: 120,
      average_ripple_milliamps: 4,
      falls: 1,
      minimum_milliamps: 80,
      maximum_milliamps: 160,
      average_drop_milliamps: 40,
      seconds: 12,
      received_at: 1,
    },
    totals: {
      holds: 3,
      seconds: 7200,
      falls: 2,
      average_drop_milliamps: 40,
      average_hold_milliamps: 1200,
      received_at: 1,
    },
  };
}

/**
 * A pump sample whose minimum voltage must not appear as 11.0 V.
 *
 * @param stale - Whether the newest part is stale.
 * @returns Now, cycle, and totals.
 */
function pumpSample(stale: boolean): PumpStats {
  return {
    stale,
    now: {
      phase: "held",
      power_good: false,
      enabled: true,
      cycled: false,
      millivolts: 12000,
      milliamps: 4000,
      run_seconds: 42,
      received_at: 1,
    },
    cycle: {
      peak_millivolts: 12000,
      minimum_millivolts: 11000,
      peak_milliamps: 8000,
      average_millivolts: 11000,
      average_milliamps: 3600,
      soft_start_ms: 180,
      power_good_ms: 420,
      run_seconds: 720,
      received_at: 1,
    },
    totals: {
      cycles: 142,
      seconds: 38 * 3600,
      peak_millivolts: 12400,
      peak_milliamps: 14200,
      failed_starts: 3,
      last_run_seconds: 90,
      received_at: 1,
    },
  };
}
