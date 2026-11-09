import { describe, expect, it } from "vitest";
import { buildBody, openVessel, type BodyPlan } from "./body";
import { FENCE_RIB, SHEET_THICKNESS } from "./profile";
import type { PlantGrowth } from "./types";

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

  it("sizes a tree and a shrub from the block and keeps each stage on the ground", () => {
    const full = plantMesh("tree", [4, 6, 3], "full");
    const fullLeaf = partExtent(full, "leaf");
    const fullAll = extent(full.positions);
    expect(fullLeaf.width).toBeCloseTo(0.92 * 4, 2);
    expect(fullLeaf.depth).toBeCloseTo(0.92 * 3, 2);
    expect(fullLeaf.height).toBeCloseTo(0.62 * 6, 2);
    const crown = indexedPositions(full.positions, full.indices, leafRun(full).start, leafRun(full).count);
    expect(hasBoxCorner(crown)).toBe(false);
    expect(widestHeight(crown)).toBeGreaterThan(0.35);
    expect(widestHeight(crown)).toBeLessThan(0.65);
    expect(axisFacing(full, "leaf", 1, 1)).toBeGreaterThan(0.2);
    expect(axisFacing(full, "leaf", 0, 1)).toBeGreaterThan(0.2);
    expect(fullAll.min[1]).toBeCloseTo(-3, 2);
    expect(fullAll.max[1]).toBeCloseTo(3, 2);
    expect(insideBox(full.positions, [4, 6, 3])).toBe(true);

    const small = plantMesh("tree", [4, 6, 3], "small");
    const smallLeaf = partExtent(small, "leaf");
    const smallAll = extent(small.positions);
    expect(smallLeaf.width).toBeCloseTo(0.38 * 4, 2);
    expect(smallLeaf.height).toBeCloseTo(0.28 * 6, 2);
    expect(smallLeaf.width).toBeLessThan(fullLeaf.width);
    expect(smallLeaf.height).toBeLessThan(fullLeaf.height);
    expect(smallAll.min[1]).toBeCloseTo(-3, 2);
    expect(smallAll.max[1]).toBeCloseTo(-3 + 0.62 * 6, 2);
    const mid = plantMesh("tree", [4, 6, 3], "mid");
    const midAll = extent(mid.positions);
    expect(midAll.min[1]).toBeCloseTo(-3, 2);
    expect(midAll.max[1]).toBeCloseTo(-3 + 0.82 * 6, 2);
    expect(insideBox(small.positions, [4, 6, 3])).toBe(true);
    expect(insideBox(mid.positions, [4, 6, 3])).toBe(true);
    const nearGround = (y: number): boolean => y < -2.9;
    const smallTrunk = woodBand(small, nearGround);
    const midTrunk = woodBand(mid, nearGround);
    const fullTrunk = woodBand(full, nearGround);
    expect(smallTrunk).toBeLessThan(midTrunk * 0.7);
    expect(midTrunk).toBeLessThan(fullTrunk * 0.85);
    expect(fullTrunk).toBeGreaterThan(0.2);
    expect(woodReach(small)).toBeLessThan(smallTrunk * 1.2);
    expect(woodReach(mid)).toBeGreaterThan(midTrunk * 1.4);
    expect(woodReach(full)).toBeGreaterThan(woodReach(mid) + 0.15);
    expect(leafRun(small).count).toBeLessThan(leafRun(mid).count);
    expect(leafRun(mid).count).toBeLessThan(leafRun(full).count);

    const wide = plantMesh("tree", [8, 6, 3], "full");
    expect(partExtent(wide, "leaf").width).toBeCloseTo(0.92 * 8, 2);
    const tall = plantMesh("tree", [4, 10, 3], "full");
    const tallAll = extent(tall.positions);
    expect((tallAll.max[1] ?? 0) - (tallAll.min[1] ?? 0)).toBeCloseTo(10, 2);

    const shrub = plantMesh("shrub", [4, 6, 3], "full");
    const shrubLeaf = partExtent(shrub, "leaf");
    const shrubAll = extent(shrub.positions);
    expect(shrubLeaf.width).toBeCloseTo(0.95 * 4, 2);
    expect(shrubLeaf.depth).toBeCloseTo(0.95 * 3, 2);
    expect(shrubLeaf.height).toBeCloseTo(0.88 * 6, 2);
    const mound = indexedPositions(shrub.positions, shrub.indices, leafRun(shrub).start, leafRun(shrub).count);
    expect(hasBoxCorner(mound)).toBe(false);
    expect(widestHeight(mound)).toBeLessThan(0.2);
    expect(axisFacing(shrub, "leaf", 1, 1)).toBeGreaterThan(0.2);
    expect(shrubAll.min[1]).toBeCloseTo(-3, 2);
    const young = plantMesh("shrub", [4, 6, 3], "small");
    const youngLeaf = partExtent(young, "leaf");
    expect(youngLeaf.width).toBeCloseTo(0.4 * 4, 2);
    expect(youngLeaf.height).toBeCloseTo(0.35 * 6, 2);
    expect(partExtent(plantMesh("shrub", [8, 6, 3], "small"), "leaf").width).toBeCloseTo(0.4 * 8, 2);
    const midShrub = plantMesh("shrub", [4, 6, 3], "mid");
    expect(leafRun(young).count).toBeLessThan(leafRun(midShrub).count);
    expect(leafRun(midShrub).count).toBeLessThan(leafRun(shrub).count);

    const implied = buildBody("tree", [4, 6, 3], { kind: "flat" });
    expect(implied.mode).toBe("custom");
    if (implied.mode === "custom") {
      expect(partExtent(implied, "leaf").width).toBeCloseTo(fullLeaf.width, 2);
    }
    const grooved = buildBody("tree", [4, 6, 3], {
      kind: "grooves",
      form: "rectangle",
      depth: 0.08,
      width: 0.1,
      spacing: 0.4,
    });
    expect(grooved.mode).toBe("custom");
    if (grooved.mode === "custom") {
      expect(partExtent(grooved, "leaf").width).toBeCloseTo(fullLeaf.width, 2);
    }
    expect(full.parts?.map((part) => part.role)).toEqual(["wood", "leaf"]);
    expect(unitNormals(full.normals)).toBe(true);
    expect(indicesInRange(full.indices, full.positions.length / 3)).toBe(true);
  });

  it("draws slim uprights and a vine that climbs with growth", () => {
    const broad = plantMesh("trellis", [12, 10, 8], "full");
    const thin = plantMesh("trellis", [12, 10, 1], "full");
    const wood = partExtent(broad, "wood");
    expect(wood.height).toBeCloseTo(10, 2);
    expect(wood.depth).toBeCloseTo(0.124, 2);
    expect(wood.depth).toBeLessThan(0.2);
    expect(partExtent(thin, "wood").depth).toBeCloseTo(wood.depth, 2);
    const poles = pieceSpans(broad, "wood");
    expect(poles).toHaveLength(8);
    expect(poles.every((piece) => piece.y > piece.x * 4)).toBe(true);
    expect(pieceSpans(plantMesh("trellis", [12, 10, 1], "full", 16), "wood")).toHaveLength(16);
    expect(pieceSpans(plantMesh("trellis", [12, 10, 1], "full", 2), "wood")).toHaveLength(2);
    expect(pieceSpans(plantMesh("trellis", [4, 4, 1], "small", 1), "wood")).toHaveLength(2);
    expect(pieceSpans(plantMesh("trellis", [4, 4, 1], "full", Number.NaN), "wood")).toHaveLength(8);
    const young = plantMesh("trellis", [12, 10, 8], "small");
    expect(partExtent(young, "wood").height).toBeCloseTo(10, 2);
    expect(woodBand(broad, (y) => y < -4.8)).toBeGreaterThan(woodBand(broad, (y) => y > 4.8) * 1.2);

    const broadAll = extent(broad.positions);
    const thinAll = extent(thin.positions);
    expect((broadAll.max[2] ?? 0) - (broadAll.min[2] ?? 0)).toBeCloseTo((thinAll.max[2] ?? 0) - (thinAll.min[2] ?? 0), 3);
    expect((broadAll.max[2] ?? 0) - (broadAll.min[2] ?? 0)).toBeGreaterThan(0.7);
    expect((broadAll.max[2] ?? 0) - (broadAll.min[2] ?? 0)).toBeLessThan(1);
    expect(insideBox(broad.positions, [12, 10, 8])).toBe(true);
    expect(insideBox(thin.positions, [12, 10, 1])).toBe(true);
    expect(insideBox(plantMesh("trellis", [1, 6, 1], "full", 16).positions, [1, 6, 1])).toBe(true);
    expect(axisFacing(broad, "leaf", 2, -1)).toBeGreaterThan(0.2);
    expect(axisFacing(broad, "wood", 2, -1)).toBeGreaterThan(0.2);
    expect(broad.parts?.map((part) => part.role)).toEqual(["wood", "leaf"]);
    expect(unitNormals(broad.normals)).toBe(true);

    const tallLeaves = pieceSpans(plantMesh("trellis", [4, 20, 1], "full"), "leaf");
    const shortLeaves = pieceSpans(plantMesh("trellis", [4, 2, 1], "full"), "leaf");
    const broadLeaf = Math.max(...pieceSpans(broad, "leaf").map((piece) => Math.max(piece.x, piece.y)));
    expect(broadLeaf).toBeGreaterThan(0.4);
    expect(broadLeaf).toBeLessThan(0.9);
    expect(Math.max(...tallLeaves.map((piece) => Math.max(piece.x, piece.y)))).toBeLessThan(0.75);
    expect(tallLeaves.length).toBeGreaterThan(shortLeaves.length);
    expect(tallLeaves.length).toBeLessThanOrEqual(8 * 36 * 3);
    const widest = (plan: PlantMesh, accept: (maxY: number) => boolean): number => {
      const picked = pieceSpans(plan, "leaf").filter((piece) => accept(piece.maxY));
      return Math.max(...picked.map((piece) => piece.x));
    };
    const wideRow = plantMesh("trellis", [16, 8, 1], "full");
    const narrowRow = plantMesh("trellis", [4, 8, 1], "full");
    const rowGround = -4;
    const lowBand = (maxY: number): boolean => maxY < rowGround + 1.2;
    const highBand = (maxY: number): boolean => maxY > rowGround + 6;
    expect(widest(wideRow, lowBand)).toBeCloseTo(widest(narrowRow, lowBand), 1);
    const wideHigh = widest(wideRow, highBand);
    expect(wideHigh).toBeGreaterThan(widest(narrowRow, highBand) + 0.08);
    expect(wideHigh).toBeGreaterThan(widest(wideRow, lowBand) + 0.08);
    expect(wideHigh).toBeLessThan(0.9);
    const wideSmall = Math.max(...pieceSpans(plantMesh("trellis", [16, 8, 1], "small"), "leaf").map((piece) => piece.x));
    expect(wideHigh).toBeGreaterThan(wideSmall + 0.08);
    const fullLeaf = Math.max(...pieceSpans(plantMesh("trellis", [8, 6, 1], "full"), "leaf").map((piece) => piece.x));
    const smallLeaf = Math.max(...pieceSpans(plantMesh("trellis", [8, 6, 1], "small"), "leaf").map((piece) => piece.x));
    expect(fullLeaf).toBeGreaterThan(smallLeaf + 0.04);

    const sy = 6;
    const smallTop = partExtent(plantMesh("trellis", [4, sy, 1], "small"), "leaf").maxY;
    const midTop = partExtent(plantMesh("trellis", [4, sy, 1], "mid"), "leaf").maxY;
    const fullTop = partExtent(plantMesh("trellis", [4, sy, 1], "full"), "leaf").maxY;
    expect(smallTop).toBeCloseTo(-sy / 2 + 0.3 * sy, 2);
    expect(midTop).toBeCloseTo(-sy / 2 + 0.6 * sy, 2);
    expect(fullTop).toBeCloseTo(-sy / 2 + 0.95 * sy, 2);
    expect(smallTop).toBeLessThan(midTop);
    expect(midTop).toBeLessThan(fullTop);
    expect(partExtent(young, "leaf").maxY).toBeLessThan(partExtent(young, "wood").maxY);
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

type PlantMesh = Extract<BodyPlan, { mode: "custom" }>;

/**
 * One plant body, already checked to be a custom mesh with both runs.
 *
 * @param shape - Trellis, tree, or shrub.
 * @param size - Edge lengths.
 * @param growth - Growth stage.
 * @param uprights - Poles on a trellis. Omitted means the mesh default.
 * @returns The custom mesh.
 */
function plantMesh(
  shape: "trellis" | "tree" | "shrub",
  size: [number, number, number],
  growth: PlantGrowth,
  uprights?: number,
): PlantMesh {
  const plan =
    uprights === undefined
      ? buildBody(shape, size, { kind: "flat" }, { across: 4, rows: 3 }, growth)
      : buildBody(shape, size, { kind: "flat" }, { across: 4, rows: 3 }, growth, uprights);
  if (plan.mode !== "custom" || plan.parts === undefined) {
    throw new Error("plant mesh");
  }
  return plan;
}

/**
 * Bounds of one wood or leaf run.
 *
 * @param plan - Custom mesh.
 * @param role - Wood or leaf.
 * @returns Width, height, depth, and the highest vertex.
 */
function partExtent(
  plan: PlantMesh,
  role: "wood" | "leaf",
): { width: number; height: number; depth: number; maxY: number } {
  const part = plan.parts?.find((item) => item.role === role);
  if (part === undefined) {
    throw new Error(role);
  }
  const box = extent(indexedPositions(plan.positions, plan.indices, part.start, part.count));
  return {
    width: (box.max[0] ?? 0) - (box.min[0] ?? 0),
    height: (box.max[1] ?? 0) - (box.min[1] ?? 0),
    depth: (box.max[2] ?? 0) - (box.min[2] ?? 0),
    maxY: box.max[1] ?? 0,
  };
}

/**
 * Positions named by one index run, packed so `extent` can read them.
 *
 * @param positions - Mesh positions.
 * @param indices - Mesh indices.
 * @param start - First index of the run.
 * @param count - How many indices.
 * @returns Packed xyz triples.
 */
function indexedPositions(positions: Float32Array, indices: Uint32Array, start: number, count: number): Float32Array {
  const packed: number[] = [];
  const seen = new Set<number>();
  for (let index = start; index < start + count; index += 1) {
    const vertex = indices[index] ?? 0;
    if (seen.has(vertex)) {
      continue;
    }
    seen.add(vertex);
    packed.push(positions[vertex * 3] ?? 0, positions[vertex * 3 + 1] ?? 0, positions[vertex * 3 + 2] ?? 0);
  }
  return Float32Array.from(packed);
}

/**
 * Width, height, and top of each connected piece in one run.
 *
 * @param plan - Custom mesh.
 * @param role - Wood or leaf.
 * @returns One span per piece, including its highest vertex.
 */
function pieceSpans(
  plan: PlantMesh,
  role: "wood" | "leaf",
): { x: number; y: number; maxY: number; corner: boolean }[] {
  const part = plan.parts?.find((item) => item.role === role);
  if (part === undefined) {
    throw new Error(role);
  }
  const parent = new Map<number, number>();
  const find = (vertex: number): number => {
    const known = parent.get(vertex);
    if (known === undefined || known === vertex) {
      parent.set(vertex, vertex);
      return vertex;
    }
    const root = find(known);
    parent.set(vertex, root);
    return root;
  };
  const union = (left: number, right: number): void => {
    const a = find(left);
    const b = find(right);
    if (a !== b) {
      parent.set(a, b);
    }
  };
  for (let index = part.start; index + 2 < part.start + part.count; index += 3) {
    const a = plan.indices[index] ?? 0;
    const b = plan.indices[index + 1] ?? 0;
    const c = plan.indices[index + 2] ?? 0;
    union(a, b);
    union(b, c);
  }
  const groups = new Map<number, { x: number; y: number }[]>();
  for (let index = part.start; index < part.start + part.count; index += 1) {
    const vertex = plan.indices[index] ?? 0;
    const root = find(vertex);
    const x = plan.positions[vertex * 3] ?? 0;
    const y = plan.positions[vertex * 3 + 1] ?? 0;
    const points = groups.get(root) ?? [];
    points.push({ x, y });
    groups.set(root, points);
  }
  return [...groups.values()].map((points) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const corner = points.some(
      (point) => spanX > 1e-6 && spanY > 1e-6 && point.x > maxX - 0.2 * spanX && point.y > maxY - 0.2 * spanY,
    );
    return { x: spanX, y: spanY, maxY, corner };
  });
}

/**
 * The leaf run of a plant mesh.
 *
 * @param plan - Custom mesh.
 * @returns The foliage range.
 */
/**
 * How strongly the outermost vertex on one axis faces that way.
 *
 * Positive means the face points out of the mesh. An inside-out shell
 * is negative.
 *
 * @param plan - Custom mesh.
 * @param role - Wood or leaf.
 * @param axis - 0, 1, or 2.
 * @param sign - 1 for the positive side, -1 for the negative side.
 * @returns The matching component of that vertex normal.
 */
function axisFacing(plan: PlantMesh, role: "wood" | "leaf", axis: 0 | 1 | 2, sign: 1 | -1): number {
  const part = plan.parts?.find((item) => item.role === role);
  if (part === undefined) {
    throw new Error(role);
  }
  let best = -Infinity;
  let facing = 0;
  for (let index = part.start; index < part.start + part.count; index += 1) {
    const vertex = plan.indices[index] ?? 0;
    const value = (plan.positions[vertex * 3 + axis] ?? 0) * sign;
    if (value <= best) {
      continue;
    }
    best = value;
    facing = (plan.normals[vertex * 3 + axis] ?? 0) * sign;
  }
  return facing;
}

function leafRun(plan: PlantMesh): { start: number; count: number } {
  const part = plan.parts?.find((item) => item.role === "leaf");
  if (part === undefined) {
    throw new Error("leaf");
  }
  return part;
}

/**
 * Whether any vertex sits in the outer corner of the bounds.
 *
 * A box has that corner. A rounded crown does not.
 *
 * @param positions - Packed xyz triples.
 * @returns True when a vertex is in the outer fifth of every axis.
 */
function hasBoxCorner(positions: Float32Array): boolean {
  const box = extent(positions);
  const minX = box.min[0] ?? 0;
  const maxX = box.max[0] ?? 0;
  const minY = box.min[1] ?? 0;
  const maxY = box.max[1] ?? 0;
  const minZ = box.min[2] ?? 0;
  const maxZ = box.max[2] ?? 0;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  return hasVertex(
    positions,
    (x, y, z) => x > maxX - 0.2 * spanX && y > maxY - 0.2 * spanY && z > maxZ - 0.2 * spanZ,
  );
}

/**
 * How high the widest vertices sit, as a fraction of the height.
 *
 * 0 is the bottom of the mesh. A box reaches 1 because its side face
 * runs the full height. A rounded crown sits near the middle, and a
 * mound sits on the ground.
 *
 * @param positions - Packed xyz triples.
 * @returns The fraction. An empty mesh is 0.
 */
function widestHeight(positions: Float32Array): number {
  const box = extent(positions);
  const minX = box.min[0] ?? 0;
  const maxX = box.max[0] ?? 0;
  const minY = box.min[1] ?? 0;
  const maxY = box.max[1] ?? 0;
  const height = maxY - minY;
  if (height < 1e-6) {
    return 0;
  }
  const edge = maxX - 0.02 * (maxX - minX);
  let highest = minY;
  for (let index = 0; index < positions.length; index += 3) {
    if ((positions[index] ?? 0) < edge) {
      continue;
    }
    highest = Math.max(highest, positions[index + 1] ?? 0);
  }
  return (highest - minY) / height;
}

/**
 * How far wood sticks out from the trunk axis.
 *
 * @param plan - Custom mesh.
 * @returns The largest horizontal distance. An empty mesh is zero.
 */
function woodReach(plan: PlantMesh): number {
  const part = plan.parts?.find((item) => item.role === "wood");
  if (part === undefined) {
    throw new Error("wood");
  }
  let best = 0;
  const seen = new Set<number>();
  for (let index = part.start; index < part.start + part.count; index += 1) {
    const vertex = plan.indices[index] ?? 0;
    if (seen.has(vertex)) {
      continue;
    }
    seen.add(vertex);
    const x = plan.positions[vertex * 3] ?? 0;
    const z = plan.positions[vertex * 3 + 2] ?? 0;
    best = Math.max(best, Math.hypot(x, z));
  }
  return best;
}

/**
 * How far a wood vertex sticks out in Z inside one height band.
 *
 * The poles are centred on z, so this is the radius at that height.
 *
 * @param plan - Custom mesh.
 * @param accept - Keeps one height.
 * @returns The largest absolute Z. An empty band is zero.
 */
function woodBand(plan: PlantMesh, accept: (y: number) => boolean): number {
  const part = plan.parts?.find((item) => item.role === "wood");
  if (part === undefined) {
    throw new Error("wood");
  }
  let best = 0;
  const seen = new Set<number>();
  for (let index = part.start; index < part.start + part.count; index += 1) {
    const vertex = plan.indices[index] ?? 0;
    if (seen.has(vertex)) {
      continue;
    }
    seen.add(vertex);
    const y = plan.positions[vertex * 3 + 1] ?? 0;
    if (!accept(y)) {
      continue;
    }
    best = Math.max(best, Math.abs(plan.positions[vertex * 3 + 2] ?? 0));
  }
  return best;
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
