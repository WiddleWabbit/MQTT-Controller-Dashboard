import { describe, expect, it } from "vitest";
import { buildBody } from "./body";
import { FENCE_RIB, SHEET_THICKNESS } from "./profile";

function extent(positions: Float32Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[index + axis] ?? 0;
      min[axis] = Math.min(min[axis] ?? 0, value);
      max[axis] = Math.max(max[axis] ?? 0, value);
    }
  }
  return { min, max };
}

describe("buildBody", () => {
  it("keeps a flat rectangle and a flat cylinder on the shared meshes", () => {
    expect(buildBody("box", [4, 1, 2], { kind: "flat" }).mode).toBe("box");
    expect(buildBody("cylinder", [2, 3, 2], { kind: "flat" }).mode).toBe("cylinder");
  });

  it("draws a fence as a thin sheet across the block face", () => {
    const sheet = buildBody("box", [4, 2, 3], { kind: "fence", flute: "trapezoid" });
    expect(sheet.mode).toBe("custom");
    if (sheet.mode !== "custom") {
      return;
    }
    const box = extent(sheet.positions);
    expect((box.max[0] ?? 0) - (box.min[0] ?? 0)).toBeCloseTo(4, 4);
    expect((box.max[1] ?? 0) - (box.min[1] ?? 0)).toBeCloseTo(2, 4);
    const depth = (box.max[2] ?? 0) - (box.min[2] ?? 0);
    expect(depth).toBeGreaterThan(0.15);
    expect(depth).toBeCloseTo(SHEET_THICKNESS + FENCE_RIB, 2);
    expect(depth).toBeLessThan(0.5);
    expect(Math.abs(((box.max[2] ?? 0) + (box.min[2] ?? 0)) / 2)).toBeLessThan(0.03);
  });

  it("keeps a grooved box at its full depth and rounds a capsule inside its size", () => {
    const grooved = buildBody("box", [2, 1, 1], {
      kind: "grooves",
      form: "rectangle",
      depth: 0.08,
      width: 0.1,
      spacing: 0.4,
    });
    expect(grooved.mode).toBe("custom");
    if (grooved.mode !== "custom") {
      return;
    }
    const box = extent(grooved.positions);
    expect((box.max[2] ?? 0) - (box.min[2] ?? 0)).toBeCloseTo(1, 2);
    expect(hasVertex(grooved.positions, (x, _y, z) => z > -0.46 && z < -0.2 && Math.abs(x) < 0.5)).toBe(true);
    expect(hasVertex(grooved.positions, (x, _y, z) => z < 0.46 && z > 0.2 && Math.abs(x) < 0.5)).toBe(true);
    expect(hasVertex(grooved.positions, (x, _y, z) => x > -0.96 && x < -0.85 && Math.abs(z) < 0.4)).toBe(true);
    expect(hasVertex(grooved.positions, (x, _y, z) => x < 0.96 && x > 0.85 && Math.abs(z) < 0.4)).toBe(true);

    const round = buildBody("rounded-cylinder", [2, 4, 2], { kind: "flat" });
    expect(round.mode).toBe("custom");
    if (round.mode !== "custom") {
      return;
    }
    const capsule = extent(round.positions);
    expect(capsule.max[0] ?? 0).toBeCloseTo(1, 1);
    expect(capsule.min[1] ?? 0).toBeCloseTo(-2, 1);
    expect(capsule.max[1] ?? 0).toBeCloseTo(2, 1);
  });

  it("cuts a cross pattern along the height as well as the width", () => {
    const mesh = buildBody("box", [2, 1, 1], {
      kind: "cross",
      form: "rectangle",
      depth: 0.08,
      width: 0.1,
      spacing: 0.4,
    });
    expect(mesh.mode).toBe("custom");
    if (mesh.mode !== "custom") {
      return;
    }
    expect(
      hasVertex(mesh.positions, (x, y, z) => Math.abs(x + 0.6) < 0.04 && Math.abs(y + 0.3) < 0.04 && z > -0.46 && z < -0.2),
    ).toBe(true);
    expect(
      hasVertex(mesh.positions, (x, y, z) => Math.abs(x + 0.6) < 0.04 && Math.abs(y + 0.5) < 0.04 && Math.abs(z + 0.5) < 0.03),
    ).toBe(true);
  });
});

function hasVertex(
  positions: Float32Array,
  accept: (x: number, y: number, z: number) => boolean,
): boolean {
  for (let index = 0; index < positions.length; index += 3) {
    if (accept(positions[index] ?? 0, positions[index + 1] ?? 0, positions[index + 2] ?? 0)) {
      return true;
    }
  }
  return false;
}
