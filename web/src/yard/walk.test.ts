import { describe, expect, it } from "vitest";
import { frontPose, homePose, lerpPose } from "./poses";
import type { SceneObject } from "./types";
import { applyObjectDetails, flightProgress, orderedOfType, stepObject } from "./walk";

function block(id: string, name: string, type: SceneObject["type"] = "zone"): SceneObject {
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0, z: 0 },
    size: { x: 2, y: 1, z: 2 },
    facing: 0,
    colour: "green",
  };
}

describe("orderedOfType", () => {
  it("keeps one type and orders it by name, then id", () => {
    const objects = [
      block("z-b", "Zebra"),
      block("tank", "Main", "tank"),
      block("z-10", "Bed 10"),
      block("z-2", "Bed 2"),
      block("z-a2", "apple"),
      block("z-a1", "Apple"),
    ];
    expect(orderedOfType(objects, "zone").map((object) => object.id)).toEqual([
      "z-a1",
      "z-a2",
      "z-2",
      "z-10",
      "z-b",
    ]);
  });
});

describe("stepObject", () => {
  const list = [block("a", "A"), block("b", "B"), block("c", "C")];

  it("wraps to the next and previous object of that list", () => {
    expect(stepObject(list, "a", 1)).toBe("b");
    expect(stepObject(list, "c", 1)).toBe("a");
    expect(stepObject(list, "a", -1)).toBe("c");
    expect(stepObject([], "a", 1)).toBeNull();
    expect(stepObject(list, "missing", 1)).toBe("a");
  });
});

describe("flightProgress", () => {
  it("spans 600 ms and smoothsteps before the end", () => {
    expect(flightProgress(0)).toBe(0);
    expect(flightProgress(-10)).toBe(0);
    expect(flightProgress(600)).toBe(1);
    expect(flightProgress(900)).toBe(1);
    const start = homePose([]);
    const face = frontPose({
      id: "far",
      type: "zone",
      name: "Far",
      position: [20, 0, 0],
      size: [4, 2, 4],
      facing: 0,
      colour: "green",
    });
    const early = lerpPose(start, face, flightProgress(150));
    const linear = start.position[0] + (face.position[0] - start.position[0]) * 0.25;
    const smooth = 0.25 * 0.25 * (3 - 2 * 0.25);
    const eased = start.position[0] + (face.position[0] - start.position[0]) * smooth;
    expect(early.position[0]).toBeCloseTo(eased, 5);
    expect(Math.abs(early.position[0] - linear)).toBeGreaterThan(0.5);
    expect(lerpPose(start, face, flightProgress(600)).position).toEqual(face.position);
  });
});

describe("applyObjectDetails", () => {
  const tank = block("tank-main", "Main", "tank");

  it("stores a tank name and calibration, and rejects a bad field", () => {
    const saved = applyObjectDetails(tank, {
      name: "  House tank  ",
      capacity: "1000",
      rawEmpty: "4000",
      rawFull: "1000",
    });
    expect(saved).toEqual({
      object: {
        ...tank,
        name: "House tank",
        capacity_litres: 1000,
        raw_empty: 4000,
        raw_full: 1000,
      },
    });
    expect(applyObjectDetails(tank, { name: "  ", capacity: "", rawEmpty: "", rawFull: "" })).toEqual({
      error: "The name needs 1 to 80 characters.",
    });
    expect(applyObjectDetails(tank, { name: "Main", capacity: "0", rawEmpty: "", rawFull: "" })).toEqual({
      error: "Capacity must be a positive number, or blank.",
    });
    expect(applyObjectDetails(tank, { name: "Main", capacity: "", rawEmpty: "1.5", rawFull: "" })).toEqual({
      error: "A raw point must be a whole number, or blank.",
    });
    const cleared = applyObjectDetails(tank, { name: "Main", capacity: "", rawEmpty: "", rawFull: "" });
    expect(cleared).toEqual({
      object: { ...tank, capacity_litres: null, raw_empty: null, raw_full: null },
    });
  });

  it("stores a zero offset, clears blank or zero, and keeps it on a rename", () => {
    const offset = applyObjectDetails(tank, {
      name: "Main",
      capacity: "1000",
      rawEmpty: "",
      rawFull: "",
      zero: "500",
    });
    expect(offset).toEqual({
      object: { ...tank, capacity_litres: 1000, raw_empty: null, raw_full: null, zero_litres: 500 },
    });
    const negative = applyObjectDetails(tank, {
      name: "Main",
      capacity: "",
      rawEmpty: "",
      rawFull: "",
      zero: "-12.5",
    });
    expect(negative).toEqual({
      object: { ...tank, capacity_litres: null, raw_empty: null, raw_full: null, zero_litres: -12.5 },
    });
    const held = { ...tank, zero_litres: 200 };
    expect(applyObjectDetails(held, { name: "House", capacity: "", rawEmpty: "", rawFull: "" })).toEqual({
      object: { ...held, name: "House", capacity_litres: null, raw_empty: null, raw_full: null },
    });
    expect(applyObjectDetails(held, { name: "Main", capacity: "", rawEmpty: "", rawFull: "", zero: "" })).toEqual({
      object: { ...tank, capacity_litres: null, raw_empty: null, raw_full: null },
    });
    expect(applyObjectDetails(held, { name: "Main", capacity: "", rawEmpty: "", rawFull: "", zero: "0" })).toEqual({
      object: { ...tank, capacity_litres: null, raw_empty: null, raw_full: null },
    });
    expect(applyObjectDetails(tank, { name: "Main", capacity: "", rawEmpty: "", rawFull: "", zero: "nope" })).toEqual({
      error: "Zero must be a number, or blank.",
    });
  });

  it("renames a zone and does not add calibration", () => {
    const zone = block("zone-garden", "Garden");
    expect(applyObjectDetails(zone, { name: "Front", capacity: "5", rawEmpty: "1", rawFull: "2" })).toEqual({
      object: { ...zone, name: "Front" },
    });
  });

  it("stores a pump's source tanks and omits an empty list", () => {
    const pump = block("pump-house", "Pump", "pump");
    const saved = applyObjectDetails(
      { ...pump, source_tank_ids: ["tank-old"] },
      { name: " House ", capacity: "", rawEmpty: "", rawFull: "", sourceTankIds: ["tank-a", "tank-b"] },
    );
    expect(saved).toEqual({
      object: { ...pump, name: "House", source_tank_ids: ["tank-a", "tank-b"] },
    });
    const cleared = applyObjectDetails(pump, {
      name: "Pump",
      capacity: "",
      rawEmpty: "",
      rawFull: "",
      sourceTankIds: [],
    });
    expect(cleared).toEqual({ object: pump });
  });
});
