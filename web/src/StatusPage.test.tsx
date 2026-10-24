import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeleteConfirm, StatusPage } from "./StatusPage";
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
    expect(html).toContain("Broker disconnected");
    expect(html).toContain("Online Pump");
    expect(html).toContain("connected 2500");
    expect(html.match(/class="stale"/g)).toHaveLength(1);
    expect(html).not.toContain("<button");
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
    expect(html).not.toContain('role="dialog"');
  });

  it("hides Delete when signed out", () => {
    const html = renderToStaticMarkup(
      <StatusPage snapshot={snapshot} onDeletePrefix={() => undefined} />,
    );
    expect(html).not.toContain("Delete");
    expect(html).not.toContain("<button");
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
