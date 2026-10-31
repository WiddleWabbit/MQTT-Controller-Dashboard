import { describe, expect, it } from "vitest";
import {
  HOLD_BAND,
  WALL_THICKNESS,
  contentRect,
  holdHeight,
  planBuilding,
  roofHeight,
  shellGeometry,
  viewPoints,
  type BuildingInput,
  type XZRect,
} from "./building";
import type { BoxDescriptor } from "./types";

const GARDEN: readonly [number, number, number] = [1, 1, 1];
const HOUSE_SIDE: readonly [number, number, number] = [-1, 1, -1];

function house(overrides: Partial<BuildingInput> = {}): BuildingInput {
  return {
    id: "house",
    position: [-8, 0, -8],
    size: [6, 6, 6],
    facing: 0,
    roof: { kind: "gable", rise: 3 },
    extendsYard: false,
    ...overrides,
  };
}

function zone(): BoxDescriptor {
  return {
    id: "bed",
    type: "zone",
    name: "Bed",
    position: [0, 0, 0],
    size: [6, 1, 4],
    facing: 0,
    colour: "green",
  };
}

function wall(plan: ReturnType<typeof planBuilding>, id: string) {
  return plan.walls.find((item) => item.id === id);
}

function standsOn(
  span: { x0: number; z0: number; x1: number; z1: number },
  axis: "x" | "z",
  value: number,
): boolean {
  if (axis === "x") {
    return Math.abs(span.x0 - value) < 1e-4 && Math.abs(span.x1 - value) < 1e-4;
  }
  return Math.abs(span.z0 - value) < 1e-4 && Math.abs(span.z1 - value) < 1e-4;
}

describe("roofHeight", () => {
  it("puts a shed low at the front and a gable high on the ridge", () => {
    const shed = house({ roof: { kind: "shed", rise: 2 }, position: [0, 0, 0], size: [4, 3, 6] });
    expect(roofHeight(shed, 2, 0)).toBeCloseTo(3, 5);
    expect(roofHeight(shed, 2, 6)).toBeCloseTo(5, 5);
    const gable = house({ roof: { kind: "gable", rise: 2 }, position: [0, 0, 0], size: [4, 3, 6] });
    expect(roofHeight(gable, 2, 0)).toBeCloseTo(3, 5);
    expect(roofHeight(gable, 2, 3)).toBeCloseTo(5, 5);
    const turned = house({ facing: 90, roof: { kind: "shed", rise: 2 }, position: [0, 0, 0], size: [6, 3, 4] });
    expect(roofHeight(turned, 0, 2)).toBeCloseTo(3, 5);
    expect(roofHeight(turned, 6, 2)).toBeCloseTo(5, 5);
  });
});

describe("planBuilding", () => {
  const lawn: XZRect = { minX: -16, maxX: 16, minZ: -16, maxZ: 16 };

  it("keeps the backdrop and drops the shell that stands in front of the yard", () => {
    const building = house();
    const points = viewPoints([zone()], contentRect([zone()]));
    const backdrop = planBuilding(building, lawn, GARDEN, points, new Map(), false);
    expect(backdrop.roof.length).toBeGreaterThan(0);
    expect(backdrop.walls.every((item) => item.height === 6)).toBe(true);
    expect(backdrop.ghost).toBeNull();

    const across = planBuilding(building, lawn, HOUSE_SIDE, points, new Map(), false);
    expect(across.roof).toEqual([]);
    expect(wall(across, "maxZ")?.height).toBeCloseTo(1.85, 5);
    expect(across.walls.every((item) => item.height === wall(across, "maxZ")?.height)).toBe(true);
  });

  it("cuts the building off at the lawn unless it extends the yard", () => {
    const overhang = house({ position: [14, 0, 0], size: [6, 4, 4], roof: { kind: "shed", rise: 2 } });
    const edge: XZRect = { minX: -15.5, maxX: 16.5, minZ: -15.5, maxZ: 16.5 };
    const clipped = planBuilding(overhang, edge, GARDEN, [], new Map(), false);
    expect(clipped.footprint).toEqual({ minX: 14, maxX: 16.5, minZ: 0, maxZ: 4 });
    expect(clipped.walls.some((item) => item.x0 > 16.5 || item.x1 > 16.5)).toBe(false);
    expect(clipped.walls.some((item) => standsOn(item, "x", 16.5))).toBe(false);
    const extended = planBuilding({ ...overhang, extendsYard: true }, edge, GARDEN, [], new Map(), false);
    expect(extended.footprint).toEqual({ minX: 14, maxX: 20, minZ: 0, maxZ: 4 });
    const inside = house({ position: [2, 0, 2], size: [4, 3, 4] });
    const wide: XZRect = { minX: 0, maxX: 20, minZ: 0, maxZ: 20 };
    expect(planBuilding(inside, wide, GARDEN, [], new Map(), false).footprint).toEqual(
      planBuilding({ ...inside, extendsYard: true }, wide, GARDEN, [], new Map(), false).footprint,
    );
  });

  it("draws the part past the lawn only while editing", () => {
    const overhang = house({ position: [14, 0, 0], size: [6, 4, 4] });
    const edge: XZRect = { minX: 0, maxX: 16, minZ: 0, maxZ: 16 };
    const editing = planBuilding(overhang, edge, GARDEN, [], new Map(), true);
    expect(editing.ghost).not.toBeNull();
    const ghost = editing.ghost;
    if (ghost === null) {
      return;
    }
    expect(ghost.walls.some((item) => item.x0 === 20 || item.x1 === 20)).toBe(true);
    expect(ghost.walls.every((item) => item.height === 4)).toBe(true);
    expect(ghost.walls.some((item) => standsOn(item, "x", 16))).toBe(false);
    expect(editing.walls.some((item) => standsOn(item, "x", 16))).toBe(false);
    expect(planBuilding(overhang, edge, GARDEN, [], new Map(), false).ghost).toBeNull();
  });

  it("omits a foreground roof when the sight line clears the ridge", () => {
    const building = house({ position: [12, 0, 12], size: [6, 3, 6], roof: { kind: "gable", rise: 1 } });
    const bed: BoxDescriptor = { ...zone(), position: [0, 0, 0], size: [2, 1, 2] };
    const points = viewPoints([bed], contentRect([bed]));
    const plan = planBuilding(building, lawn, GARDEN, points, new Map(), true);
    expect(plan.roof).toEqual([]);
    expect(plan.walls.every((item) => item.height === 3)).toBe(true);
    const ghost = plan.ghost;
    expect(ghost).not.toBeNull();
    if (ghost === null) {
      return;
    }
    expect(ghost.roof).toEqual([]);
    expect(ghost.walls.some((item) => item.x0 === 18 || item.z0 === 18)).toBe(true);
    expect(ghost.walls.some((item) => standsOn(item, "x", 16) || standsOn(item, "z", 16))).toBe(false);
    expect(plan.walls.some((item) => standsOn(item, "x", 16) || standsOn(item, "z", 16))).toBe(false);
  });

  it("holds a lowered wall until the clearance rises clear", () => {
    expect(holdHeight(undefined, 1.85)).toBe(1.85);
    expect(holdHeight(1.85, 1.85 + HOLD_BAND - 0.01)).toBe(1.85);
    expect(holdHeight(1.85, 1.85 + HOLD_BAND)).toBeCloseTo(1.85 + HOLD_BAND, 5);
    const building = house();
    const points = viewPoints([zone()], contentRect([zone()]));
    const held = new Map<string, number>([["house:maxZ", 1.85]]);
    const across = planBuilding(building, lawn, HOUSE_SIDE, points, held, false);
    expect(wall(across, "maxZ")?.height).toBeCloseTo(1.85, 5);
    expect(across.walls.every((item) => item.height === wall(across, "maxZ")?.height)).toBe(true);
  });
});

describe("viewPoints", () => {
  it("uses the yard corners and the working blocks, not a plant", () => {
    const bed = zone();
    const plant: BoxDescriptor = { ...bed, id: "shrub", type: "plant", position: [8, 0, 0], size: [1, 5, 1] };
    const content = contentRect([bed, plant]);
    expect(content).toEqual({ minX: 0, maxX: 9, minZ: 0, maxZ: 4 });
    const points = viewPoints([bed, plant], content);
    expect(points.some((point) => point.x === 9 && point.y === 0)).toBe(true);
    expect(points.some((point) => point.y === 1 && point.x === 0)).toBe(true);
    expect(points.some((point) => point.y === 5)).toBe(false);
    expect(viewPoints([{ ...bed, id: "house", type: "building" }], null)).toEqual([]);
  });
});

describe("shellGeometry", () => {
  it("raises a wall to the height the plan asked for", () => {
    const planned = planBuilding(house({ position: [0, 0, 0], size: [4, 2, 4] }), { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }, GARDEN, [], new Map(), false);
    const mesh = shellGeometry(planned.walls, planned.roof, planned.baseY);
    let top = 0;
    for (let index = 1; index < mesh.positions.length; index += 3) {
      top = Math.max(top, mesh.positions[index] ?? 0);
    }
    expect(top).toBeCloseTo(2 + 3, 5);
    expect(mesh.indices.length).toBeGreaterThan(0);
    expect(WALL_THICKNESS).toBe(0.4);
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const x = mesh.positions[index] ?? 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    expect(minX).toBeCloseTo(-WALL_THICKNESS / 2, 5);
    expect(maxX).toBeCloseTo(4 + WALL_THICKNESS / 2, 5);
  });
});
