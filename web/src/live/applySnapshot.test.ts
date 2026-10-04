import { describe, expect, it } from "vitest";
import {
  applySnapshot,
  channelShowsStale,
  slotShowsStale,
} from "./applySnapshot";
import type { WatchSnapshot } from "./types";

const empty: WatchSnapshot = {
  mqtt_connected: true,
  prefixes: ["watering"],
  slots: [],
  reported: [],
  desired: [],
  active_schedule_ids: [],
  cutoff_unprotected: [],
};

describe("applySnapshot", () => {
  it("replaces the previous document instead of merging channels", () => {
    const previous: WatchSnapshot = {
      ...empty,
      reported: [
        {
          prefix: "watering",
          slot: 1,
          kind: "pump",
          channel: null,
          payload: "on",
          received_at: 1,
          stale: false,
        },
      ],
    };
    const next: WatchSnapshot = {
      ...empty,
      reported: [
        {
          prefix: "watering",
          slot: 2,
          kind: "solenoid",
          channel: 1,
          payload: "off",
          received_at: 2,
          stale: true,
        },
      ],
    };
    const applied = applySnapshot(previous, next);
    expect(applied.reported).toEqual(next.reported);
    expect(applied.reported.some((channel) => channel.kind === "pump")).toBe(false);
  });

  it("badges a stale channel and never a slot", () => {
    const channel = {
      prefix: "watering",
      slot: 1,
      kind: "sensor" as const,
      channel: 1,
      payload: "connected 2500",
      received_at: 1,
      stale: true,
    };
    const fresh = { ...channel, stale: false };
    const slot = {
      prefix: "watering",
      slot: 1,
      state: "online",
      kind: "Sensor",
      address: "0x10",
      type_id: null,
      reason: null,
      received_at: 1,
      address_warning: false,
    };
    expect(channelShowsStale(channel)).toBe(true);
    expect(channelShowsStale(fresh)).toBe(false);
    expect(slotShowsStale(slot)).toBe(false);
  });
});
