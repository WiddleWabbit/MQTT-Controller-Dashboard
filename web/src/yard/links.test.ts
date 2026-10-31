import { describe, expect, it } from "vitest";
import type { DesiredBit, ReportedChannel } from "../live/types";
import { drawYardLinks, yardLinks, type LinkSchedule, type YardLink } from "./links";
import type { BindingItem } from "./types";

const blocks = [
  { id: "lawn", type: "zone" },
  { id: "bed", type: "zone" },
  { id: "house", type: "pump" },
  { id: "bore", type: "pump" },
  { id: "tank", type: "tank" },
  { id: "spare", type: "tank" },
  { id: "ctrl", type: "controller" },
  { id: "plant", type: "plant" },
  { id: "decor", type: "decor" },
];

const bindings: BindingItem[] = [
  { object_id: "lawn", prefix: "bed-1", slot: 0, channel: 1, kind: "solenoid" },
  { object_id: "bed", prefix: "bed-1", slot: 0, channel: 2, kind: "solenoid" },
  { object_id: "house", prefix: "bed-1", slot: 1, channel: null, kind: "pump" },
  { object_id: "bore", prefix: "bed-1", slot: 2, channel: null, kind: "pump" },
  { object_id: "tank", prefix: "bed-1", slot: 3, channel: 0, kind: "sensor" },
  { object_id: "ctrl", prefix: "bed-1", slot: null, channel: null, kind: "controller" },
  { object_id: "decor", prefix: "bed-1", slot: null, channel: null, kind: "sensor" },
];

/**
 * One pump report. The channel is ignored for a pump.
 *
 * @param payload - Reported payload.
 * @param slot - Pump slot. Defaults to the house pump.
 * @returns The channel row.
 */
function report(payload: string, slot = 1): ReportedChannel {
  return { prefix: "bed-1", slot, kind: "pump", channel: 7, payload, received_at: 1, stale: false };
}

/**
 * One desired pump bit.
 *
 * @param on - Whether the dashboard wants the pump on.
 * @param slot - Pump slot. Defaults to the house pump.
 * @returns The desired row.
 */
function want(on: boolean, slot = 1): DesiredBit {
  return { prefix: "bed-1", slot, kind: "pump", channel: null, on, manual_hold: false };
}

/**
 * One schedule row in the wire shape.
 *
 * @param phase - Schedule phase.
 * @param zones - Zone ids.
 * @param pump - Pump id.
 * @returns The schedule.
 */
function run(phase: string, zones: string[] = ["lawn"], pump = "house"): LinkSchedule {
  return { zone_ids: zones, pump_id: pump, phase };
}

/**
 * Find the link between two blocks, in either stored order.
 *
 * @param links - Links under test.
 * @param left - One end.
 * @param right - The other end.
 * @returns The link, or undefined.
 */
function pair(links: YardLink[], left: string, right: string): YardLink | undefined {
  return links.find(
    (link) =>
      (link.fromId === left && link.toId === right) || (link.fromId === right && link.toId === left),
  );
}

describe("yardLinks", () => {
  it("draws a flat blue line while a run is not confirmed", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("starting")],
      bindings,
      reported: [report("off")],
      desired: [want(true)],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "house", tone: "blue", pulse: false }]);
  });

  it("pulses blue when the pump is on and should be on", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [{ ...report("on"), stale: true }],
      desired: [want(true)],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "house", tone: "blue", pulse: true }]);
  });

  it("pulses yellow when the pump is on and should be off", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("stopping")],
      bindings,
      reported: [report("on")],
      desired: [want(false)],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "house", tone: "yellow", pulse: true }]);
  });

  it("stays a flat blue line once a stopping pump has reported off", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [report("off")],
      desired: [want(false)],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "house", tone: "blue", pulse: false }]);
  });

  it("draws nothing for an idle or unknown schedule", () => {
    expect(
      yardLinks({
        blocks,
        schedules: [run("idle"), run("later")],
        bindings,
        reported: [report("on")],
        desired: [want(true)],
        focusId: null,
      }),
    ).toEqual([]);
  });

  it("does not invent a pump line from a zone that is merely on", () => {
    const links = yardLinks({
      blocks,
      schedules: [],
      bindings,
      reported: [
        report("off"),
        { prefix: "bed-1", slot: 0, kind: "solenoid", channel: 1, payload: "on", received_at: 1, stale: false },
      ],
      desired: [want(false)],
      focusId: null,
    });
    expect(links).toEqual([]);
  });

  it("draws one line per zone and ignores a repeated zone id", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running", ["lawn", "lawn", "bed", "missing", "house"])],
      bindings,
      reported: [],
      desired: [],
      focusId: null,
    });
    expect(links).toEqual([
      { fromId: "lawn", toId: "house", tone: "blue", pulse: false },
      { fromId: "bed", toId: "house", tone: "blue", pulse: false },
    ]);
  });

  it("skips a schedule whose pump is gone", () => {
    expect(
      yardLinks({
        blocks,
        schedules: [run("running", ["lawn"], "gone")],
        bindings,
        reported: [],
        desired: [],
        focusId: null,
      }),
    ).toEqual([]);
  });

  it("reads camelCase schedule fields", () => {
    const links = yardLinks({
      blocks,
      schedules: [{ zoneIds: ["bed"], pumpId: "bore", phase: "starting" }],
      bindings,
      reported: [],
      desired: [],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "bed", toId: "bore", tone: "blue", pulse: false }]);
  });

  it("draws a grey line from a tank to its controller", () => {
    const links = yardLinks({
      blocks,
      schedules: [],
      bindings,
      reported: [],
      desired: [],
      focusId: "tank",
    });
    expect(links).toEqual([{ fromId: "tank", toId: "ctrl", tone: "grey", pulse: false }]);
  });

  it("draws nothing for a tank that is not linked", () => {
    expect(
      yardLinks({
        blocks,
        schedules: [],
        bindings,
        reported: [],
        desired: [],
        focusId: "spare",
      }),
    ).toEqual([]);
  });

  it("draws grey lines from a zone to its pumps and its controller", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("idle", ["lawn"], "house"), run("idle", ["lawn", "bed"], "bore")],
      bindings,
      reported: [report("on"), report("on", 2)],
      desired: [want(true), want(true, 2)],
      focusId: "lawn",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "lawn", "bore")).toEqual({ fromId: "lawn", toId: "bore", tone: "grey", pulse: false });
    expect(pair(links, "lawn", "ctrl")).toEqual({ fromId: "lawn", toId: "ctrl", tone: "grey", pulse: false });
    expect(links).toHaveLength(3);
  });

  it("draws grey lines from a pump to its zones and its controller", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("idle", ["lawn", "bed"], "house"), run("idle", ["bed"], "bore")],
      bindings,
      reported: [],
      desired: [],
      focusId: "house",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "bed", "house")).toEqual({ fromId: "bed", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "house", "ctrl")).toEqual({ fromId: "house", toId: "ctrl", tone: "grey", pulse: false });
    expect(pair(links, "bed", "bore")).toBeUndefined();
    expect(links).toHaveLength(3);
  });

  it("draws grey lines from a controller to the blocks on its prefix", () => {
    const links = yardLinks({
      blocks,
      schedules: [],
      bindings,
      reported: [],
      desired: [],
      focusId: "ctrl",
    });
    expect(pair(links, "lawn", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "bed", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "house", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "bore", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "tank", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "decor", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "plant", "ctrl")).toBeUndefined();
    expect(pair(links, "spare", "ctrl")).toBeUndefined();
  });

  it("keeps a running line while a plant is selected", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [report("on")],
      desired: [want(true)],
      focusId: "plant",
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "house", tone: "blue", pulse: true }]);
  });

  it("keeps a confirmed run pulsing when that zone is selected", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [report("on")],
      desired: [want(true)],
      focusId: "lawn",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "lawn", "ctrl")?.tone).toBe("grey");
  });

  it("draws a running line while a controller is selected", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [report("on")],
      desired: [want(true)],
      focusId: "ctrl",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "tank", "ctrl")?.tone).toBe("grey");
  });

  it("keeps the running colour when that pair is also selected", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("starting")],
      bindings,
      reported: [report("off")],
      desired: [want(true)],
      focusId: "lawn",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: false });
    expect(pair(links, "lawn", "ctrl")?.tone).toBe("grey");
  });

  it("turns a selected pair yellow when its pump is on and should be off", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("idle")],
      bindings,
      reported: [report("on")],
      desired: [want(false)],
      focusId: "house",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "yellow", pulse: true });
    expect(pair(links, "house", "ctrl")).toEqual({ fromId: "house", toId: "ctrl", tone: "grey", pulse: false });
  });

  it("lets yellow replace blue when the same pair is running and should be off", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running"), run("idle")],
      bindings,
      reported: [report("on")],
      desired: [want(false)],
      focusId: "lawn",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "yellow", pulse: true });
  });
});

describe("drawYardLinks", () => {
  it("drops a pair that has no way around", () => {
    const input = {
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [],
      desired: [],
      focusId: null,
    };
    expect(yardLinks(input)).toHaveLength(1);
    expect(
      drawYardLinks(input, [
        { id: "lawn", x: 5, z: 5, w: 2, d: 2 },
        { id: "north", x: 4, z: 3, w: 4, d: 2 },
        { id: "south", x: 4, z: 7, w: 4, d: 2 },
        { id: "west", x: 3, z: 4, w: 2, d: 4 },
        { id: "east", x: 7, z: 4, w: 2, d: 4 },
        { id: "house", x: 12, z: 5, w: 2, d: 2 },
      ]),
    ).toEqual([]);
  });
});
