import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AddControllerDialog, DeleteConfirm, StatusPage } from "./StatusPage";
import type { WatchSnapshot } from "./live/types";

const pump = (payload: string): WatchSnapshot => ({
  mqtt_connected: true,
  prefixes: ["watering"],
  slots: [
    {
      prefix: "watering",
      slot: 1,
      state: "online",
      kind: "Pump",
      address: "0x10",
      type_id: null,
      reason: null,
      received_at: 1,
      address_warning: false,
    },
  ],
  reported: [
    {
      prefix: "watering",
      slot: 1,
      kind: "pump",
      channel: null,
      payload,
      received_at: 1,
      stale: false,
    },
  ],
  desired: [],
  active_schedule_ids: [],
  cutoff_unprotected: [],
});

const snapshot: WatchSnapshot = {
  mqtt_connected: false,
  prefixes: ["watering"],
  slots: [
    {
      prefix: "watering",
      slot: 1,
      state: "online",
      kind: "Pump",
      address: "0x10",
      type_id: null,
      reason: null,
      received_at: 1,
      address_warning: false,
    },
  ],
  reported: [
    {
      prefix: "watering",
      slot: 1,
      kind: "pump",
      channel: null,
      payload: "off",
      received_at: 1,
      stale: true,
    },
    {
      prefix: "watering",
      slot: 1,
      kind: "sensor",
      channel: 1,
      payload: "connected 2500",
      received_at: 1,
      stale: false,
    },
  ],
  desired: [],
  active_schedule_ids: [],
  cutoff_unprotected: [],
};

describe("StatusPage", () => {
  it("shows the stale badge on a channel and not on the slot", () => {
    const html = renderToStaticMarkup(<StatusPage snapshot={snapshot} />);
    expect(html).toContain("Controllers");
    expect(html).not.toContain("Broker");
    expect(html).toContain(">Pump<");
    expect(html).toContain("connected 2500");
    expect(html).toContain('aria-label="Log for watering slot 1"');
    expect(html.match(/class="stale"/g)).toHaveLength(1);
    expect(html).not.toContain(">On<");
    expect(html).not.toContain(">Off<");
    expect(html).not.toContain('class="notice"');
  });

  it("does not put On, Off, Reset, or Return to schedule on the list", () => {
    const signedIn = { authenticated: true, onDeletePrefix: () => undefined };
    const off = renderToStaticMarkup(<StatusPage snapshot={pump("off")} {...signedIn} />);
    const fault = renderToStaticMarkup(<StatusPage snapshot={pump("fault")} {...signedIn} />);
    expect(off).not.toContain(">On<");
    expect(off).not.toContain(">Off<");
    expect(off).not.toContain("Reset");
    expect(off).not.toContain("Return to schedule");
    expect(fault).not.toContain(">On<");
    expect(fault).not.toContain("Reset");
    expect(fault).not.toContain("Return to schedule");

    const held = pump("off");
    held.desired = [
      {
        prefix: "watering",
        slot: 1,
        kind: "pump",
        channel: null,
        on: true,
        manual_hold: true,
      },
    ];
    const heldHtml = renderToStaticMarkup(<StatusPage snapshot={held} {...signedIn} />);
    expect(heldHtml).toContain("wanted on");
    expect(heldHtml).toContain(", held");
    expect(heldHtml).not.toContain("Return to schedule");
    expect(renderToStaticMarkup(<StatusPage snapshot={held} />)).not.toContain("Return to schedule");
  });

  it("shows board and firmware on the controller and the slot", () => {
    const revised: WatchSnapshot = {
      ...snapshot,
      controllers: [{ prefix: "watering", name: "Glasshouse", board: 1, firmware: 8 }],
      slots: [{ ...snapshot.slots[0], board: 2, firmware: 1 }],
    };
    const html = renderToStaticMarkup(<StatusPage snapshot={revised} />);
    expect(html).toContain("watering · board 1 · firmware 8");
    expect(html).toContain("Slot 1 · 0x10 · board 2 · firmware 1");
  });

  it("puts the address and cutoff warnings in one note", () => {
    const warned: WatchSnapshot = {
      ...snapshot,
      slots: [{ ...snapshot.slots[0], address_warning: true }],
      cutoff_unprotected: [{ prefix: "watering", slot: 1 }],
    };
    const html = renderToStaticMarkup(<StatusPage snapshot={warned} />);
    expect(html.match(/class="notices"/g)).toHaveLength(1);
    const note = html.slice(html.indexOf('class="notices"'), html.indexOf("</article>"));
    expect(note).toContain("Address does not match this slot.");
    expect(note).toContain("cannot be commanded yet");
    expect(note).toContain('class="warn"');
  });

  it("omits the note when the slot has no warning", () => {
    const html = renderToStaticMarkup(<StatusPage snapshot={snapshot} />);
    expect(html).not.toContain('class="notices"');
  });

  it("keeps the cutoff warning and still hides command buttons", () => {
    const blocked: WatchSnapshot = {
      ...snapshot,
      reported: [
        {
          prefix: "watering",
          slot: 1,
          kind: "solenoid",
          channel: 1,
          payload: "off",
          received_at: 1,
          stale: false,
        },
      ],
      desired: [
        {
          prefix: "watering",
          slot: 1,
          kind: "solenoid",
          channel: 1,
          on: false,
          manual_hold: true,
        },
      ],
      cutoff_unprotected: [{ prefix: "watering", slot: 1 }],
    };
    const cutoff = renderToStaticMarkup(
      <StatusPage snapshot={blocked} authenticated={true} onDeletePrefix={() => undefined} />,
    );
    expect(cutoff).toContain("cannot be commanded yet");
    expect(cutoff).toContain("wanted off");
    expect(cutoff).not.toContain(">On<");
    expect(cutoff).not.toContain("Return to schedule");
  });

  it("offers one Delete button per controller when signed in", () => {
    const two: WatchSnapshot = { ...snapshot, prefixes: ["watering", "shed"] };
    const html = renderToStaticMarkup(
      <StatusPage snapshot={two} authenticated={true} onDeletePrefix={() => undefined} />,
    );
    expect(html).toContain('aria-label="Delete watering"');
    expect(html).toContain('aria-label="Delete shed"');
    expect(html.match(/>Delete</g)).toHaveLength(2);
    expect(html).toContain(">01<");
    expect(html).toContain(">02<");
    expect(html).toContain("#2f5bff");
    expect(html).toContain("#0f766e");
    expect(html).not.toContain('role="dialog"');
  });

  it("hides Delete when signed out", () => {
    const html = renderToStaticMarkup(
      <StatusPage snapshot={snapshot} onDeletePrefix={() => undefined} />,
    );
    expect(html).not.toContain("Delete");
    expect(html).not.toContain('aria-label="Add controller"');
    expect(html).not.toContain("Rename");
    expect(html).toContain('aria-label="Log for watering slot 1"');
  });

  it("hides Wanted on a sensor and keeps it on a pump", () => {
    const sensor: WatchSnapshot = {
      ...snapshot,
      slots: [{ ...snapshot.slots[0], kind: "Sensor" }],
      reported: [snapshot.reported[1]],
    };
    const sensorHtml = renderToStaticMarkup(<StatusPage snapshot={sensor} />);
    expect(sensorHtml).not.toContain("Wanted");
    expect(sensorHtml).not.toContain("wanted");
    const pumpHtml = renderToStaticMarkup(<StatusPage snapshot={pump("off")} />);
    expect(pumpHtml).toContain("Wanted");
  });

  it("puts empty and unseen bays under the installed modules", () => {
    const mixed: WatchSnapshot = {
      ...snapshot,
      slots: [
        { ...snapshot.slots[0], slot: 1, state: "empty", kind: null, address: null },
        { ...snapshot.slots[0], slot: 2 },
        { ...snapshot.slots[0], slot: 3, state: "unseen", kind: null, address: null },
        { ...snapshot.slots[0], slot: 4, state: "fault", kind: null, address: null, reason: "Nack" },
      ],
      reported: snapshot.reported.map((channel) => ({ ...channel, slot: 2 })),
    };
    const html = renderToStaticMarkup(<StatusPage snapshot={mixed} />);
    const modules = html.indexOf('class="group modules"');
    const pane = html.indexOf('class="group bay-pane"');
    expect(modules).toBeGreaterThan(-1);
    expect(pane).toBeGreaterThan(modules);
    const bays = html.slice(pane);
    expect(bays).toContain("Slot 1");
    expect(bays).toContain("Empty");
    expect(bays).toContain("Slot 3");
    expect(bays).toContain("Unseen");
    expect(bays).not.toContain("Slot 2");
    expect(html.slice(modules, pane)).toContain("Slot 4");
  });

  it("opens the slot log in the side pane", () => {
    const named: WatchSnapshot = {
      ...snapshot,
      controllers: [{ prefix: "watering", name: "House" }],
    };
    const html = renderToStaticMarkup(
      <StatusPage
        snapshot={named}
        openLog={{ prefix: "watering", slot: 1 }}
        logMessages={[
          {
            received_at: Date.UTC(2026, 9, 12, 6, 5),
            direction: "out",
            topic: "watering/pump",
            payload: "1 off",
            object_id: "pump-house",
          },
          {
            received_at: Date.UTC(2026, 9, 12, 6, 0),
            direction: "in",
            topic: "watering/slot/1/pump",
            payload: "off",
            object_id: null,
          },
        ]}
        objects={[
          {
            id: "pump-house",
            type: "pump",
            name: "House pump",
            position: { x: 0, y: 0, z: 0 },
            size: { x: 1, y: 1, z: 1 },
            facing: 0,
            colour: "slate",
          },
        ]}
      />,
    );
    expect(html).toContain('class="split open"');
    expect(html).toContain("House · Slot 1");
    expect(html).toContain("watering · newest first.");
    expect(html).toContain("watering/pump");
    expect(html).toContain(">1 off<");
    expect(html).toContain('class="dir out"');
    expect(html).toContain('class="dir"');
    expect(html).toContain("House pump");
    expect(html.indexOf("watering/pump")).toBeLessThan(html.indexOf("watering/slot/1/pump"));
    expect(html).toContain('aria-label="Close log"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-label="Direction"');
    expect(html).toContain('aria-label="Show inbound"');
    expect(html).toContain('aria-label="Show outbound"');
    expect(html).toContain('class="dir-switch"');
    expect(html).not.toContain('class="slot-strip"');
  });

  it("keeps the slot lines when a refresh fails", () => {
    const html = renderToStaticMarkup(
      <StatusPage
        snapshot={snapshot}
        openLog={{ prefix: "watering", slot: 1 }}
        logError="The log could not be loaded."
        logMessages={[
          {
            received_at: Date.UTC(2026, 9, 12, 6, 0),
            direction: "in",
            topic: "watering/slot/1/pump",
            payload: "off",
            object_id: null,
          },
        ]}
      />,
    );
    expect(html).toContain("The log could not be loaded.");
    expect(html).toContain(">off<");
    expect(html).not.toContain("No messages.");
  });

  it("shows the display name and the add button when signed in", () => {
    const named: WatchSnapshot = {
      ...snapshot,
      controllers: [{ prefix: "watering", name: "House" }],
    };
    const html = renderToStaticMarkup(
      <StatusPage
        snapshot={named}
        authenticated={true}
        onAddController={() => ""}
        onRename={() => undefined}
        onDeletePrefix={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Add controller"');
    expect(html).toContain('aria-label="Rename House"');
    expect(html).toContain('class="prefix"');
    expect(html).toContain(">watering<");
    expect(html).not.toContain('role="dialog"');
  });
});

describe("AddControllerDialog", () => {
  it("asks for a name and a prefix, and shows the refusal", () => {
    const html = renderToStaticMarkup(
      <AddControllerDialog error="Enter a name." onCancel={() => undefined} onSubmit={() => undefined} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Add controller");
    expect(html).toContain("MQTT prefix");
    expect(html).toContain("Enter a name.");
    expect(html).toContain('class="notice"');
    expect(html).toContain(">Cancel<");
    expect(html).toContain(">Add<");
  });
});

describe("DeleteConfirm", () => {
  it("asks on the page and offers Cancel and Delete", () => {
    const html = renderToStaticMarkup(
      <DeleteConfirm prefix="watering" onCancel={() => undefined} onConfirm={() => undefined} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Delete watering?");
    expect(html).toContain("It will stop being watched. Its history stays.");
    expect(html).toContain(">Cancel<");
    expect(html).toContain('class="confirm-delete"');
  });
});
