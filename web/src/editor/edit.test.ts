import { describe, expect, it } from "vitest";
import {
  changeObjectType,
  channelsFor,
  chooseRoof,
  chooseShape,
  clearCornerCut,
  createObject,
  cutCorner,
  dragPosition,
  dropSourceTank,
  readCornerCuts,
  resizeAxis,
  setCornerCut,
  setEdgeOpen,
  setPosition,
  rotateQuarter,
  rotateQuarterBack,
  setExtendsYard,
  setGrowth,
  setPotGrid,
  setUprights,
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
        zero_litres: 40,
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
    expect(tank).not.toHaveProperty("zero_litres");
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
    const pots = changeObjectType({ ...zone, shape: "thin-pots", pots_across: 8, pot_rows: 5 }, "tank");
    expect(pots.type).toBe("tank");
    expect(pots).not.toHaveProperty("shape");
    expect(pots).not.toHaveProperty("pots_across");
    expect(pots).not.toHaveProperty("pot_rows");
  });

  it("keeps a tree on a plant or a zone and drops it on any other type", () => {
    const tree: SceneObject = { ...zone, shape: "tree", growth: "mid" };
    const plant = changeObjectType(tree, "plant");
    expect(plant.type).toBe("plant");
    expect(plant.shape).toBe("tree");
    expect(plant.growth).toBe("mid");
    const back = changeObjectType(plant, "zone");
    expect(back.shape).toBe("tree");
    expect(back.growth).toBe("mid");
    const tank = changeObjectType(tree, "tank");
    expect(tank.type).toBe("tank");
    expect(tank).not.toHaveProperty("shape");
    expect(tank).not.toHaveProperty("growth");
    const decor = changeObjectType(plant, "decor");
    expect(decor).not.toHaveProperty("shape");
    expect(decor).not.toHaveProperty("growth");
    const vine: SceneObject = { ...zone, shape: "trellis", growth: "mid", uprights: 11 };
    const keptVine = changeObjectType(vine, "plant");
    expect(keptVine.uprights).toBe(11);
    expect(changeObjectType(keptVine, "zone").uprights).toBe(11);
    const dropped = changeObjectType(vine, "tank");
    expect(dropped).not.toHaveProperty("uprights");
    expect(dropped).not.toHaveProperty("growth");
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

  it("cuts one corner, resizes that bite, and scales the outline", () => {
    const created = createObject("building", "house", { x: 0, y: 0, z: 0 });
    expect(readCornerCuts(created.size.x, created.size.z, created.outline)).toEqual([null, null, null, null]);
    const first = cutCorner(created, 2);
    expect(first.position).toEqual(created.position);
    expect(first.size).toEqual(created.size);
    expect(first.outline).toEqual([
      { x: 0, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 4 },
      { x: 6, z: 4 },
      { x: 6, z: 6 },
      { x: 0, z: 6 },
    ]);
    expect(cutCorner(first, 2)).toBe(first);
    const cut = setCornerCut(first, 2, 2, 3);
    expect(cut.outline).toEqual([
      { x: 0, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 4 },
      { x: 5, z: 4 },
      { x: 5, z: 6 },
      { x: 0, z: 6 },
    ]);
    expect(readCornerCuts(cut.size.x, cut.size.z, cut.outline)).toEqual([null, null, { along: 2, depth: 3 }, null]);
    expect(setCornerCut(cut, 2, 3, 4).outline).toEqual([
      { x: 0, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 3 },
      { x: 4, z: 3 },
      { x: 4, z: 6 },
      { x: 0, z: 6 },
    ]);
    const shorter = setCornerCut(cut, 2, 1, 1);
    expect(shorter.outline).toHaveLength(6);
    expect(shorter.outline).toEqual([
      { x: 0, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 5 },
      { x: 7, z: 5 },
      { x: 7, z: 6 },
      { x: 0, z: 6 },
    ]);
    expect(setCornerCut(first, 2, 0, 4).outline).toEqual([
      { x: 0, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 5 },
      { x: 4, z: 5 },
      { x: 4, z: 6 },
      { x: 0, z: 6 },
    ]);
    expect(setCornerCut(cut, 2, 0, 0)).not.toHaveProperty("outline");
    expect(setCornerCut(first, 2, Number.NaN, 2)).toBe(first);
    const both = cutCorner(first, 0);
    expect(both.outline).toEqual([
      { x: 0, z: 2 },
      { x: 2, z: 2 },
      { x: 2, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 4 },
      { x: 6, z: 4 },
      { x: 6, z: 6 },
      { x: 0, z: 6 },
    ]);
    const front = setCornerCut(cutCorner(created, 0), 0, 1, 6);
    const clamped = setCornerCut(cutCorner(front, 1), 1, 6, 1);
    expect(readCornerCuts(clamped.size.x, clamped.size.z, clamped.outline)?.[1]).toEqual({ along: 1, depth: 1 });
    const narrow = cutCorner(resizeAxis(created, "x", 2), 0);
    expect(cutCorner(narrow, 1)).toBe(narrow);
    expect(clearCornerCut(cut, 2)).not.toHaveProperty("outline");
    expect(clearCornerCut(created, 2)).toBe(created);
    const opened = setEdgeOpen(cut, 0, true);
    expect(opened.open).toEqual([0]);
    expect(setEdgeOpen(opened, 0, false)).not.toHaveProperty("open");
    expect(setCornerCut(opened, 2, 3, 4).open).toEqual([0]);
    expect(setCornerCut(setEdgeOpen(first, 3, true), 2, 1, 1)).not.toHaveProperty("open");
    const wider = resizeAxis(cut, "x", 10);
    expect(wider.size.x).toBe(10);
    expect(wider.outline).toEqual([
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 4 },
      { x: 6, z: 4 },
      { x: 6, z: 6 },
      { x: 0, z: 6 },
    ]);
    const odd: SceneObject = {
      ...created,
      outline: [
        { x: 0, z: 0 },
        { x: 3, z: 0 },
        { x: 3, z: 2 },
        { x: 5, z: 2 },
        { x: 5, z: 0 },
        { x: 8, z: 0 },
        { x: 8, z: 6 },
        { x: 0, z: 6 },
      ],
    };
    expect(readCornerCuts(8, 6, odd.outline)).toBeNull();
    expect(cutCorner(odd, 2)).toBe(odd);
    expect(resizeAxis(odd, "x", 10)).not.toHaveProperty("outline");
    const cleared = changeObjectType({ ...cut, open: [0] }, "zone");
    expect(cleared).not.toHaveProperty("outline");
    expect(cleared).not.toHaveProperty("open");
    expect(cleared).not.toHaveProperty("roof");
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

  it("sets a thin-pot grid and drops it with the shape", () => {
    const grooved: SceneObject = {
      ...zone,
      profile: { kind: "grooves", form: "trapezoid", depth: 0.06, width: 0.12, spacing: 0.4 },
    };
    const chosen = chooseShape(grooved, "thin-pots");
    expect(chosen.shape).toBe("thin-pots");
    expect(chosen.pots_across).toBe(4);
    expect(chosen.pot_rows).toBe(3);
    expect(chosen).not.toHaveProperty("profile");
    const kept = chooseShape({ ...chosen, pots_across: 8, pot_rows: 5 }, "thin-pots");
    expect(kept.pots_across).toBe(8);
    expect(kept.pot_rows).toBe(5);
    const cleared = chooseShape(kept, "box");
    expect(cleared.shape).toBe("box");
    expect(cleared).not.toHaveProperty("pots_across");
    expect(cleared).not.toHaveProperty("pot_rows");
    const pot = chooseShape(kept, "pot");
    expect(pot.shape).toBe("pot");
    expect(pot).not.toHaveProperty("pots_across");
    expect(pot).not.toHaveProperty("pot_rows");
    const grid = setPotGrid(kept, 8.6, 0);
    expect(grid.pots_across).toBe(9);
    expect(grid.pot_rows).toBe(1);
    expect(setPotGrid(kept, 20, 13)).toEqual({ ...kept, pots_across: 16, pot_rows: 12 });
    expect(setPotGrid(kept, Number.NaN, 2)).toBe(kept);
    expect(setPotGrid(zone, 6, 2)).toBe(zone);
  });

  it("stores full growth on a trellis and drops the stage with the shape", () => {
    const grooved: SceneObject = {
      ...zone,
      profile: { kind: "grooves", form: "trapezoid", depth: 0.06, width: 0.12, spacing: 0.4 },
    };
    const chosen = chooseShape(grooved, "trellis");
    expect(chosen.shape).toBe("trellis");
    expect(chosen.growth).toBe("full");
    expect(chosen.uprights).toBe(8);
    expect(chosen).not.toHaveProperty("profile");
    expect(chosen).not.toHaveProperty("pots_across");
    const kept = chooseShape({ ...chosen, growth: "small", uprights: 11 }, "tree");
    expect(kept.shape).toBe("tree");
    expect(kept.growth).toBe("small");
    expect(kept).not.toHaveProperty("uprights");
    expect(setGrowth(kept, "mid").growth).toBe("mid");
    const again = chooseShape(kept, "trellis");
    expect(again.uprights).toBe(8);
    expect(setUprights(again, 8.6).uprights).toBe(9);
    expect(setUprights(again, 20).uprights).toBe(16);
    expect(setUprights(again, 0).uprights).toBe(2);
    expect(setUprights(again, Number.NaN)).toBe(again);
    expect(setUprights(kept, 6)).toBe(kept);
    expect(setGrowth(zone, "small")).toBe(zone);
    const cleared = chooseShape(kept, "box");
    expect(cleared.shape).toBe("box");
    expect(cleared).not.toHaveProperty("growth");
    const fromPots = chooseShape({ ...zone, shape: "thin-pots", pots_across: 8, pot_rows: 5 }, "shrub");
    expect(fromPots.shape).toBe("shrub");
    expect(fromPots.growth).toBe("full");
    expect(fromPots).not.toHaveProperty("pots_across");
    expect(fromPots).not.toHaveProperty("pot_rows");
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
