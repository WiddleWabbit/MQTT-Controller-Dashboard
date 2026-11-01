import { describe, expect, it } from "vitest";
import type { ScheduleRow } from "../schedules/form";
import type { ReportedChannel } from "../live/types";
import type { BindingItem, SceneObject } from "../yard/types";
import { phoneHome } from "./phone";

const perth = "Australia/Perth";
const sundayEarly = new Date("2026-10-18T06:12:00+08:00");

/**
 * A yard block with the fields the phone home reads.
 *
 * @param patch - Identity and the optional tank or pump fields.
 * @returns A scene object.
 */
function block(patch: Pick<SceneObject, "id" | "type" | "name"> & Partial<SceneObject>): SceneObject {
  return {
    position: { x: 0, y: 0, z: 0 },
    size: { x: 1, y: 1, z: 1 },
    facing: 0,
    colour: "green",
    ...patch,
  };
}

const tank = block({ id: "tank-rain", type: "tank", name: "Rain tank", capacity_litres: 25500 });
const pump = block({ id: "pump-bore", type: "pump", name: "Bore pump", source_tank_ids: ["tank-rain"] });
const zoneB = block({ id: "zone-b", type: "zone", name: "Veg beds" });
const zoneA = block({ id: "zone-a", type: "zone", name: "Front lawn" });

const lawn: ScheduleRow = {
  id: "lawn",
  name: "Front lawn",
  enabled: true,
  days: [6],
  start_minute: 6 * 60,
  duration_seconds: 20 * 60,
  zone_ids: ["zone-a"],
  pump_id: "pump-bore",
  colour: "green",
  phase: "idle",
  next_edge: null,
};

/**
 * A reported channel for one link.
 *
 * @param kind - Channel kind.
 * @param payload - Reported word.
 * @param channel - Solenoid or sensor channel. Null for a pump.
 * @returns The live row.
 */
function reported(kind: ReportedChannel["kind"], payload: string, channel: number | null): ReportedChannel {
  return { prefix: "shed", slot: 1, kind, channel, payload, received_at: 0, stale: false };
}

const bindings: BindingItem[] = [
  { object_id: "tank-rain", prefix: "shed", slot: 1, channel: 0, kind: "sensor" },
  { object_id: "pump-bore", prefix: "shed", slot: 2, channel: null, kind: "pump" },
  { object_id: "zone-a", prefix: "shed", slot: 3, channel: 1, kind: "solenoid" },
];

describe("phoneHome", () => {
  it("builds On now, Later, and name-ordered tanks, pumps, and zones", () => {
    const home = phoneHome({
      objects: [zoneB, pump, tank, zoneA],
      bindings,
      reported: [
        reported("sensor", "612", 0),
        { ...reported("pump", "on", null), slot: 2 },
        { ...reported("solenoid", "on", 1), slot: 3 },
      ],
      levels: [{ object_id: "tank-rain", litres: 18400 }],
      schedules: [lawn],
      now: sundayEarly,
      timeZone: perth,
    });
    expect(home.onNow).toEqual([{ id: "lawn", name: "Front lawn", minutesLeft: 8, progress: 0.6 }]);
    expect(home.later).toBeNull();
    expect(home.pumpsOn.map((item) => item.id)).toEqual(["pump-bore"]);
    expect(home.tanks).toEqual([
      { id: "tank-rain", name: "Rain tank", litres: 18400, capacity: 25500, percent: 72 },
    ]);
    expect(home.pumps).toEqual([{ id: "pump-bore", name: "Bore pump", on: true, sources: "Rain tank" }]);
    expect(home.zones.map((item) => item.name)).toEqual(["Front lawn", "Veg beds"]);
    expect(home.zones[0]).toMatchObject({ on: true, label: "on" });
    expect(home.zones[1]).toMatchObject({ on: false, label: "—" });
  });

  it("leaves percent unset when the tank has no reading", () => {
    const home = phoneHome({
      objects: [block({ id: "tank-rain", type: "tank", name: "Rain tank", capacity_litres: 25500 })],
      bindings: [],
      reported: [],
      levels: [],
      schedules: [],
      now: sundayEarly,
      timeZone: perth,
    });
    expect(home.tanks[0]).toMatchObject({ litres: null, percent: null });
    expect(home.onNow).toEqual([]);
    expect(home.pumpsOn).toEqual([]);
  });
});
