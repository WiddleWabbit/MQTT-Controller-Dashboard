import { describe, expect, it } from "vitest";
import { buildBody, openVessel } from "./body";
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

  it("draws a pump inside its box, with a skid, a front outlet, and a suction end", () => {
    for (const size of [
      [2, 1, 1.5],
      [1, 1, 1],
    ] as [number, number, number][]) {
      const mesh = buildBody("pump", size, { kind: "flat" });
      expect(mesh.mode).toBe("custom");
      if (mesh.mode !== "custom") {
        return;
      }
      const [sx, sy, sz] = size;
      expect(insideBox(mesh.positions, size)).toBe(true);
      const box = extent(mesh.positions);
      expect(box.min[1] ?? 0).toBeCloseTo(-sy / 2, 3);
      expect(box.max[0] ?? 0).toBeGreaterThan(sx / 2 - 0.06 * sx);
      const high = band(mesh.positions, (y) => y > sy / 2 - 0.12 * sy);
      expect(high.xSpan).toBeLessThan(0.45 * sx);
      expect(high.minZ).toBeLessThan(-0.15 * sz);
      expect(high.maxZ).toBeLessThan(0.2 * sz);
      expect(unitNormals(mesh.normals)).toBe(true);
      expect(indicesInRange(mesh.indices, mesh.positions.length / 3)).toBe(true);
    }
    const fenced = buildBody("pump", [2, 1, 1.5], { kind: "fence", flute: "trapezoid" });
    expect(fenced.mode).toBe("custom");
    if (fenced.mode !== "custom") {
      return;
    }
    const depth = extent(fenced.positions);
    expect((depth.max[2] ?? 0) - (depth.min[2] ?? 0)).toBeGreaterThan(0.5);
  });

  it("draws a garden bed as a low tray on the ground", () => {
    for (const size of [
      [4, 2, 2],
      [1, 1, 1],
      [6, 8, 4],
    ] as [number, number, number][]) {
      const mesh = buildBody("garden-bed", size, { kind: "flat" });
      expect(mesh.mode).toBe("custom");
      if (mesh.mode !== "custom") {
        return;
      }
      const [sx, sy, sz] = size;
      const wall = 0.125 * Math.min(sx, sz);
      const ground = -sy / 2;
      const rimH = 0.5 * sy;
      const rimY = ground + rimH;
      const soilY = rimY - 0.5 * rimH;
      expect(rimY).toBeLessThan(sy / 2);
      expect(soilY).toBeGreaterThan(ground);
      expect(soilY).toBeLessThan(rimY);
      expect(insideBox(mesh.positions, size)).toBe(true);
      const box = extent(mesh.positions);
      expect(box.max[0] ?? 0).toBeCloseTo(sx / 2, 3);
      expect(box.min[0] ?? 0).toBeCloseTo(-sx / 2, 3);
      expect(box.max[2] ?? 0).toBeCloseTo(sz / 2, 3);
      expect(box.min[2] ?? 0).toBeCloseTo(-sz / 2, 3);
      expect(box.max[1] ?? 0).toBeCloseTo(rimY, 3);
      expect(box.min[1] ?? 0).toBeCloseTo(ground, 3);
      const rim = band(mesh.positions, (y) => Math.abs(y - rimY) < 0.02);
      expect(rim.xSpan).toBeCloseTo(sx, 3);
      const soil = band(mesh.positions, (y) => Math.abs(y - soilY) < 0.02);
      expect(soil.xSpan).toBeCloseTo(sx - 2 * wall, 3);
      expect(soil.xSpan).toBeLessThan(sx - 0.1);
      expect(soil.minZ).toBeCloseTo(-(sz / 2 - wall), 3);
      expect(unitNormals(mesh.normals)).toBe(true);
      expect(indicesInRange(mesh.indices, mesh.positions.length / 3)).toBe(true);
    }
    const fenced = buildBody("garden-bed", [4, 2, 2], { kind: "fence", flute: "square" });
    expect(fenced.mode).toBe("custom");
    if (fenced.mode !== "custom") {
      return;
    }
    const trough = extent(fenced.positions);
    expect((trough.max[2] ?? 0) - (trough.min[2] ?? 0)).toBeCloseTo(2, 3);
  });

  it("draws a pot wider at the lip than the foot, with soil under the rim", () => {
    for (const size of [
      [2, 2, 2],
      [4, 1, 2],
    ] as [number, number, number][]) {
      const mesh = buildBody("pot", size, { kind: "flat" });
      expect(mesh.mode).toBe("custom");
      if (mesh.mode !== "custom") {
        return;
      }
      const [sx, sy, sz] = size;
      const span = Math.min(sx, sz);
      const footR = 0.18 * span;
      const shoulderR = 0.3 * span;
      const rimR = 0.36 * span;
      const y0 = -sy / 2;
      const y1 = sy / 2;
      const lipBottom = y1 - 0.16 * sy;
      const soilY = lipBottom - 0.22 * sy;
      const along = (soilY - y0) / (lipBottom - y0);
      const wallR = footR + (shoulderR - footR) * along;
      expect(insideBox(mesh.positions, size)).toBe(true);
      const box = extent(mesh.positions);
      expect(box.max[1] ?? 0).toBeCloseTo(y1, 3);
      expect(box.min[1] ?? 0).toBeCloseTo(y0, 3);
      expect(Math.abs((box.max[0] ?? 0) + (box.min[0] ?? 0))).toBeLessThan(0.02);
      expect(Math.abs((box.max[2] ?? 0) + (box.min[2] ?? 0))).toBeLessThan(0.02);
      const lip = band(mesh.positions, (y) => y > y1 - 0.02 * sy);
      const foot = band(mesh.positions, (y) => y < y0 + 0.02 * sy);
      expect(lip.xSpan).toBeCloseTo(2 * rimR, 3);
      expect(lip.xSpan).toBeLessThan(span * 0.8);
      expect(lip.maxZ - lip.minZ).toBeCloseTo(lip.xSpan, 3);
      expect(foot.xSpan).toBeCloseTo(2 * footR, 3);
      expect(lip.xSpan).toBeGreaterThan(foot.xSpan);
      expect(hasVertex(mesh.positions, (x, y, z) => Math.abs(y - soilY) < 1e-3 && Math.hypot(x, z) < 0.02)).toBe(true);
      expect(
        hasVertex(mesh.positions, (x, y, z) => Math.abs(y - soilY) < 1e-3 && Math.abs(Math.hypot(x, z) - wallR) < 0.02),
      ).toBe(true);
      expect(soilY).toBeLessThan(y1 - 0.1 * sy);
      expect(unitNormals(mesh.normals)).toBe(true);
      expect(indicesInRange(mesh.indices, mesh.positions.length / 3)).toBe(true);
    }
    const fenced = buildBody("pot", [2, 2, 2], { kind: "fence", flute: "trapezoid" });
    expect(fenced.mode).toBe("custom");
    if (fenced.mode !== "custom") {
      return;
    }
    const round = extent(fenced.positions);
    expect((round.max[0] ?? 0) - (round.min[0] ?? 0)).toBeGreaterThan(1);
  });

  it("draws a thin-pot set as shallow trays on the front face", () => {
    const size: [number, number, number] = [4, 6, 4];
    const potW = 4 * 0.75;
    const potH = potW * (16 / 23);
    const potD = potW * (9 / 23);
    const gap = (6 - potH) / 2;
    const footY = -3 + gap;
    const lipY = footY + potH;
    const one = buildBody("thin-pots", size, { kind: "flat" }, { across: 1, rows: 1 });
    expect(one.mode).toBe("custom");
    if (one.mode !== "custom") {
      return;
    }
    expect(insideBox(one.positions, size)).toBe(true);
    const box = extent(one.positions);
    expect(box.min[2] ?? 0).toBeCloseTo(-2, 3);
    expect(box.max[2] ?? 0).toBeCloseTo(-2 + potD, 3);
    expect(box.max[2] ?? 0).toBeLessThan(0);
    expect((box.max[1] ?? 0) - (box.min[1] ?? 0)).toBeCloseTo(potH, 3);
    expect((box.max[1] ?? 0) + (box.min[1] ?? 0)).toBeCloseTo(0, 3);
    const lip = band(one.positions, (y) => Math.abs(y - lipY) < 0.02);
    const foot = band(one.positions, (y) => Math.abs(y - footY) < 0.02);
    expect(lip.xSpan).toBeCloseTo(potW, 3);
    expect(foot.xSpan).toBeCloseTo(potW * 0.82, 3);
    expect(lip.xSpan).toBeGreaterThan(foot.xSpan);
    const inwardLip = footY + potH * 0.85;
    expect(hasVertex(one.positions, (_x, y, z) => Math.abs(z + 2) < 0.02 && Math.abs(y - lipY) < 0.02)).toBe(true);
    expect(hasVertex(one.positions, (_x, y, z) => Math.abs(z - (-2 + potD)) < 0.02 && Math.abs(y - inwardLip) < 0.02)).toBe(true);
    expect(hasVertex(one.positions, (_x, y, z) => Math.abs(z - (-2 + potD)) < 0.02 && y > inwardLip + 0.02)).toBe(false);
    const soilY = footY + 0.55 * potH;
    expect(soilY).toBeGreaterThan(footY);
    expect(soilY).toBeLessThan(lipY);
    expect(hasVertex(one.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(y - soilY) < 0.02 && Math.abs(z - (-2 + potD / 2)) < 0.02)).toBe(true);
    const soil = band(one.positions, (y) => Math.abs(y - soilY) < 0.02);
    expect(soil.xSpan).toBeLessThan(lip.xSpan);
    expect(frontFacesOut(one.positions, one.normals)).toBe(true);
    expect(unitNormals(one.normals)).toBe(true);
    expect(indicesInRange(one.indices, one.positions.length / 3)).toBe(true);

    const taller = buildBody("thin-pots", [4, 10, 4], { kind: "flat" }, { across: 1, rows: 1 });
    expect(taller.mode).toBe("custom");
    if (taller.mode !== "custom") {
      return;
    }
    const tallerBox = extent(taller.positions);
    expect((tallerBox.max[0] ?? 0) - (tallerBox.min[0] ?? 0)).toBeCloseTo((box.max[0] ?? 0) - (box.min[0] ?? 0), 3);
    expect((tallerBox.max[1] ?? 0) - (tallerBox.min[1] ?? 0)).toBeCloseTo(potH, 3);
    expect((tallerBox.max[2] ?? 0) - (tallerBox.min[2] ?? 0)).toBeCloseTo(potD, 3);

    const twoRows = buildBody("thin-pots", [4, 12, 4], { kind: "flat" }, { across: 1, rows: 2 });
    const threeRows = buildBody("thin-pots", [4, 12, 4], { kind: "flat" }, { across: 1, rows: 3 });
    expect(twoRows.mode).toBe("custom");
    expect(threeRows.mode).toBe("custom");
    if (twoRows.mode !== "custom" || threeRows.mode !== "custom") {
      return;
    }
    const twoBox = extent(twoRows.positions);
    const threeBox = extent(threeRows.positions);
    expect(twoBox.min[1] ?? 0).toBeCloseTo(-6, 3);
    expect(twoBox.max[1] ?? 0).toBeCloseTo(6, 3);
    expect(threeBox.min[1] ?? 0).toBeCloseTo(-6, 3);
    expect(threeBox.max[1] ?? 0).toBeCloseTo(6, 3);
    expect((twoBox.max[0] ?? 0) - (twoBox.min[0] ?? 0)).toBeCloseTo(potW, 3);
    expect((threeBox.max[0] ?? 0) - (threeBox.min[0] ?? 0)).toBeCloseTo(potW, 3);
    expect(hasVertex(threeRows.positions, (_x, y) => Math.abs(y + potH / 2) < 0.02)).toBe(true);
    expect(hasVertex(threeRows.positions, (_x, y) => Math.abs(y - potH / 2) < 0.02)).toBe(true);
    const between = (-6 + potH - potH / 2) / 2;
    expect(hasVertex(threeRows.positions, (_x, y) => Math.abs(y - between) < 0.05)).toBe(false);
    expect(hasVertex(twoRows.positions, (_x, y) => Math.abs(y) < 0.05)).toBe(false);

    const grid = buildBody("thin-pots", [4, 8, 4], { kind: "flat" }, { across: 2, rows: 2 });
    expect(grid.mode).toBe("custom");
    if (grid.mode !== "custom") {
      return;
    }
    expect(grid.indices.length).toBe(one.indices.length * 4);
    expect(insideBox(grid.positions, [4, 8, 4])).toBe(true);
    const gridBox = extent(grid.positions);
    const gridPotW = 2 * 0.75;
    expect(gridBox.max[2] ?? 0).toBeCloseTo(-2 + gridPotW * (9 / 23), 3);
    expect(hasVertex(grid.positions, (x, y) => x < -0.2 && y < -0.2)).toBe(true);
    expect(hasVertex(grid.positions, (x, y) => x > 0.2 && y < -0.2)).toBe(true);
    expect(hasVertex(grid.positions, (x, y) => x < -0.2 && y > 0.2)).toBe(true);
    expect(hasVertex(grid.positions, (x, y) => x > 0.2 && y > 0.2)).toBe(true);

    const thin = buildBody("thin-pots", [2, 6, 0.2], { kind: "flat" }, { across: 1, rows: 1 });
    expect(thin.mode).toBe("custom");
    if (thin.mode !== "custom") {
      return;
    }
    const thinBox = extent(thin.positions);
    expect(thinBox.min[2] ?? 0).toBeCloseTo(-0.1, 3);
    expect(thinBox.max[2] ?? 0).toBeCloseTo(0.1, 3);

    const assumed = buildBody("thin-pots", [4, 6, 4], { kind: "flat" });
    const explicit = buildBody("thin-pots", [4, 6, 4], { kind: "flat" }, { across: 4, rows: 3 });
    expect(assumed.mode).toBe("custom");
    expect(explicit.mode).toBe("custom");
    if (assumed.mode !== "custom" || explicit.mode !== "custom") {
      return;
    }
    expect(assumed.indices.length).toBe(explicit.indices.length);
    expect(assumed.indices.length).toBe(one.indices.length * 12);

    const fenced = buildBody("thin-pots", [4, 6, 4], { kind: "fence", flute: "square" }, { across: 1, rows: 1 });
    expect(fenced.mode).toBe("custom");
    if (fenced.mode !== "custom") {
      return;
    }
    expect(Array.from(fenced.positions)).toEqual(Array.from(one.positions));
    const opened = openVessel("thin-pots", [4, 6, 4], { kind: "flat" }, { across: 1, rows: 1 });
    expect(opened.mode).toBe("custom");
    if (opened.mode !== "custom") {
      return;
    }
    expect(Array.from(opened.positions)).toEqual(Array.from(one.positions));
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

  it("notches the top and bottom edges and leaves those faces uncut", () => {
    const profile = {
      kind: "cross" as const,
      form: "rectangle" as const,
      depth: 0.08,
      width: 0.1,
      spacing: 0.4,
    };
    const mesh = buildBody("box", [2, 1, 1], profile);
    expect(mesh.mode).toBe("custom");
    if (mesh.mode !== "custom") {
      return;
    }
    expect(hasVertex(mesh.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && Math.abs(y - 0.5) < 0.01)).toBe(
      true,
    );
    expect(hasVertex(mesh.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && y > 0.2 && y < 0.47)).toBe(
      false,
    );
    expect(hasVertex(mesh.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && Math.abs(y + 0.5) < 0.01)).toBe(
      true,
    );
    expect(hasVertex(mesh.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && y < -0.2 && y > -0.47)).toBe(
      false,
    );
    expect(
      hasVertex(mesh.positions, (x, y, z) => Math.abs(x + 0.8) < 0.02 && Math.abs(y - 0.5) < 0.02 && Math.abs(z + 0.42) < 0.015),
    ).toBe(true);
    expect(
      hasVertex(mesh.positions, (x, y, z) => Math.abs(x + 0.8) < 0.02 && Math.abs(y + 0.5) < 0.02 && Math.abs(z + 0.42) < 0.015),
    ).toBe(true);

    const grooved = buildBody("box", [2, 1, 1], { ...profile, kind: "grooves" });
    expect(grooved.mode).toBe("custom");
    if (grooved.mode !== "custom") {
      return;
    }
    expect(
      hasVertex(grooved.positions, (x, y, z) => Math.abs(x + 0.8) < 0.02 && Math.abs(y - 0.5) < 0.02 && Math.abs(z + 0.42) < 0.015),
    ).toBe(true);
    expect(hasVertex(grooved.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && y > 0.2 && y < 0.47)).toBe(
      false,
    );
  });

  it("keeps a rounded cap smooth while the side and its edge stay cut", () => {
    const grooves = {
      kind: "grooves" as const,
      form: "rectangle" as const,
      depth: 0.08,
      width: 0.1,
      spacing: 0.4,
    };
    const grooved = buildBody("rounded-cylinder", [2, 4, 2], grooves);
    expect(grooved.mode).toBe("custom");
    if (grooved.mode !== "custom") {
      return;
    }
    const capY = 1 + Math.sin((Math.PI / 2) * 0.4);
    const capScale = Math.cos((Math.PI / 2) * 0.4);
    const upperCap = radiiNear(grooved.positions, capY, 0.02);
    const lowerCap = radiiNear(grooved.positions, -capY, 0.02);
    expect(upperCap.length).toBeGreaterThan(0);
    expect(lowerCap.length).toBeGreaterThan(0);
    expect(Math.min(...upperCap)).toBeGreaterThan(capScale * 0.97);
    expect(Math.min(...lowerCap)).toBeGreaterThan(capScale * 0.97);
    const edge = radiiNear(grooved.positions, 1, 0.02);
    expect(edge.length).toBeGreaterThan(0);
    expect(Math.min(...edge)).toBeLessThan(0.95);
    expect(Math.max(...edge)).toBeGreaterThan(0.98);

    const crossed = buildBody("rounded-cylinder", [2, 4, 2], { ...grooves, kind: "cross" });
    expect(crossed.mode).toBe("custom");
    if (crossed.mode !== "custom") {
      return;
    }
    const crossCap = radiiNear(crossed.positions, 1.375, 0.02);
    const crossBottom = radiiNear(crossed.positions, -1.8125, 0.02);
    const crossEdge = radiiNear(crossed.positions, 1, 0.02);
    expect(crossCap.length).toBeGreaterThan(0);
    expect(crossBottom.length).toBeGreaterThan(0);
    expect(crossEdge.length).toBeGreaterThan(0);
    expect(Math.min(...crossCap)).toBeGreaterThan(0.9);
    expect(Math.min(...crossBottom)).toBeGreaterThan(0.55);
    expect(Math.max(...crossEdge)).toBeLessThan(0.95);

    const tube = buildBody("cylinder", [2, 4, 2], grooves);
    expect(tube.mode).toBe("custom");
    if (tube.mode !== "custom") {
      return;
    }
    const rim = radiiNear(tube.positions, 2, 0.02);
    expect(rim.length).toBeGreaterThan(0);
    expect(Math.min(...rim)).toBeLessThan(0.95);
    expect(hasVertex(tube.positions, (x, y, z) => Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && Math.abs(y - 2) < 0.02)).toBe(
      true,
    );
  });
});

/**
 * Whether every vertex lies inside the size box.
 *
 * @param positions - Packed xyz triples.
 * @param size - Edge lengths.
 * @returns True when nothing sticks out.
 */
function insideBox(positions: Float32Array, size: [number, number, number]): boolean {
  const [sx, sy, sz] = size;
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index] ?? 0;
    const y = positions[index + 1] ?? 0;
    const z = positions[index + 2] ?? 0;
    if (Math.abs(x) > sx / 2 + 1e-4 || Math.abs(y) > sy / 2 + 1e-4 || Math.abs(z) > sz / 2 + 1e-4) {
      return false;
    }
  }
  return positions.length > 0;
}

/**
 * Span of the vertices whose height passes a test.
 *
 * @param positions - Packed xyz triples.
 * @param accept - Keeps one height.
 * @returns The width and the depth of that band. An empty band is zero.
 */
function band(
  positions: Float32Array,
  accept: (y: number) => boolean,
): { xSpan: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let index = 0; index < positions.length; index += 3) {
    const y = positions[index + 1] ?? 0;
    if (!accept(y)) {
      continue;
    }
    const x = positions[index] ?? 0;
    const z = positions[index + 2] ?? 0;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) {
    return { xSpan: 0, minZ: 0, maxZ: 0 };
  }
  return { xSpan: maxX - minX, minZ, maxZ };
}

/**
 * Whether every normal is a unit vector.
 *
 * @param normals - Packed xyz triples.
 * @returns True when each one has length 1.
 */
function unitNormals(normals: Float32Array): boolean {
  if (normals.length === 0) {
    return false;
  }
  for (let index = 0; index < normals.length; index += 3) {
    const length = Math.hypot(normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0);
    if (Math.abs(length - 1) > 1e-4) {
      return false;
    }
  }
  return true;
}

/**
 * Whether every index names a vertex.
 *
 * @param indices - Triangle corners.
 * @param count - Vertex count.
 * @returns True when the buffer is in range and non-empty.
 */
function indicesInRange(indices: Uint32Array, count: number): boolean {
  if (indices.length === 0) {
    return false;
  }
  for (const index of indices) {
    if (index >= count) {
      return false;
    }
  }
  return true;
}

/**
 * Horizontal radii of the vertices near one height.
 *
 * The centre point is left out, so a cap pole does not read as a cut.
 *
 * @param positions - Packed xyz triples.
 * @param y - Height to sample.
 * @param tolerance - How far from `y` a vertex may sit.
 * @returns One radius for each matching vertex.
 */
function radiiNear(positions: Float32Array, y: number, tolerance: number): number[] {
  const radii: number[] = [];
  for (let index = 0; index < positions.length; index += 3) {
    if (Math.abs((positions[index + 1] ?? 0) - y) > tolerance) {
      continue;
    }
    const radius = Math.hypot(positions[index] ?? 0, positions[index + 2] ?? 0);
    if (radius > 1e-3) {
      radii.push(radius);
    }
  }
  return radii;
}

/**
 * Whether the front wall points out along local -Z.
 *
 * Vertices on the minimum Z include the front wall and the lip or side
 * that shares that edge. The front wall points toward -Z. A lip that
 * drops toward the inside of the block points mostly up, so a smaller
 * +Z component is the slope. A normal that points into the block fails.
 *
 * @param positions - Packed xyz triples.
 * @param normals - Packed xyz triples, one per vertex.
 * @returns True when the front wall faces out.
 */
function frontFacesOut(positions: Float32Array, normals: Float32Array): boolean {
  let minZ = Infinity;
  for (let index = 2; index < positions.length; index += 3) {
    minZ = Math.min(minZ, positions[index] ?? 0);
  }
  let outward = false;
  for (let index = 0; index < positions.length; index += 3) {
    if (Math.abs((positions[index + 2] ?? 0) - minZ) > 1e-3) {
      continue;
    }
    const facing = normals[index + 2] ?? 0;
    const up = normals[index + 1] ?? 0;
    if (facing > 0.1 && facing >= up) {
      return false;
    }
    if (facing < -0.9) {
      outward = true;
    }
  }
  return outward;
}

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
