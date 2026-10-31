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
 * Put source tanks on the house pump.
 *
 * @param ids - Tank ids stored on that pump.
 * @returns The yard blocks.
 */
function sourced(ids: readonly string[]) {
  return blocks.map((block) => (block.id === "house" ? { ...block, sourceTankIds: ids } : block));
}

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
 * One solenoid report.
 *
 * @param channel - Solenoid channel. Lawn is 1 and the bed is 2.
 * @param payload - Reported payload.
 * @returns The channel row.
 */
function solenoid(channel: number, payload: string): ReportedChannel {
  return { prefix: "bed-1", slot: 0, kind: "solenoid", channel, payload, received_at: 1, stale: false };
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
 * One desired solenoid bit.
 *
 * @param on - Whether the dashboard wants that zone on.
 * @param channel - Solenoid channel.
 * @returns The desired row.
 */
function wantZone(on: boolean, channel: number): DesiredBit {
  return { prefix: "bed-1", slot: 0, kind: "solenoid", channel, on, manual_hold: false };
}

/**
 * One schedule row in the wire shape.
 *
 * @param phase - Schedule phase.
 * @param zones - Zone ids.
 * @param pump - Pump id.
 * @param id - Schedule id. Omitted when the row is not selectable.
 * @returns The schedule.
 */
function run(phase: string, zones: string[] = ["lawn"], pump = "house", id?: string): LinkSchedule {
  return { id, zone_ids: zones, pump_id: pump, phase };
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
  it("colours each zone from its solenoid and each source tank from the pump", () => {
    const links = yardLinks({
      blocks: sourced(["tank", "spare"]),
      schedules: [run("running", ["lawn", "bed"])],
      bindings,
      reported: [report("off"), solenoid(1, "on"), solenoid(2, "off")],
      desired: [want(true), wantZone(true, 1), wantZone(true, 2)],
      focusId: null,
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "bed", "house")).toEqual({ fromId: "bed", toId: "house", tone: "yellow", pulse: false });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "yellow", pulse: false });
    expect(pair(links, "spare", "house")).toEqual({ fromId: "spare", toId: "house", tone: "yellow", pulse: false });
    expect(pair(links, "lawn", "ctrl")).toEqual({ fromId: "lawn", toId: "ctrl", tone: "grey", pulse: false });
    expect(pair(links, "bed", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "house", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "tank", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "spare", "ctrl")).toBeUndefined();
    expect(links).toHaveLength(8);
  });

  it("pulses a stuck device yellow and leaves a wanted device that is on in blue", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("stopping", ["lawn", "bed"])],
      bindings,
      reported: [report("on"), solenoid(1, "on"), solenoid(2, "on")],
      desired: [want(false), wantZone(true, 1), wantZone(false, 2)],
      focusId: null,
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "bed", "house")).toEqual({ fromId: "bed", toId: "house", tone: "yellow", pulse: true });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "yellow", pulse: true });
  });

  it("keeps a stale on report as on", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("running")],
      bindings,
      reported: [report("on"), { ...solenoid(1, "on"), stale: true }],
      desired: [want(true), wantZone(true, 1)],
      focusId: null,
    });
    expect(pair(links, "lawn", "house")?.pulse).toBe(true);
    expect(pair(links, "lawn", "house")?.tone).toBe("blue");
    expect(pair(links, "tank", "house")?.tone).toBe("blue");
  });

  it("draws a grey line when an active device is off and not wanted", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("running", ["lawn"])],
      bindings,
      reported: [report("off"), solenoid(1, "off")],
      desired: [want(false), wantZone(false, 1)],
      focusId: null,
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "grey", pulse: false });
  });

  it("does not paint the pump colour on a zone line", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [report("on"), solenoid(1, "off")],
      desired: [want(true), wantZone(true, 1)],
      focusId: null,
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "yellow", pulse: false });
    expect(pair(links, "tank", "house")).toBeUndefined();
  });

  it("draws nothing for an idle schedule that is not open", () => {
    expect(
      yardLinks({
        blocks: sourced(["tank"]),
        schedules: [run("idle", ["lawn"], "house", "soak"), run("later")],
        bindings,
        reported: [report("on"), solenoid(1, "on")],
        desired: [want(true), wantZone(true, 1)],
        focusId: null,
        focusScheduleId: "other",
      }),
    ).toEqual([]);
  });

  it("draws a selected idle schedule in grey", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("idle", ["lawn", "bed"], "house", "soak")],
      bindings,
      reported: [report("on"), solenoid(1, "on")],
      desired: [want(true), wantZone(true, 1)],
      focusId: null,
      focusScheduleId: "soak",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "bed", "house")?.tone).toBe("grey");
    expect(pair(links, "tank", "house")?.tone).toBe("grey");
    expect(pair(links, "house", "ctrl")?.tone).toBe("grey");
    expect(pair(links, "lawn", "bore")).toBeUndefined();
    expect(links).toHaveLength(7);
  });

  it("keeps the live colour when an idle schedule names the same pair", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [
        run("idle", ["lawn", "bed"], "house", "soak"),
        run("running", ["lawn"], "house", "morning"),
      ],
      bindings,
      reported: [report("off"), solenoid(1, "off")],
      desired: [want(true), wantZone(true, 1)],
      focusId: null,
      focusScheduleId: "soak",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "yellow", pulse: false });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "yellow", pulse: false });
    expect(pair(links, "bed", "house")).toEqual({ fromId: "bed", toId: "house", tone: "grey", pulse: false });
  });

  it("does not invent a pump line from a zone that is merely on", () => {
    const links = yardLinks({
      blocks,
      schedules: [],
      bindings,
      reported: [report("off"), solenoid(1, "on")],
      desired: [want(false), wantZone(true, 1)],
      focusId: null,
    });
    expect(links).toEqual([]);
  });

  it("draws one line per zone and ignores a repeated or missing zone", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running", ["lawn", "lawn", "bed", "missing", "house"])],
      bindings: [],
      reported: [],
      desired: [],
      focusId: null,
    });
    expect(links).toEqual([
      { fromId: "lawn", toId: "house", tone: "grey", pulse: false },
      { fromId: "bed", toId: "house", tone: "grey", pulse: false },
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

  it("ignores a source id that is not a tank", () => {
    const links = yardLinks({
      blocks: sourced(["lawn", "missing"]),
      schedules: [run("running")],
      bindings: [],
      reported: [],
      desired: [],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "house", tone: "grey", pulse: false }]);
  });

  it("reads camelCase schedule fields", () => {
    const links = yardLinks({
      blocks,
      schedules: [{ zoneIds: ["bed"], pumpId: "bore", phase: "starting" }],
      bindings: [],
      reported: [],
      desired: [],
      focusId: null,
    });
    expect(links).toEqual([{ fromId: "bed", toId: "bore", tone: "grey", pulse: false }]);
  });

  it("draws a grey line from a tank to its controller", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("idle")],
      bindings,
      reported: [report("on")],
      desired: [want(false)],
      focusId: "tank",
    });
    expect(links).toEqual([{ fromId: "tank", toId: "ctrl", tone: "grey", pulse: false }]);
  });

  it("draws nothing for a tank, zone, or pump that is not linked", () => {
    expect(
      yardLinks({
        blocks,
        schedules: [run("idle", ["lawn"], "house")],
        bindings,
        reported: [],
        desired: [],
        focusId: "spare",
      }),
    ).toEqual([]);
    expect(
      yardLinks({
        blocks,
        schedules: [],
        bindings: bindings.filter((item) => item.object_id !== "house"),
        reported: [],
        desired: [],
        focusId: "house",
      }),
    ).toEqual([]);
  });

  it("draws only the controller line for a selected zone", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("idle", ["lawn"], "house"), run("idle", ["lawn", "bed"], "bore")],
      bindings,
      reported: [report("on"), report("on", 2), solenoid(1, "on")],
      desired: [want(false), want(false, 2), wantZone(true, 1)],
      focusId: "lawn",
    });
    expect(links).toEqual([{ fromId: "lawn", toId: "ctrl", tone: "grey", pulse: false }]);
  });

  it("draws the controller and the source tanks for a selected pump", () => {
    const links = yardLinks({
      blocks: sourced(["tank", "spare"]),
      schedules: [run("idle", ["lawn", "bed"], "house")],
      bindings,
      reported: [report("on")],
      desired: [want(false)],
      focusId: "house",
    });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "spare", "house")).toEqual({ fromId: "spare", toId: "house", tone: "grey", pulse: false });
    expect(pair(links, "house", "ctrl")).toEqual({ fromId: "house", toId: "ctrl", tone: "grey", pulse: false });
    expect(pair(links, "lawn", "house")).toBeUndefined();
    expect(links).toHaveLength(3);
  });

  it("draws source tanks for an unbound pump and no controller line", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [],
      bindings: bindings.filter((item) => item.object_id !== "house"),
      reported: [],
      desired: [],
      focusId: "house",
    });
    expect(links).toEqual([{ fromId: "tank", toId: "house", tone: "grey", pulse: false }]);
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
    expect(links).toHaveLength(6);
  });

  it("keeps a running line while a plant is selected", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("running")],
      bindings,
      reported: [report("on"), solenoid(1, "on")],
      desired: [want(true), wantZone(true, 1)],
      focusId: "plant",
    });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "lawn", "ctrl")?.tone).toBe("grey");
  });

  it("keeps the live colour when that zone is selected", () => {
    const links = yardLinks({
      blocks,
      schedules: [run("running")],
      bindings,
      reported: [solenoid(1, "on")],
      desired: [wantZone(true, 1)],
      focusId: "lawn",
    });
    expect(pair(links, "lawn", "house")).toEqual({ fromId: "lawn", toId: "house", tone: "blue", pulse: true });
    expect(pair(links, "lawn", "ctrl")?.tone).toBe("grey");
  });

  it("draws the schedule lines while a controller is selected", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("running")],
      bindings,
      reported: [report("on"), solenoid(1, "on")],
      desired: [want(true), wantZone(true, 1)],
      focusId: "ctrl",
    });
    expect(pair(links, "lawn", "house")?.tone).toBe("blue");
    expect(pair(links, "tank", "house")?.tone).toBe("blue");
    expect(pair(links, "decor", "ctrl")?.tone).toBe("grey");
  });

  it("lets a live tank line replace the grey line of a selected pump", () => {
    const links = yardLinks({
      blocks: sourced(["tank"]),
      schedules: [run("running")],
      bindings,
      reported: [report("on")],
      desired: [want(false)],
      focusId: "house",
    });
    expect(pair(links, "tank", "house")).toEqual({ fromId: "tank", toId: "house", tone: "yellow", pulse: true });
    expect(pair(links, "house", "ctrl")).toEqual({ fromId: "house", toId: "ctrl", tone: "grey", pulse: false });
  });
});

describe("drawYardLinks", () => {
  it("drops a pair that has no way around", () => {
    const input = {
      blocks,
      schedules: [run("running")],
      bindings: [],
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
