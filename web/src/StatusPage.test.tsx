import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusPage } from "./StatusPage";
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

  it("shows Reset only when the pump reports a fault", () => {
    const signedIn = { authenticated: true, onCommand: () => undefined };
    const off = renderToStaticMarkup(<StatusPage snapshot={pump("off")} {...signedIn} />);
    const fault = renderToStaticMarkup(<StatusPage snapshot={pump("fault")} {...signedIn} />);
    expect(off).not.toContain("Reset");
    expect(fault).toContain("Reset");
    expect(off).toContain(">On<");
    expect(off).toContain(">Off<");
  });
});
