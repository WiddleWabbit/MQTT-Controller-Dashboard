import { describe, expect, it } from "vitest";
import {
  HOLD_BAND,
  WALL_THICKNESS,
  contentRect,
  holdHeight,
  planBuilding,
  roofHeight,
  shellGeometry,
  shellViewKey,
  viewPoints,
  worldFootprint,
  worldOfLocal,
  type BuildingInput,
  type RoofVertex,
  type XZRect,
} from "./building";
import type { BoxDescriptor } from "./types";

const GARDEN: readonly [number, number, number] = [1, 1, 1];
const HOUSE_SIDE: readonly [number, number, number] = [-1, 1, -1];

/**
 * Camera offset at a yaw and a pitch.
 *
 * Yaw is degrees from +Z toward +X. Pitch is degrees above the ground.
 *
 * @param yaw - Degrees about +Y.
 * @param pitch - Degrees above the horizon.
 * @param length - Distance from the look-at point.
 * @returns The offset from the look-at point to the camera.
 */
function aim(yaw: number, pitch: number, length = 1): [number, number, number] {
  const yawRadians = (yaw * Math.PI) / 180;
  const pitchRadians = (pitch * Math.PI) / 180;
  const flat = Math.cos(pitchRadians) * length;
  return [Math.sin(yawRadians) * flat, Math.sin(pitchRadians) * length, Math.cos(yawRadians) * flat];
}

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

describe("shellViewKey", () => {
  it("stays put while the camera travels along one direction", () => {
    expect(shellViewKey([1, 1, 1])).toBe(shellViewKey([12, 12, 12]));
    expect(shellViewKey([0, 0, 0])).toBe(shellViewKey([1, 1, 1]));
    expect(shellViewKey(aim(0, 36, 5))).toBe(shellViewKey(aim(0, 36, 1)));
  });

  it("keeps a one-degree nudge and steps after a few degrees", () => {
    expect(shellViewKey(aim(0, 36))).toBe("0:9");
    expect(shellViewKey(aim(1, 36))).toBe("0:9");
    expect(shellViewKey(aim(0, 37))).toBe("0:9");
    expect(shellViewKey(aim(3, 36))).toBe("1:9");
    expect(shellViewKey(aim(0, 39))).toBe("0:10");
  });

  it("treats the two names of a half turn as one bucket", () => {
    expect(shellViewKey(aim(180, 36))).toBe(shellViewKey(aim(-180, 36)));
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

const ELL = [
  { x: 0, z: 0 },
  { x: 8, z: 0 },
  { x: 8, z: 4 },
  { x: 5, z: 4 },
  { x: 5, z: 6 },
  { x: 0, z: 6 },
];

function covers(roof: readonly (readonly RoofVertex[])[], x: number, z: number): boolean {
  return roof.some((triangle) => {
    const [a, b, c] = triangle;
    if (a === undefined || b === undefined || c === undefined) {
      return false;
    }
    const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) => (px - rx) * (qz - rz) - (qx - rx) * (pz - rz);
    const d1 = side(x, z, a[0], a[2], b[0], b[2]);
    const d2 = side(x, z, b[0], b[2], c[0], c[2]);
    const d3 = side(x, z, c[0], c[2], a[0], a[2]);
    const hasNeg = d1 < -1e-4 || d2 < -1e-4 || d3 < -1e-4;
    const hasPos = d1 > 1e-4 || d2 > 1e-4 || d3 > 1e-4;
    return !(hasNeg && hasPos);
  });
}

describe("planBuilding outline", () => {
  const lawn: XZRect = { minX: -16, maxX: 16, minZ: -16, maxZ: 16 };

  it("keeps a turned corner on the footprint and leaves the notch open", () => {
    const foot = worldFootprint([0, 0, 0], [6, 4, 4], 90);
    expect(worldOfLocal([0, 0, 0], [6, 4, 4], 90, 0, 0)).toEqual({ x: foot.minX, z: foot.maxZ });
    expect(worldOfLocal([0, 0, 0], [6, 4, 4], 90, 6, 0)).toEqual({ x: foot.minX, z: foot.minZ });
    expect(worldOfLocal([0, 0, 0], [6, 4, 4], 90, 6, 4)).toEqual({ x: foot.maxX, z: foot.minZ });
    expect(worldOfLocal([0, 0, 0], [6, 4, 4], 90, 0, 4)).toEqual({ x: foot.maxX, z: foot.maxZ });

    const ell = house({ position: [0, 0, 0], size: [8, 6, 6], outline: ELL, extendsYard: true });
    const plan = planBuilding(ell, lawn, GARDEN, [], new Map(), false);
    expect(plan.walls).toHaveLength(6);
    expect(plan.walls.some((item) => standsOn(item, "x", 5))).toBe(true);
    expect(plan.walls.some((item) => standsOn(item, "x", 8) && Math.max(item.z0, item.z1) > 4.01)).toBe(false);
    expect(plan.walls.every((item) => item.x0 === item.x1 || item.z0 === item.z1)).toBe(true);
    expect(covers(plan.roof, 2, 2)).toBe(true);
    expect(covers(plan.roof, 6, 5)).toBe(false);
  });

  it("leaves an open edge out and lowers every wall together", () => {
    const points = viewPoints([zone()], contentRect([zone()]));
    const opened = planBuilding(house({ open: [2] }), lawn, GARDEN, points, new Map(), false);
    expect(wall(opened, "maxZ")).toBeUndefined();
    expect(opened.walls.every((item) => item.height === 6)).toBe(true);
    expect(opened.roof.length).toBeGreaterThan(0);

    const across = planBuilding(house({ open: [2] }), lawn, HOUSE_SIDE, points, new Map(), false);
    expect(across.roof).toEqual([]);
    expect(across.walls[0]?.height).toBeLessThan(6);
    expect(across.walls.every((item) => item.height === across.walls[0]?.height)).toBe(true);
  });

  it("continues an overhanging side and keeps an open edge out of the ghost", () => {
    const edge: XZRect = { minX: 0, maxX: 16, minZ: 0, maxZ: 16 };
    const overhang = house({
      position: [12, 0, 0],
      size: [8, 4, 6],
      outline: ELL,
      extendsYard: false,
    });
    const editing = planBuilding(overhang, edge, GARDEN, [], new Map(), true);
    expect(editing.walls.some((item) => standsOn(item, "x", 16))).toBe(false);
    expect(editing.ghost?.walls.some((item) => standsOn(item, "x", 16))).toBe(false);
    expect(editing.ghost?.walls.some((item) => item.x0 === 20 || item.x1 === 20)).toBe(true);

    const opened = planBuilding(house({ position: [14, 0, 0], size: [6, 4, 4], open: [1] }), edge, GARDEN, [], new Map(), true);
    expect(opened.ghost?.walls.some((item) => standsOn(item, "x", 20))).toBe(false);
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
