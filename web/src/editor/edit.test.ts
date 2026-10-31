import { describe, expect, it } from "vitest";
import {
  changeObjectType,
  channelsFor,
  chooseRoof,
  chooseShape,
  createObject,
  dragPosition,
  dropSourceTank,
  resizeAxis,
  setPosition,
  rotateQuarter,
  rotateQuarterBack,
  setExtendsYard,
  setRoofRise,
} from "./edit";
import type { HardwareChoice } from "./edit";
import type { SceneObject } from "../yard/types";

const zone: SceneObject = {
  id: "zone-garden",
  type: "zone",
  name: "Garden",
  position: { x: 2, y: 0, z: 4 },
  size: { x: 4, y: 1, z: 3 },
  facing: 0,
  colour: "green",
};

const choices: HardwareChoice[] = [
  { prefix: "watering", slot: 1, channel: 2, kind: "sensor", label: "well sensor" },
  { prefix: "watering", slot: 1, channel: 1, kind: "solenoid", label: "bed solenoid" },
  { prefix: "watering", slot: 2, channel: 1, kind: "pump", label: "house pump" },
  { prefix: "watering", slot: null, channel: null, kind: "controller", label: "watering" },
];

describe("dragPosition", () => {
  it("snaps the ground delta with half-to-even rounding", () => {
    expect(dragPosition(zone.position, { x: 0, z: 0 }, { x: 0.5, z: -1.2 })).toEqual({
      x: 2,
      y: 0,
      z: 3,
    });
    expect(dragPosition({ x: 1, y: 0, z: 0 }, { x: 0, z: 0 }, { x: 0.5, z: 0.4 })).toEqual({
      x: 2,
      y: 0,
      z: 0,
    });
  });
});

describe("resizeAxis", () => {
  it("keeps each edge between 1 and 64", () => {
    expect(resizeAxis(zone, "y", 0.4).size.y).toBe(1);
    expect(resizeAxis(zone, "x", 80).size.x).toBe(64);
    expect(resizeAxis(zone, "z", 1.5).size).toEqual({ x: 4, y: 1, z: 2 });
  });
});

describe("rotateQuarter", () => {
  it("turns facing by 90 degrees and wraps at 270", () => {
    expect(rotateQuarter(zone).facing).toBe(90);
    expect(rotateQuarter({ ...zone, facing: 270 }).facing).toBe(0);
    expect(rotateQuarterBack(zone).facing).toBe(270);
    expect(rotateQuarterBack({ ...zone, facing: 90 }).facing).toBe(0);
  });
});

describe("setPosition", () => {
  it("snaps one axis and leaves a non-finite value alone", () => {
    expect(setPosition(zone, "x", 3.5).position).toEqual({ x: 4, y: 0, z: 4 });
    expect(setPosition(zone, "z", 4.5).position.z).toBe(4);
    expect(setPosition(zone, "y", Number.NaN)).toBe(zone);
  });

  it("keeps the source tanks when a pump moves", () => {
    const pump: SceneObject = { ...zone, id: "pump-1", type: "pump", source_tank_ids: ["tank-a", "tank-b"] };
    expect(setPosition(pump, "x", 3).source_tank_ids).toEqual(["tank-a", "tank-b"]);
  });
});

describe("dropSourceTank", () => {
  it("removes one tank from every pump and omits an empty list", () => {
    const pump: SceneObject = { ...zone, id: "pump-1", type: "pump", source_tank_ids: ["tank-a", "tank-b"] };
    const tank: SceneObject = { ...zone, id: "tank-a", type: "tank", name: "A" };
    const decor: SceneObject = { ...zone, id: "path", type: "decor" };
    const once = dropSourceTank([pump, tank, decor], "tank-a");
    expect(once[0]?.source_tank_ids).toEqual(["tank-b"]);
    expect(once[1]).toBe(tank);
    expect(once[2]).toBe(decor);
    const none = dropSourceTank(once, "tank-b");
    expect(none[0]).not.toHaveProperty("source_tank_ids");
    expect(dropSourceTank([pump], "missing")[0]).toBe(pump);
  });
});

describe("changeObjectType", () => {
  it("keeps the block and drops calibration when it stops being a tank", () => {
    const decor = changeObjectType(
      {
        ...zone,
        id: "path",
        type: "decor",
        name: "Path",
        colour: "soil",
        position: { x: -2, y: 0, z: 4 },
        size: { x: 8, y: 1, z: 2 },
      },
      "tank",
    );
    expect(decor).toEqual({
      id: "path",
      type: "tank",
      name: "Path",
      colour: "soil",
      position: { x: -2, y: 0, z: 4 },
      size: { x: 8, y: 1, z: 2 },
      facing: 0,
    });
    expect(decor).not.toHaveProperty("capacity_litres");

    const tank = changeObjectType(
      {
        ...zone,
        type: "tank",
        capacity_litres: 1000,
        raw_empty: 4000,
        raw_full: 20000,
      },
      "decor",
    );
    expect(tank.type).toBe("decor");
    expect(tank.name).toBe("Garden");
    expect(tank.position).toEqual(zone.position);
    expect(tank.size).toEqual(zone.size);
    expect(tank.facing).toBe(0);
    expect(tank).not.toHaveProperty("capacity_litres");
    expect(tank).not.toHaveProperty("raw_empty");
    expect(tank).not.toHaveProperty("raw_full");
    expect(changeObjectType(zone, "zone")).toBe(zone);
  });

  it("keeps a shape and a profile when the type changes", () => {
    const next = changeObjectType(
      { ...zone, shape: "cylinder", profile: { kind: "fence", flute: "square" } },
      "decor",
    );
    expect(next.shape).toBe("cylinder");
    expect(next.profile).toEqual({ kind: "fence", flute: "square" });
    expect(next.type).toBe("decor");
  });

  it("drops a pump shape and its source tanks when the block stops being a pump", () => {
    const pump: SceneObject = {
      ...zone,
      id: "pump-1",
      type: "pump",
      name: "House",
      shape: "pump",
      source_tank_ids: ["tank-a"],
    };
    const zoneAgain = changeObjectType(pump, "zone");
    expect(zoneAgain.type).toBe("zone");
    expect(zoneAgain).not.toHaveProperty("shape");
    expect(zoneAgain).not.toHaveProperty("source_tank_ids");
    const stillRound = changeObjectType({ ...pump, shape: "cylinder" }, "zone");
    expect(stillRound.shape).toBe("cylinder");
    expect(changeObjectType(pump, "pump")).toBe(pump);
  });

  it("drops a garden bed or a pot when the block stops being a zone", () => {
    const bed: SceneObject = { ...zone, shape: "garden-bed" };
    const decor = changeObjectType(bed, "decor");
    expect(decor.type).toBe("decor");
    expect(decor).not.toHaveProperty("shape");
    const pot = changeObjectType({ ...zone, shape: "pot" }, "plant");
    expect(pot).not.toHaveProperty("shape");
    const stillRound = changeObjectType({ ...zone, shape: "cylinder" }, "tank");
    expect(stillRound.shape).toBe("cylinder");
    expect(changeObjectType(bed, "zone")).toBe(bed);
  });

  it("gives a building a shed roof and drops the roof when the type changes", () => {
    const created = createObject("building", "house", { x: 1.2, y: 0, z: 0 });
    expect(created.position.x).toBe(1);
    expect(created.size).toEqual({ x: 8, y: 4, z: 6 });
    expect(created.roof).toEqual({ kind: "shed", rise: 2 });
    const gable = setRoofRise(chooseRoof(created, "gable"), 3.2);
    expect(gable.roof).toEqual({ kind: "gable", rise: 3 });
    const extended = setExtendsYard(gable, true);
    expect(extended.extends_yard).toBe(true);
    expect(setExtendsYard(extended, false)).not.toHaveProperty("extends_yard");
    const cleared = changeObjectType(extended, "zone");
    expect(cleared.type).toBe("zone");
    expect(cleared).not.toHaveProperty("roof");
    expect(cleared).not.toHaveProperty("extends_yard");
    const fenced = changeObjectType({ ...zone, profile: { kind: "fence", flute: "square" } }, "building");
    expect(fenced.roof).toEqual({ kind: "shed", rise: 2 });
    expect(fenced).not.toHaveProperty("profile");
    expect(changeObjectType(created, "building")).toBe(created);
  });
});

describe("chooseShape", () => {
  it("clears the surface when the pump body is chosen", () => {
    const pump: SceneObject = {
      ...zone,
      id: "pump-1",
      type: "pump",
      name: "House",
      shape: "box",
      profile: { kind: "grooves", form: "trapezoid", depth: 0.06, width: 0.12, spacing: 0.4 },
    };
    const chosen = chooseShape(pump, "pump");
    expect(chosen.shape).toBe("pump");
    expect(chosen).not.toHaveProperty("profile");
    const round = chooseShape(pump, "cylinder");
    expect(round.shape).toBe("cylinder");
    expect(round.profile).toEqual(pump.profile);
  });

  it("clears the surface when a garden bed or a pot is chosen", () => {
    const grooved: SceneObject = {
      ...zone,
      profile: { kind: "grooves", form: "trapezoid", depth: 0.06, width: 0.12, spacing: 0.4 },
    };
    const bed = chooseShape(grooved, "garden-bed");
    expect(bed.shape).toBe("garden-bed");
    expect(bed).not.toHaveProperty("profile");
    const pot = chooseShape(grooved, "pot");
    expect(pot.shape).toBe("pot");
    expect(pot).not.toHaveProperty("profile");
    const round = chooseShape(grooved, "rounded-cylinder");
    expect(round.shape).toBe("rounded-cylinder");
    expect(round.profile).toEqual(grooved.profile);
  });
});

describe("channelsFor", () => {
  it("lists only the channels that object type can bind", () => {
    expect(channelsFor("tank", choices).map((item) => item.label)).toEqual(["well sensor"]);
    expect(channelsFor("zone", choices).map((item) => item.label)).toEqual(["bed solenoid"]);
    expect(channelsFor("pump", choices).map((item) => item.label)).toEqual(["house pump"]);
    expect(channelsFor("controller", choices).map((item) => item.label)).toEqual(["watering"]);
    expect(channelsFor("decor", choices)).toEqual([]);
    expect(channelsFor("plant", choices)).toEqual([]);
  });
});
