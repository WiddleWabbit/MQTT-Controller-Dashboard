import { describe, expect, it } from "vitest";
import {
  LINK_CORNER,
  LINK_WIDTH,
  LINK_Y,
  fillet,
  footprintsOf,
  linkFootprints,
  ribbonPositions,
  routeBetween,
  type PlanPoint,
} from "./route";
import type { BoxDescriptor } from "./types";

/**
 * Report whether each step of a polyline changes only one axis.
 *
 * @param points - Centreline corners.
 * @returns True when every segment is horizontal or vertical.
 */
function orthogonal(points: PlanPoint[]): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    if (previous === undefined || point === undefined) {
      return false;
    }
    const sameX = Math.abs(point.x - previous.x) < 1e-6;
    const sameZ = Math.abs(point.z - previous.z) < 1e-6;
    if (sameX === sameZ) {
      return false;
    }
  }
  return points.length >= 2;
}

/**
 * Distance from a point to a segment.
 *
 * @param x - Point x.
 * @param z - Point z.
 * @param start - Segment start.
 * @param end - Segment end.
 * @returns The distance in the ground plane.
 */
function distanceToSegment(x: number, z: number, start: PlanPoint, end: PlanPoint): number {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const length = dx * dx + dz * dz;
  if (length < 1e-12) {
    return Math.hypot(x - start.x, z - start.z);
  }
  const t = Math.min(1, Math.max(0, ((x - start.x) * dx + (z - start.z) * dz) / length));
  return Math.hypot(x - (start.x + dx * t), z - (start.z + dz * t));
}

describe("routeBetween", () => {
  it("keeps an open run on the grid", () => {
    const route = routeBetween(
      "zone",
      "pump",
      [
        { id: "zone", x: 0, z: 0, w: 2, d: 2 },
        { id: "pump", x: 6, z: 0, w: 2, d: 2 },
      ],
      LINK_CORNER,
    );
    expect(route).not.toBeNull();
    if (route === null) {
      return;
    }
    expect(orthogonal(route.points)).toBe(true);
    expect(route.samples[0]).toEqual(route.points[0]);
    expect(route.samples[route.samples.length - 1]).toEqual(route.points[route.points.length - 1]);
  });

  it("goes around a block instead of through it", () => {
    const wall = { id: "wall", x: 3, z: 0, w: 2, d: 3 };
    const route = routeBetween(
      "zone",
      "pump",
      [
        { id: "zone", x: 0, z: 0, w: 2, d: 2 },
        wall,
        { id: "pump", x: 6, z: 0, w: 2, d: 2 },
      ],
      LINK_CORNER,
    );
    expect(route).not.toBeNull();
    if (route === null) {
      return;
    }
    expect(orthogonal(route.points)).toBe(true);
    const inside = route.samples.some(
      (point) => point.x > wall.x && point.x < wall.x + wall.w && point.z > wall.z && point.z < wall.z + wall.d,
    );
    expect(inside).toBe(false);
    expect(route.samples.length).toBeGreaterThan(route.points.length);
  });

  it("uses a one-yard gap between blocks", () => {
    const route = routeBetween(
      "zone",
      "pump",
      [
        { id: "zone", x: 0, z: 2, w: 2, d: 2 },
        { id: "north", x: 2.2, z: 0, w: 3.6, d: 2.2 },
        { id: "south", x: 2.2, z: 3.2, w: 3.6, d: 2.2 },
        { id: "pump", x: 6, z: 2, w: 2, d: 2 },
      ],
      LINK_CORNER,
    );
    expect(route).not.toBeNull();
    if (route === null) {
      return;
    }
    const throughGap = route.points.some((point, index) => {
      const next = route.points[index + 1];
      if (next === undefined) {
        return false;
      }
      const x = (point.x + next.x) / 2;
      const z = (point.z + next.z) / 2;
      return x > 2.5 && x < 5.5 && z > 2.25 && z < 3.15;
    });
    expect(throughGap).toBe(true);
  });

  it("returns null when a block has no way out", () => {
    const route = routeBetween(
      "zone",
      "pump",
      [
        { id: "zone", x: 5, z: 5, w: 2, d: 2 },
        { id: "north", x: 4, z: 3, w: 4, d: 2 },
        { id: "south", x: 4, z: 7, w: 4, d: 2 },
        { id: "west", x: 3, z: 4, w: 2, d: 4 },
        { id: "east", x: 7, z: 4, w: 2, d: 4 },
        { id: "pump", x: 12, z: 5, w: 2, d: 2 },
      ],
      LINK_CORNER,
    );
    expect(route).toBeNull();
  });

  it("returns null when an end is missing", () => {
    expect(routeBetween("zone", "pump", [{ id: "zone", x: 0, z: 0, w: 1, d: 1 }], LINK_CORNER)).toBeNull();
    expect(routeBetween("zone", "zone", [{ id: "zone", x: 0, z: 0, w: 1, d: 1 }], LINK_CORNER)).toBeNull();
  });
});

describe("fillet", () => {
  it("insets a right-angle corner", () => {
    const corner = { x: 4, z: 0 };
    const samples = fillet([{ x: 0, z: 0 }, corner, { x: 4, z: 4 }], LINK_CORNER);
    const nearest = Math.min(...samples.map((point) => Math.hypot(point.x - corner.x, point.z - corner.z)));
    expect(samples[0]).toEqual({ x: 0, z: 0 });
    expect(samples[samples.length - 1]).toEqual({ x: 4, z: 4 });
    expect(nearest).toBeGreaterThan(0.05);
    expect(nearest).toBeLessThan(0.25);
  });
});

describe("ribbonPositions", () => {
  it("keeps the ribbon within half the width of the centreline", () => {
    const samples = [
      { x: 0, z: 0 },
      { x: 4, z: 0 },
    ];
    const ribbon = ribbonPositions(samples, LINK_WIDTH, LINK_Y);
    expect(ribbon.indices.length).toBeGreaterThan(0);
    expect(ribbon.indices.length % 3).toBe(0);
    const half = LINK_WIDTH / 2;
    let widest = 0;
    for (let index = 0; index < ribbon.positions.length; index += 3) {
      const x = ribbon.positions[index] ?? 0;
      const y = ribbon.positions[index + 1] ?? 0;
      const z = ribbon.positions[index + 2] ?? 0;
      expect(y).toBeCloseTo(LINK_Y);
      const start = samples[0];
      const end = samples[1];
      if (start === undefined || end === undefined) {
        throw new Error("samples");
      }
      expect(distanceToSegment(x, z, start, end)).toBeLessThanOrEqual(half + 1e-6);
      widest = Math.max(widest, Math.abs(z));
    }
    expect(widest).toBeGreaterThan(half * 0.9);
  });

  it("draws nothing for a single point", () => {
    const ribbon = ribbonPositions([{ x: 1, z: 1 }], LINK_WIDTH, LINK_Y);
    expect(ribbon.positions.length).toBe(0);
    expect(ribbon.indices.length).toBe(0);
  });
});

describe("linkFootprints", () => {
  const block = (id: string, type: BoxDescriptor["type"], x: number, z: number, w: number, d: number): BoxDescriptor => ({
    id,
    type,
    name: id,
    position: [x, 0, z],
    size: [w, 2, d],
    facing: 0,
    colour: "slate",
    roof: type === "building" ? { kind: "shed", rise: 2 } : undefined,
  });

  it("routes around the part of a building that sits on the lawn", () => {
    const zone = block("zone", "zone", 0, 0, 2, 2);
    const pump = block("pump", "pump", 8, 0, 2, 2);
    const house = block("house", "building", 3, 0, 2, 3);
    const footprints = linkFootprints([zone, pump, house]);
    const obstacle = footprints.find((item) => item.id === "house");
    expect(obstacle).toEqual({ id: "house", x: 3, z: 0, w: 2, d: 3 });
    const route = routeBetween("zone", "pump", footprints, LINK_CORNER);
    expect(route).not.toBeNull();
    if (route === null || obstacle === undefined) {
      return;
    }
    const inside = route.samples.some(
      (point) => point.x > obstacle.x && point.x < obstacle.x + obstacle.w && point.z > obstacle.z && point.z < obstacle.z + obstacle.d,
    );
    expect(inside).toBe(false);

    const overhang = block("over", "building", 14, 0, 8, 4);
    const clipped = linkFootprints([block("bed", "zone", 0, 0, 1, 1), overhang]).find((item) => item.id === "over");
    expect(clipped?.w).toBeLessThan(8);
    expect(clipped?.x).toBe(14);
  });

  it("leaves the notch of an L out of the obstacle", () => {
    const house: BoxDescriptor = {
      ...block("house", "building", 0, 0, 8, 6),
      extendsYard: true,
      outline: [
        { x: 0, z: 0 },
        { x: 8, z: 0 },
        { x: 8, z: 4 },
        { x: 5, z: 4 },
        { x: 5, z: 6 },
        { x: 0, z: 6 },
      ],
    };
    const pieces = linkFootprints([house]);
    const covers = (x: number, z: number) => pieces.some((item) => x > item.x && x < item.x + item.w && z > item.z && z < item.z + item.d);
    expect(covers(6, 5)).toBe(false);
    expect(covers(2, 2)).toBe(true);
    expect(covers(2, 5)).toBe(true);

    const turned = { ...block("turn", "building", 0, 0, 6, 4), facing: 90 as const, extendsYard: true };
    expect(linkFootprints([turned])).toEqual([{ id: "turn", x: 1, z: -1, w: 4, d: 6 }]);
  });
});

describe("footprintsOf", () => {
  it("uses the ground rectangle and ignores height", () => {
    expect(footprintsOf([{ id: "a", position: [1, 9, 2], size: [3, 8, 4] }])).toEqual([
      { id: "a", x: 1, z: 2, w: 3, d: 4 },
    ]);
  });
});
