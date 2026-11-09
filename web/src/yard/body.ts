import type { BlockShape, PlantGrowth, SurfaceProfile } from "./types";
import { FENCE_PITCH, FENCE_RIB, SHEET_THICKNESS, profileOffset } from "./profile";

/**
 * Whether this solid is a trellis, a tree, or a shrub.
 *
 * @param shape - Solid named on the block.
 * @returns True for one of those three plant bodies.
 */
export function isPlantShape(shape: BlockShape): boolean {
  return shape === "trellis" || shape === "tree" || shape === "shrub";
}

/**
 * Whether this solid is a finished body.
 *
 * A finished body is drawn as its own mesh and keeps a flat face.
 * The pump, the garden bed, the pot, a thin-pot set, and the three
 * plant bodies are finished bodies.
 *
 * @param shape - Solid named on the block.
 * @returns True for a pump, a garden bed, a pot, a thin-pot set, or a plant body.
 */
export function isFinishedShape(shape: BlockShape): boolean {
  return shape === "pump" || shape === "garden-bed" || shape === "pot" || shape === "thin-pots" || isPlantShape(shape);
}

/** How many trays a thin-pot set draws. Omitted counts mean 4 by 3. */
export interface PotGrid {
  /** Pots along the block width. */
  across: number;
  /** Pot rows up the block height. */
  rows: number;
}

const DEFAULT_POT_GRID: PotGrid = { across: 4, rows: 3 };

/** A groove or a cross. Both cut with the same measurements. */
type CutProfile = Extract<SurfaceProfile, { kind: "grooves" | "cross" }>;

/** One material run in a custom body. `start` is an index-buffer offset. */
export interface BodyPartRange {
  /** Wood is the trunk and the trellis. Leaf is the foliage. */
  role: "wood" | "leaf";
  /** First index in the index buffer. */
  start: number;
  /** How many indices belong to this run. */
  count: number;
}

/** How a block asks the scene to draw its body. */
export type BodyPlan =
  | { mode: "box" }
  | { mode: "cylinder" }
  | { mode: "cylinder-open" }
  | {
      mode: "custom";
      positions: Float32Array;
      normals: Float32Array;
      indices: Uint32Array;
      /** Present when the body uses a wood run and a leaf run. */
      parts?: BodyPartRange[];
    };

type Vec3 = [number, number, number];

/**
 * Build the body of one block in local space, centred on the origin.
 *
 * A flat rectangle and a flat cylinder name a shared mesh. The scene
 * scales that mesh by the block size. A pump, a garden bed, a pot, a
 * thin-pot set, a trellis, a tree, and a shrub are finished bodies
 * already sized to the block, and each ignores the surface. A thin-pot
 * set is a grid of shallow trays on the front face, sized from the
 * width. A trellis is a row of slim uprights across the width, full height,
 * and its vine climbs from the ground. A tree and a shrub scale with the width, the depth, and
 * the height. A fence is a thin sheet across the width and height, centred in the depth.
 * Grooves keep the solid and cut every vertical face. Cross cuts a grid on
 * each vertical face. The top and bottom stay free of grooves along them,
 * though a side cut may notch their edges. A rounded cap stays smooth.
 * A rounded cylinder stays inside its size box.
 *
 * @param shape - Rectangle, cylinder, rounded cylinder, pump, garden bed, pot, thin-pot set, trellis, tree, or shrub.
 * @param size - Edge lengths in yard units.
 * @param profile - Surface treatment. A sheet ignores the solid shape. A finished body ignores the treatment.
 * @param grid - Tray counts for a thin-pot set. Other shapes ignore it.
 * @param growth - Stage of a trellis, a tree, or a shrub. Other shapes ignore it. Omitted means full.
 * @param uprights - Poles on a trellis, from 2 to 16. Other shapes ignore it. Omitted means 8.
 * @returns A plan the scene can turn into a mesh.
 */
export function buildBody(
  shape: BlockShape,
  size: [number, number, number],
  profile: SurfaceProfile,
  grid: PotGrid = DEFAULT_POT_GRID,
  growth: PlantGrowth = "full",
  uprights = 8,
): BodyPlan {
  const [sx, sy, sz] = size;
  if (shape === "pump") {
    return buildPump(sx, sy, sz);
  }
  if (shape === "garden-bed") {
    return buildGardenBed(sx, sy, sz);
  }
  if (shape === "pot") {
    return buildPot(sx, sy, sz);
  }
  if (shape === "thin-pots") {
    return buildThinPots(sx, sy, sz, grid);
  }
  if (shape === "trellis") {
    return buildTrellis(sx, sy, growth, uprights);
  }
  if (shape === "tree") {
    return buildTree(sx, sy, sz, growth);
  }
  if (shape === "shrub") {
    return buildShrub(sx, sy, sz, growth);
  }
  if (profile.kind === "fence") {
    return buildSheet(sx, sy, profile);
  }
  if (profile.kind === "grooves" || profile.kind === "cross") {
    if (shape === "box") {
      return buildCutBox(sx, sy, sz, profile);
    }
    const limit = Math.min(sx, sz) * 0.22;
    return buildRound(
      sx,
      sy,
      sz,
      shape === "rounded-cylinder",
      (arc, y) => {
        const around = profileOffset(profile, arc);
        const across = profile.kind === "cross" ? profileOffset(profile, y + sy / 2) : 0;
        return Math.min(Math.max(around, across), limit);
      },
      profile.kind === "cross" ? profile.spacing : 0,
    );
  }
  if (shape === "cylinder") {
    return { mode: "cylinder" };
  }
  if (shape === "rounded-cylinder") {
    return buildRound(sx, sy, sz, true, () => 0, 0);
  }
  return { mode: "box" };
}

/**
 * Body of a tank with the top left open.
 *
 * A rectangle is five faces at the block's size. A cylinder or a rounded
 * cylinder is an open tube the scene scales. A finished body stays closed.
 * A fence stays a sheet. Grooves and a cross drop their cuts for this view
 * so the water can be seen.
 *
 * @param shape - Solid named on the block.
 * @param size - Edge lengths.
 * @param profile - Surface treatment.
 * @param grid - Tray counts for a thin-pot set. Other shapes ignore it.
 * @param growth - Stage of a trellis, a tree, or a shrub. Other shapes ignore it.
 * @param uprights - Poles on a trellis, from 2 to 16. Other shapes ignore it. Omitted means 8.
 * @returns A plan with no top cap, or the finished body when that is the shape.
 */
export function openVessel(
  shape: BlockShape,
  size: [number, number, number],
  profile: SurfaceProfile,
  grid: PotGrid = DEFAULT_POT_GRID,
  growth: PlantGrowth = "full",
  uprights = 8,
): BodyPlan {
  if (isFinishedShape(shape)) {
    return buildBody(shape, size, profile, grid, growth, uprights);
  }
  if (profile.kind === "fence") {
    return buildBody(shape, size, profile);
  }
  if (shape === "cylinder" || shape === "rounded-cylinder") {
    return { mode: "cylinder-open" };
  }
  return openBox(size[0], size[1], size[2]);
}

/**
 * Five faces of a box, centred on the origin, with no top.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @returns A custom mesh the size of the block.
 */
function openBox(sx: number, sy: number, sz: number): BodyPlan {
  const x0 = -sx / 2;
  const x1 = sx / 2;
  const y0 = -sy / 2;
  const y1 = sy / 2;
  const z0 = -sz / 2;
  const z1 = sz / 2;
  const builder = new Builder();
  builder.addQuad(
    [
      [x0, y0, z1],
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
    ],
    [0, -1, 0],
  );
  builder.addQuad(
    [
      [x0, y0, z0],
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y0, z0],
    ],
    [0, 0, -1],
  );
  builder.addQuad(
    [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    [0, 0, 1],
  );
  builder.addQuad(
    [
      [x0, y0, z0],
      [x0, y0, z1],
      [x0, y1, z1],
      [x0, y1, z0],
    ],
    [-1, 0, 0],
  );
  builder.addQuad(
    [
      [x1, y0, z1],
      [x1, y0, z0],
      [x1, y1, z0],
      [x1, y1, z1],
    ],
    [1, 0, 0],
  );
  return { mode: "custom", ...builder.build() };
}

class Builder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly indices: number[] = [];
  private readonly marks: { role: "wood" | "leaf"; index: number }[] = [];

  /**
   * Start a wood or leaf run.
   *
   * Faces added after this call belong to that part. Calling it again
   * before any face replaces the empty run.
   *
   * @param role - Wood for the trunk and the trellis. Leaf for the foliage.
   */
  part(role: "wood" | "leaf"): void {
    const at = this.indices.length;
    const last = this.marks[this.marks.length - 1];
    if (last !== undefined && last.index === at) {
      last.role = role;
      return;
    }
    this.marks.push({ role, index: at });
  }

  /**
   * Add one outward quad.
   *
   * A quad with no area is skipped. The hint picks the winding when the
   * corner order faces the wrong way.
   *
   * @param corners - Four corners.
   * @param hint - Direction that should match the face normal.
   */
  addQuad(corners: [Vec3, Vec3, Vec3, Vec3], hint: Vec3): void {
    let ordered = corners;
    let normal = faceNormal(ordered[0], ordered[1], ordered[2]);
    if (dot(normal, hint) < 0) {
      ordered = [corners[0], corners[3], corners[2], corners[1]];
      normal = faceNormal(ordered[0], ordered[1], ordered[2]);
    }
    const length = Math.hypot(normal[0], normal[1], normal[2]);
    if (length < 1e-8) {
      return;
    }
    const start = this.positions.length / 3;
    const unit: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
    for (const corner of ordered) {
      this.positions.push(corner[0], corner[1], corner[2]);
      this.normals.push(unit[0], unit[1], unit[2]);
    }
    this.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }

  /**
   * Add one outward triangle.
   *
   * A triangle with no area is skipped. The hint picks the winding when
   * the corner order faces the wrong way.
   *
   * @param corners - Three corners.
   * @param hint - Direction that should match the face normal.
   */
  addTri(corners: [Vec3, Vec3, Vec3], hint: Vec3): void {
    let ordered = corners;
    let normal = faceNormal(ordered[0], ordered[1], ordered[2]);
    if (dot(normal, hint) < 0) {
      ordered = [corners[0], corners[2], corners[1]];
      normal = faceNormal(ordered[0], ordered[1], ordered[2]);
    }
    const length = Math.hypot(normal[0], normal[1], normal[2]);
    if (length < 1e-8) {
      return;
    }
    const start = this.positions.length / 3;
    const unit: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
    for (const corner of ordered) {
      this.positions.push(corner[0], corner[1], corner[2]);
      this.normals.push(unit[0], unit[1], unit[2]);
    }
    this.indices.push(start, start + 1, start + 2);
  }

  /**
   * Add triangles that share one vertex list.
   *
   * The triangles stay one connected piece. Each face is wound so its
   * normal agrees with `hint`. A face with no area is skipped.
   *
   * @param vertices - Points indexed by `faces`.
   * @param faces - One triple of vertex indices per triangle.
   * @param hint - Direction that should match each face normal.
   */
  addLinked(vertices: readonly Vec3[], faces: readonly (readonly [number, number, number])[], hint: Vec3): void {
    const hintLength = Math.hypot(hint[0], hint[1], hint[2]);
    const hinted: Vec3 = hintLength < 1e-8 ? [0, 1, 0] : [hint[0] / hintLength, hint[1] / hintLength, hint[2] / hintLength];
    const accum: Vec3[] = vertices.map(() => [0, 0, 0]);
    const kept: [number, number, number][] = [];
    for (const face of faces) {
      const [i, j, k] = face;
      const a = vertices[i];
      const b = vertices[j];
      const c = vertices[k];
      if (a === undefined || b === undefined || c === undefined) {
        continue;
      }
      let order: [number, number, number] = [i, j, k];
      let normal = faceNormal(a, b, c);
      if (dot(normal, hinted) < 0) {
        order = [i, k, j];
        const flippedB = vertices[order[1]];
        const flippedC = vertices[order[2]];
        if (flippedB === undefined || flippedC === undefined) {
          continue;
        }
        normal = faceNormal(a, flippedB, flippedC);
      }
      const length = Math.hypot(normal[0], normal[1], normal[2]);
      if (length < 1e-8) {
        continue;
      }
      const unit: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
      kept.push(order);
      for (const index of order) {
        const sum = accum[index];
        if (sum === undefined) {
          continue;
        }
        sum[0] += unit[0];
        sum[1] += unit[1];
        sum[2] += unit[2];
      }
    }
    if (kept.length === 0) {
      return;
    }
    const start = this.positions.length / 3;
    for (let index = 0; index < vertices.length; index += 1) {
      const vertex = vertices[index] ?? [0, 0, 0];
      const sum = accum[index] ?? [0, 0, 0];
      const length = Math.hypot(sum[0], sum[1], sum[2]);
      const unit: Vec3 = length < 1e-8 ? hinted : [sum[0] / length, sum[1] / length, sum[2] / length];
      this.positions.push(vertex[0], vertex[1], vertex[2]);
      this.normals.push(unit[0], unit[1], unit[2]);
    }
    for (const [i, j, k] of kept) {
      this.indices.push(start + i, start + j, start + k);
    }
  }

  /**
   * Add a closed shell that shares one vertex list.
   *
   * Each face is wound so it points away from `center`, which lets a
   * cap and a wall share vertices. One hint cannot do that, because
   * those faces point opposite ways. The triangles stay one piece.
   *
   * @param vertices - Points indexed by `faces`.
   * @param faces - One triple of vertex indices per triangle.
   * @param center - Interior point. The face normal points away from it.
   */
  addShell(vertices: readonly Vec3[], faces: readonly (readonly [number, number, number])[], center: Vec3): void {
    const accum: Vec3[] = vertices.map(() => [0, 0, 0]);
    const kept: [number, number, number][] = [];
    for (const face of faces) {
      const [i, j, k] = face;
      const a = vertices[i];
      const b = vertices[j];
      const c = vertices[k];
      if (a === undefined || b === undefined || c === undefined) {
        continue;
      }
      const hint = outward(center, [a, b, c]);
      let order: [number, number, number] = [i, j, k];
      let normal = faceNormal(a, b, c);
      if (dot(normal, hint) < 0) {
        order = [i, k, j];
        const flippedB = vertices[order[1]];
        const flippedC = vertices[order[2]];
        if (flippedB === undefined || flippedC === undefined) {
          continue;
        }
        normal = faceNormal(a, flippedB, flippedC);
      }
      const length = Math.hypot(normal[0], normal[1], normal[2]);
      if (length < 1e-8) {
        continue;
      }
      const unit: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
      kept.push(order);
      for (const index of order) {
        const sum = accum[index];
        if (sum === undefined) {
          continue;
        }
        sum[0] += unit[0];
        sum[1] += unit[1];
        sum[2] += unit[2];
      }
    }
    if (kept.length === 0) {
      return;
    }
    const start = this.positions.length / 3;
    for (let index = 0; index < vertices.length; index += 1) {
      const vertex = vertices[index] ?? [0, 0, 0];
      const sum = accum[index] ?? [0, 0, 0];
      const length = Math.hypot(sum[0], sum[1], sum[2]);
      const unit: Vec3 = length < 1e-8 ? [0, 1, 0] : [sum[0] / length, sum[1] / length, sum[2] / length];
      this.positions.push(vertex[0], vertex[1], vertex[2]);
      this.normals.push(unit[0], unit[1], unit[2]);
    }
    for (const [i, j, k] of kept) {
      this.indices.push(start + i, start + j, start + k);
    }
  }

  /**
   * Copy the buffered mesh.
   *
   * @returns Positions, normals, indices, and any wood or leaf runs.
   */
  build(): {
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint32Array;
    parts?: BodyPartRange[];
  } {
    const parts: BodyPartRange[] = [];
    for (let index = 0; index < this.marks.length; index += 1) {
      const mark = this.marks[index];
      if (mark === undefined) {
        continue;
      }
      const start = mark.index;
      const next = this.marks[index + 1]?.index ?? this.indices.length;
      if (next > start) {
        parts.push({ role: mark.role, start, count: next - start });
      }
    }
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      indices: Uint32Array.from(this.indices),
      ...(parts.length > 0 ? { parts } : {}),
    };
  }
}

function buildSheet(sx: number, sy: number, profile: SurfaceProfile): BodyPlan {
  const rib = FENCE_RIB;
  const pitch = FENCE_PITCH;
  const count = sampleCount(sx, pitch);
  const y0 = -sy / 2;
  const y1 = sy / 2;
  const builder = new Builder();
  const outer: Vec3[] = [];
  const inner: Vec3[] = [];
  for (let index = 0; index <= count; index += 1) {
    const along = (sx * index) / count;
    const offset = profileOffset(profile, along);
    const outerZ = -offset + rib / 2;
    outer.push([-sx / 2 + along, 0, outerZ]);
    inner.push([-sx / 2 + along, 0, outerZ + SHEET_THICKNESS]);
  }
  for (let index = 0; index < count; index += 1) {
    const leftOuter = atY(outer[index], y0);
    const rightOuter = atY(outer[index + 1], y0);
    const leftInner = atY(inner[index], y0);
    const rightInner = atY(inner[index + 1], y0);
    builder.addQuad([leftOuter, withY(leftOuter, y1), withY(rightOuter, y1), rightOuter], [0, 0, -1]);
    builder.addQuad([leftInner, rightInner, withY(rightInner, y1), withY(leftInner, y1)], [0, 0, 1]);
    builder.addQuad(
      [withY(leftOuter, y1), withY(leftInner, y1), withY(rightInner, y1), withY(rightOuter, y1)],
      [0, 1, 0],
    );
    builder.addQuad([leftOuter, rightOuter, rightInner, leftInner], [0, -1, 0]);
  }
  const firstOuter = atY(outer[0], y0);
  const firstInner = atY(inner[0], y0);
  const last = count;
  const lastOuter = atY(outer[last], y0);
  const lastInner = atY(inner[last], y0);
  builder.addQuad([firstOuter, firstInner, withY(firstInner, y1), withY(firstOuter, y1)], [-1, 0, 0]);
  builder.addQuad([lastOuter, withY(lastOuter, y1), withY(lastInner, y1), lastInner], [1, 0, 0]);
  return { mode: "custom", ...builder.build() };
}

/**
 * Cut the vertical faces of a box.
 *
 * Grooves and cross indent the four vertical faces. The top and bottom
 * stay flat, and a side cut may notch their edges. A point moves only
 * when it sits on a face, so a shared edge is the same point from both sides.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @param profile - Groove or cross treatment.
 * @returns A custom mesh the size of the block.
 */
function buildCutBox(sx: number, sy: number, sz: number, profile: CutProfile): BodyPlan {
  const xs = samplesAlong(sx, profile.spacing);
  const zs = samplesAlong(sz, profile.spacing);
  const ys = profile.kind === "cross" ? samplesAlong(sy, profile.spacing) : [-sy / 2, sy / 2];
  const limitX = sx * 0.45;
  const limitZ = sz * 0.45;
  const builder = new Builder();
  const place = (x: number, y: number, z: number): Vec3 => {
    let px = x;
    let pz = z;
    const eps = 1e-4;
    if (Math.abs(z + sz / 2) < eps || Math.abs(z - sz / 2) < eps) {
      const cut = Math.min(faceCut(profile, x + sx / 2, y + sy / 2), limitZ);
      pz += z < 0 ? cut : -cut;
    }
    if (Math.abs(x + sx / 2) < eps || Math.abs(x - sx / 2) < eps) {
      const cut = Math.min(faceCut(profile, z + sz / 2, y + sy / 2), limitX);
      px += x < 0 ? cut : -cut;
    }
    return [px, y, pz];
  };
  addGrid(builder, xs, ys, (x, y) => place(x, y, -sz / 2), [0, 0, -1]);
  addGrid(builder, xs, ys, (x, y) => place(x, y, sz / 2), [0, 0, 1]);
  addGrid(builder, zs, ys, (z, y) => place(-sx / 2, y, z), [-1, 0, 0]);
  addGrid(builder, zs, ys, (z, y) => place(sx / 2, y, z), [1, 0, 0]);
  addGrid(builder, xs, zs, (x, z) => place(x, sy / 2, z), [0, 1, 0]);
  addGrid(builder, xs, zs, (x, z) => place(x, -sy / 2, z), [0, -1, 0]);
  return { mode: "custom", ...builder.build() };
}

/**
 * Inward cut on one face.
 *
 * Grooves follow the first axis. Cross takes the deeper of the two axes.
 *
 * @param profile - Groove or cross treatment.
 * @param along - Distance along the face's first axis.
 * @param across - Distance along the face's second axis.
 * @returns The inward offset, before the face limit.
 */
function faceCut(profile: CutProfile, along: number, across: number): number {
  const primary = profileOffset(profile, along);
  if (profile.kind !== "cross") {
    return primary;
  }
  return Math.max(primary, profileOffset(profile, across));
}

/**
 * Fill one face with quads.
 *
 * @param builder - Mesh being filled.
 * @param us - Samples along the face width.
 * @param vs - Samples along the face height.
 * @param point - Corner at one sample pair.
 * @param hint - Direction the face should face.
 */
function addGrid(
  builder: Builder,
  us: number[],
  vs: number[],
  point: (u: number, v: number) => Vec3,
  hint: Vec3,
): void {
  for (let u = 0; u < us.length - 1; u += 1) {
    for (let v = 0; v < vs.length - 1; v += 1) {
      const u0 = us[u] ?? 0;
      const u1 = us[u + 1] ?? 0;
      const v0 = vs[v] ?? 0;
      const v1 = vs[v + 1] ?? 0;
      builder.addQuad([point(u0, v0), point(u0, v1), point(u1, v1), point(u1, v0)], hint);
    }
  }
}

function buildRound(
  sx: number,
  sy: number,
  sz: number,
  rounded: boolean,
  indent: (arc: number, y: number) => number,
  spacing: number,
): BodyPlan {
  const rx = sx / 2;
  const rz = sz / 2;
  const radial = 28;
  const mean = (rx + rz) / 2;
  const capRadius = Math.min(rx, rz, sy / 2);
  const rings = rounded
    ? spacing > 0
      ? denseCapsule(sy, capRadius, spacing)
      : capsuleRings(sy, capRadius)
    : spacing > 0
      ? heightRings(sy, Math.min(64, sampleCount(sy, spacing)))
      : [
          { y: -sy / 2, scale: 1 },
          { y: sy / 2, scale: 1 },
        ];
  const rows: Vec3[][] = rings.map((ring) => {
    const row: Vec3[] = [];
    for (let index = 0; index < radial; index += 1) {
      const theta = (2 * Math.PI * index) / radial;
      const cut = cutOnWall(rounded, ring.y, sy, capRadius, indent(theta * mean, ring.y));
      const factor = ring.scale * Math.max(0.2, 1 - cut / Math.min(rx, rz));
      row.push([Math.cos(theta) * rx * factor, ring.y, Math.sin(theta) * rz * factor]);
    }
    return row;
  });
  const builder = new Builder();
  for (let ring = 0; ring < rows.length - 1; ring += 1) {
    const lower = rows[ring] ?? [];
    const upper = rows[ring + 1] ?? [];
    for (let index = 0; index < radial; index += 1) {
      const next = (index + 1) % radial;
      const a = lower[index] ?? [0, 0, 0];
      const b = lower[next] ?? [0, 0, 0];
      const c = upper[next] ?? [0, 0, 0];
      const d = upper[index] ?? [0, 0, 0];
      const hint: Vec3 = [(a[0] + b[0]) / 2, rounded ? (a[1] + d[1]) / 2 : 0, (a[2] + b[2]) / 2];
      builder.addQuad([a, d, c, b], hint);
    }
  }
  if (!rounded) {
    const bottom = rows[0] ?? [];
    const top = rows[rows.length - 1] ?? [];
    for (let index = 0; index < radial; index += 1) {
      const next = (index + 1) % radial;
      const b0 = bottom[index] ?? [0, -sy / 2, 0];
      const b1 = bottom[next] ?? [0, -sy / 2, 0];
      const t0 = top[index] ?? [0, sy / 2, 0];
      const t1 = top[next] ?? [0, sy / 2, 0];
      // The repeated corner makes a triangle. The first three already face
      // the hint: the flipped order would repeat a corner and be dropped.
      builder.addQuad(
        [
          [0, -sy / 2, 0],
          b0,
          b1,
          b1,
        ],
        [0, -1, 0],
      );
      builder.addQuad(
        [
          [0, sy / 2, 0],
          t1,
          t0,
          t0,
        ],
        [0, 1, 0],
      );
    }
  }
  return { mode: "custom", ...builder.build() };
}

/**
 * Keep a cut on the wall, including the seam where a rounded cap starts.
 *
 * A straight cylinder is all wall, so a groove still notches the top and
 * bottom rims. A rounded cylinder drops the cut on each cap, so a groove
 * does not run over the top or under the bottom.
 *
 * @param rounded - True when the body has caps.
 * @param y - Ring height.
 * @param sy - Block height.
 * @param capRadius - Radius of each cap.
 * @param cut - Inward cut for this sample.
 * @returns The cut to apply. Zero when the ring is on a cap.
 */
function cutOnWall(rounded: boolean, y: number, sy: number, capRadius: number, cut: number): number {
  if (!rounded) {
    return cut;
  }
  const lower = -sy / 2 + capRadius;
  const upper = sy / 2 - capRadius;
  if (y < lower - 1e-4 || y > upper + 1e-4) {
    return 0;
  }
  return cut;
}

/**
 * Even rings up a straight cylinder, so a cross can cut the height.
 *
 * @param sy - Height.
 * @param count - Number of steps. The result has one more ring.
 * @returns Rings of full radius.
 */
function heightRings(sy: number, count: number): { y: number; scale: number }[] {
  const rings: { y: number; scale: number }[] = [];
  for (let index = 0; index <= count; index += 1) {
    rings.push({ y: -sy / 2 + (sy * index) / count, scale: 1 });
  }
  return rings;
}

/**
 * Sample a capsule densely enough for a cross along its height.
 *
 * @param sy - Height of the size box.
 * @param capRadius - Radius of each cap.
 * @param spacing - Cross pitch.
 * @returns Rings from the lower pole to the upper pole.
 */
function denseCapsule(sy: number, capRadius: number, spacing: number): { y: number; scale: number }[] {
  const count = Math.min(64, sampleCount(sy, spacing));
  const lower = -sy / 2 + capRadius;
  const upper = sy / 2 - capRadius;
  const rings: { y: number; scale: number }[] = [];
  for (let index = 0; index <= count; index += 1) {
    const y = -sy / 2 + (sy * index) / count;
    let scale = 1;
    if (y < lower) {
      const sinPhi = Math.min(1, (lower - y) / Math.max(capRadius, 1e-6));
      scale = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
    } else if (y > upper) {
      const sinPhi = Math.min(1, (y - upper) / Math.max(capRadius, 1e-6));
      scale = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
    }
    rings.push({ y, scale });
  }
  return rings;
}

function capsuleRings(sy: number, capRadius: number): { y: number; scale: number }[] {
  const steps = 5;
  const rings: { y: number; scale: number }[] = [];
  const lower = -sy / 2 + capRadius;
  const upper = sy / 2 - capRadius;
  for (let index = 0; index <= steps; index += 1) {
    const phi = (Math.PI / 2) * (1 - index / steps);
    rings.push({ y: lower - Math.sin(phi) * capRadius, scale: Math.cos(phi) });
  }
  if (upper - lower > 1e-4) {
    rings.push({ y: upper, scale: 1 });
  }
  for (let index = 1; index <= steps; index += 1) {
    const phi = (Math.PI / 2) * (index / steps);
    rings.push({ y: upper + Math.sin(phi) * capRadius, scale: Math.cos(phi) });
  }
  return rings;
}

/**
 * Samples across one edge, capped so a face grid stays small.
 *
 * @param length - Edge length.
 * @param pitch - Repeating distance of the cut.
 * @returns Positions from one end of the edge to the other.
 */
function samplesAlong(length: number, pitch: number): number[] {
  const count = Math.min(64, sampleCount(length, pitch));
  const values: number[] = [];
  for (let index = 0; index <= count; index += 1) {
    values.push(-length / 2 + (length * index) / count);
  }
  return values;
}

function sampleCount(width: number, pitch: number): number {
  const ideal = Math.ceil(width / Math.max(pitch / 8, 0.01));
  return Math.min(480, Math.max(8, ideal));
}

function atY(point: Vec3 | undefined, y: number): Vec3 {
  return [point?.[0] ?? 0, y, point?.[2] ?? 0];
}

function withY(point: Vec3, y: number): Vec3 {
  return [point[0], y, point[2]];
}

function faceNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Low rectangular bed on the ground inside the size box.
 *
 * The walls fill the width and depth. The rim rises half the block
 * height from the ground, and the soil sits halfway down that rim.
 * The wall is an eighth of the shorter horizontal edge.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @returns A custom mesh.
 */
function buildGardenBed(sx: number, sy: number, sz: number): BodyPlan {
  const builder = new Builder();
  const y0 = -sy / 2;
  const rimH = 0.5 * sy;
  const yRim = y0 + rimH;
  const soilY = yRim - 0.5 * rimH;
  const wall = 0.125 * Math.min(sx, sz);
  const x0 = -sx / 2;
  const x1 = sx / 2;
  const z0 = -sz / 2;
  const z1 = sz / 2;
  const ix0 = x0 + wall;
  const ix1 = x1 - wall;
  const iz0 = z0 + wall;
  const iz1 = z1 - wall;
  builder.addQuad(
    [
      [x0, y0, z1],
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
    ],
    [0, -1, 0],
  );
  builder.addQuad(
    [
      [x0, y0, z0],
      [x0, yRim, z0],
      [x1, yRim, z0],
      [x1, y0, z0],
    ],
    [0, 0, -1],
  );
  builder.addQuad(
    [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, yRim, z1],
      [x0, yRim, z1],
    ],
    [0, 0, 1],
  );
  builder.addQuad(
    [
      [x0, y0, z0],
      [x0, y0, z1],
      [x0, yRim, z1],
      [x0, yRim, z0],
    ],
    [-1, 0, 0],
  );
  builder.addQuad(
    [
      [x1, y0, z1],
      [x1, y0, z0],
      [x1, yRim, z0],
      [x1, yRim, z1],
    ],
    [1, 0, 0],
  );
  builder.addQuad(
    [
      [x0, yRim, z0],
      [x0, yRim, iz0],
      [x1, yRim, iz0],
      [x1, yRim, z0],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [x0, yRim, iz1],
      [x0, yRim, z1],
      [x1, yRim, z1],
      [x1, yRim, iz1],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [x0, yRim, iz0],
      [x0, yRim, iz1],
      [ix0, yRim, iz1],
      [ix0, yRim, iz0],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [ix1, yRim, iz0],
      [ix1, yRim, iz1],
      [x1, yRim, iz1],
      [x1, yRim, iz0],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz0],
      [ix1, soilY, iz0],
      [ix1, yRim, iz0],
      [ix0, yRim, iz0],
    ],
    [0, 0, 1],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz1],
      [ix0, yRim, iz1],
      [ix1, yRim, iz1],
      [ix1, soilY, iz1],
    ],
    [0, 0, -1],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz1],
      [ix0, soilY, iz0],
      [ix0, yRim, iz0],
      [ix0, yRim, iz1],
    ],
    [1, 0, 0],
  );
  builder.addQuad(
    [
      [ix1, soilY, iz0],
      [ix1, soilY, iz1],
      [ix1, yRim, iz1],
      [ix1, yRim, iz0],
    ],
    [-1, 0, 0],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz0],
      [ix0, soilY, iz1],
      [ix1, soilY, iz1],
      [ix1, soilY, iz0],
    ],
    [0, 1, 0],
  );
  return { mode: "custom", ...builder.build() };
}

/**
 * Tapered pot inside the size box.
 *
 * The foot is narrower than the lip. The lip stays inside the size box,
 * clear of the corners, so the round plan reads against the placement
 * outline. A soil disc sits below the lip. The round plan uses the
 * shorter horizontal edge.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @returns A custom mesh.
 */
function buildPot(sx: number, sy: number, sz: number): BodyPlan {
  const builder = new Builder();
  const span = Math.min(sx, sz);
  const footR = 0.18 * span;
  const shoulderR = 0.3 * span;
  const rimR = 0.36 * span;
  const y0 = -sy / 2;
  const y1 = sy / 2;
  const lipBottom = y1 - 0.16 * sy;
  const bodyLen = lipBottom - y0;
  addCylinder(builder, "y", [0, (y0 + lipBottom) / 2, 0], bodyLen, footR, shoulderR, "start");
  const overlap = Math.min(0.02 * sy, 0.16 * sy * 0.5);
  const lipStart = lipBottom - overlap;
  addCylinder(builder, "y", [0, (lipStart + y1) / 2, 0], y1 - lipStart, rimR, rimR, "none");
  const soilY = lipBottom - 0.22 * sy;
  const along = (soilY - y0) / bodyLen;
  const wallR = footR + (shoulderR - footR) * along;
  addDisc(builder, [0, soilY, 0], wallR);
  return { mode: "custom", ...builder.build() };
}

/**
 * A grid of shallow trays on the front face.
 *
 * Tray width is 75% of the column, so the horizontal gap stays 25% of
 * that column. Depth follows a Series 2 ThinPot, 9/23 of the width.
 * The drawn height is 80% of that pot's 20 cm, so 16/23 of the width.
 * The lowest row sits on the bottom of the block and the highest row
 * sits on the top. Rows between those two are spaced evenly, so three
 * rows put one at the bottom, one in the middle, and one at the top.
 * A single row stays centred. A taller block or fewer rows moves the
 * trays and leaves the tray size alone. The lip toward the centre of
 * the block is 15% lower than the outer lip. The front is local -Z.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @param grid - Columns and rows. A bad count falls back to 4 by 3.
 * @returns A custom mesh.
 */
function buildThinPots(sx: number, sy: number, sz: number, grid: PotGrid): BodyPlan {
  const across = potCount(grid.across, DEFAULT_POT_GRID.across);
  const rows = potCount(grid.rows, DEFAULT_POT_GRID.rows);
  const builder = new Builder();
  const cellW = sx / across;
  const potW = cellW * 0.75;
  const potH = potW * (16 / 23);
  const potD = Math.min(sz, potW * (9 / 23));
  const step = rows <= 1 ? 0 : (sy - potH) / (rows - 1);
  for (let col = 0; col < across; col += 1) {
    for (let row = 0; row < rows; row += 1) {
      const lipX0 = -sx / 2 + col * cellW + cellW * 0.125;
      const footY = rows <= 1 ? -potH / 2 : -sy / 2 + row * step;
      addThinPot(builder, lipX0, footY, potW, potH, potD, sz);
    }
  }
  return { mode: "custom", ...builder.build() };
}

/**
 * One open tray, wider at the lip, sitting on local -Z.
 *
 * The lip toward the centre of the block is 15% lower than the outer lip.
 *
 * @param builder - Mesh being filled.
 * @param lipX0 - Left of the lip.
 * @param footY - Bottom of the tray.
 * @param potW - Lip width.
 * @param potH - Tray height at the outer lip.
 * @param potD - Tray depth.
 * @param sz - Block depth. The tray starts on the front face.
 */
function addThinPot(
  builder: Builder,
  lipX0: number,
  footY: number,
  potW: number,
  potH: number,
  potD: number,
  sz: number,
): void {
  const lipX1 = lipX0 + potW;
  const zFront = -sz / 2;
  const zBack = zFront + potD;
  const lipOut = footY + potH;
  const lipIn = footY + potH * 0.85;
  const lipAt = (z: number): number => {
    const along = potD <= 0 ? 0 : (z - zFront) / potD;
    return lipOut + (lipIn - lipOut) * along;
  };
  const midX = (lipX0 + lipX1) / 2;
  const footW = potW * 0.82;
  const footX0 = midX - footW / 2;
  const footX1 = midX + footW / 2;
  builder.addQuad(
    [
      [footX0, footY, zBack],
      [footX0, footY, zFront],
      [footX1, footY, zFront],
      [footX1, footY, zBack],
    ],
    [0, -1, 0],
  );
  builder.addQuad(
    [
      [footX0, footY, zFront],
      [lipX0, lipOut, zFront],
      [lipX1, lipOut, zFront],
      [footX1, footY, zFront],
    ],
    [0, 0, -1],
  );
  builder.addQuad(
    [
      [footX0, footY, zBack],
      [footX1, footY, zBack],
      [lipX1, lipIn, zBack],
      [lipX0, lipIn, zBack],
    ],
    [0, 0, 1],
  );
  builder.addQuad(
    [
      [footX0, footY, zFront],
      [footX0, footY, zBack],
      [lipX0, lipIn, zBack],
      [lipX0, lipOut, zFront],
    ],
    [-1, 0, 0],
  );
  builder.addQuad(
    [
      [footX1, footY, zBack],
      [footX1, footY, zFront],
      [lipX1, lipOut, zFront],
      [lipX1, lipIn, zBack],
    ],
    [1, 0, 0],
  );
  const wall = Math.min(0.14 * Math.min(potW, potH), potD * 0.35, potW * 0.2);
  const ix0 = lipX0 + wall;
  const ix1 = lipX1 - wall;
  const iz0 = zFront + wall;
  const iz1 = zBack - wall;
  const soilY = footY + 0.55 * potH;
  builder.addQuad(
    [
      [lipX0, lipOut, zFront],
      [lipX0, lipAt(iz0), iz0],
      [lipX1, lipAt(iz0), iz0],
      [lipX1, lipOut, zFront],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [lipX0, lipAt(iz1), iz1],
      [lipX0, lipIn, zBack],
      [lipX1, lipIn, zBack],
      [lipX1, lipAt(iz1), iz1],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [lipX0, lipAt(iz0), iz0],
      [lipX0, lipAt(iz1), iz1],
      [ix0, lipAt(iz1), iz1],
      [ix0, lipAt(iz0), iz0],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [ix1, lipAt(iz0), iz0],
      [ix1, lipAt(iz1), iz1],
      [lipX1, lipAt(iz1), iz1],
      [lipX1, lipAt(iz0), iz0],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz0],
      [ix1, soilY, iz0],
      [ix1, lipAt(iz0), iz0],
      [ix0, lipAt(iz0), iz0],
    ],
    [0, 0, 1],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz1],
      [ix0, lipAt(iz1), iz1],
      [ix1, lipAt(iz1), iz1],
      [ix1, soilY, iz1],
    ],
    [0, 0, -1],
  );
  builder.addQuad(
    [
      [ix0, soilY, iz1],
      [ix0, soilY, iz0],
      [ix0, lipAt(iz0), iz0],
      [ix0, lipAt(iz1), iz1],
    ],
    [1, 0, 0],
  );
  builder.addQuad(
    [
      [ix1, soilY, iz0],
      [ix1, soilY, iz1],
      [ix1, lipAt(iz1), iz1],
      [ix1, lipAt(iz0), iz0],
    ],
    [-1, 0, 0],
  );
  const center: Vec3 = [midX, soilY, (zFront + zBack) / 2];
  const soil: Vec3[] = [
    [ix0, soilY, iz0],
    [ix1, soilY, iz0],
    [ix1, soilY, iz1],
    [ix0, soilY, iz1],
  ];
  for (let index = 0; index < soil.length; index += 1) {
    const corner = soil[index] ?? center;
    const next = soil[(index + 1) % soil.length] ?? center;
    builder.addQuad([center, next, corner, corner], [0, 1, 0]);
  }
}

/**
 * A usable tray count.
 *
 * @param value - Requested count.
 * @param fallback - Count used when `value` is not finite.
 * @returns At least one tray.
 */
function potCount(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.round(value));
}

/**
 * Centrifugal pump inside the size box.
 *
 * The outlet elbow aims at local -Z, the block front when facing is 0.
 * Parts overlap so the joints stay closed. Every radius is clamped so a
 * long or tall block still stays inside its box.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @returns A custom mesh.
 */
function buildPump(sx: number, sy: number, sz: number): BodyPlan {
  const builder = new Builder();
  const baseH = 0.14 * sy;
  const baseTop = -sy / 2 + baseH;
  addBox(builder, [0, -sy / 2 + baseH / 2, 0], [0.92 * sx, baseH, 0.7 * sz]);

  const yRoom = sy / 2 - 0.02 * sy - baseTop;
  const zRoom = sz / 2 - 0.02 * sz;
  const voluteR = Math.min(0.275 * Math.min(sy, sz), yRoom / 2, zRoom * 0.92);
  const motorR = Math.min(voluteR / 1.25, 0.22 * sy, 0.26 * sz);
  const motorCY = baseTop + motorR;
  const voluteCY = baseTop + voluteR;
  const overlap = 0.02 * sx;
  const motorLen = 0.48 * sx;
  const voluteLen = 0.22 * sx;
  const motorX0 = -sx / 2 + 0.04 * sx;
  const motorX1 = motorX0 + motorLen;
  const voluteX0 = motorX1 - overlap;
  const voluteX1 = voluteX0 + voluteLen;
  const suctionX0 = voluteX1 - overlap;
  const suctionX1 = sx / 2 - 0.03 * sx;

  addCylinder(builder, "x", [(motorX0 + motorX1) / 2, motorCY, 0], motorLen, motorR);
  addCylinder(builder, "x", [(voluteX0 + voluteX1) / 2, voluteCY, 0], voluteLen, voluteR);
  if (suctionX1 - suctionX0 > 1e-4) {
    addCylinder(builder, "x", [(suctionX0 + suctionX1) / 2, voluteCY, 0], suctionX1 - suctionX0, voluteR * 0.55);
  }

  const termBottom = motorCY + motorR - 0.03 * sy;
  let termH = 0.16 * sy;
  const termTopLimit = sy / 2 - 0.02 * sy;
  if (termBottom + termH > termTopLimit) {
    termH = termTopLimit - termBottom;
  }
  if (termH > 0.04 * sy) {
    addBox(builder, [(motorX0 + motorX1) / 2, termBottom + termH / 2, 0], [motorLen * 0.34, termH, motorR * 0.9]);
  }

  const voluteCX = (voluteX0 + voluteX1) / 2;
  const xRoom = Math.min(sx / 2 - voluteCX, voluteCX + sx / 2) - 0.02 * sx;
  const pipeR = Math.min(voluteR * 0.38, Math.max(xRoom, 0), zRoom * 0.9);
  const elbowCY = sy / 2 - 0.02 * sy - pipeR;
  const riserBottom = voluteCY + voluteR * 0.45;
  if (elbowCY > riserBottom && pipeR > 1e-4) {
    addCylinder(builder, "y", [voluteCX, (riserBottom + elbowCY) / 2, 0], elbowCY - riserBottom, pipeR);
    const elbowZ1 = pipeR * 0.35;
    const elbowZ0 = Math.max(elbowZ1 - Math.min(0.34 * sz, sz / 2 - 0.04 * sz), -sz / 2 + 0.01 * sz);
    if (elbowZ1 - elbowZ0 > 1e-4) {
      addCylinder(builder, "z", [voluteCX, elbowCY, (elbowZ0 + elbowZ1) / 2], elbowZ1 - elbowZ0, pipeR);
    }
  }
  return { mode: "custom", ...builder.build() };
}

/**
 * Add a closed box.
 *
 * @param builder - Mesh being filled.
 * @param center - Box centre.
 * @param size - Edge lengths.
 */
function addBox(builder: Builder, center: Vec3, size: Vec3): void {
  const x0 = center[0] - size[0] / 2;
  const x1 = center[0] + size[0] / 2;
  const y0 = center[1] - size[1] / 2;
  const y1 = center[1] + size[1] / 2;
  const z0 = center[2] - size[2] / 2;
  const z1 = center[2] + size[2] / 2;
  builder.addQuad(
    [
      [x0, y0, z1],
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
    ],
    [0, -1, 0],
  );
  builder.addQuad(
    [
      [x0, y1, z0],
      [x0, y1, z1],
      [x1, y1, z1],
      [x1, y1, z0],
    ],
    [0, 1, 0],
  );
  builder.addQuad(
    [
      [x0, y0, z0],
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y0, z0],
    ],
    [0, 0, -1],
  );
  builder.addQuad(
    [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    [0, 0, 1],
  );
  builder.addQuad(
    [
      [x0, y0, z0],
      [x0, y0, z1],
      [x0, y1, z1],
      [x0, y1, z0],
    ],
    [-1, 0, 0],
  );
  builder.addQuad(
    [
      [x1, y0, z1],
      [x1, y0, z0],
      [x1, y1, z0],
      [x1, y1, z1],
    ],
    [1, 0, 0],
  );
}

/**
 * Add a cylinder or a frustum along one axis.
 *
 * `endRadius` differs from `radius` on a taper. The start cap is the
 * negative end of the axis. A pot leaves the top open and caps the foot.
 *
 * @param builder - Mesh being filled.
 * @param axis - Length axis.
 * @param center - Cylinder centre.
 * @param length - Length along `axis`.
 * @param radius - Radius at the negative end. A non-positive value adds nothing.
 * @param endRadius - Radius at the positive end. Defaults to `radius`.
 * @param caps - Which ends are closed. Defaults to both.
 */
function addCylinder(
  builder: Builder,
  axis: "x" | "y" | "z",
  center: Vec3,
  length: number,
  radius: number,
  endRadius = radius,
  caps: "both" | "start" | "end" | "none" = "both",
): void {
  if (length <= 1e-5 || radius <= 1e-5 || endRadius <= 1e-5) {
    return;
  }
  const segments = 16;
  const half = length / 2;
  const ringAt = (axial: number, ringRadius: number): Vec3[] => {
    const ring: Vec3[] = [];
    for (let index = 0; index < segments; index += 1) {
      const theta = (2 * Math.PI * index) / segments;
      ring.push(placeOnAxis(axis, center, axial, Math.cos(theta) * ringRadius, Math.sin(theta) * ringRadius));
    }
    return ring;
  };
  const start = ringAt(-half, radius);
  const finish = ringAt(half, endRadius);
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    const a = start[index] ?? center;
    const b = start[next] ?? center;
    const c = finish[next] ?? center;
    const d = finish[index] ?? center;
    const hint: Vec3 = [(a[0] + c[0]) / 2 - center[0], (a[1] + c[1]) / 2 - center[1], (a[2] + c[2]) / 2 - center[2]];
    builder.addQuad([a, d, c, b], hint);
  }
  const startCenter = placeOnAxis(axis, center, -half, 0, 0);
  const endCenter = placeOnAxis(axis, center, half, 0, 0);
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    const s0 = start[index] ?? startCenter;
    const s1 = start[next] ?? startCenter;
    const e0 = finish[index] ?? endCenter;
    const e1 = finish[next] ?? endCenter;
    if (caps === "both" || caps === "start") {
      builder.addQuad([startCenter, s1, s0, s0], axisStep(axis, -1));
    }
    if (caps === "both" || caps === "end") {
      builder.addQuad([endCenter, e0, e1, e1], axisStep(axis, 1));
    }
  }
}

/**
 * Add a flat disc in the horizontal plane.
 *
 * @param builder - Mesh being filled.
 * @param center - Disc centre.
 * @param radius - Radius. A non-positive value adds nothing.
 */
function addDisc(builder: Builder, center: Vec3, radius: number): void {
  if (radius <= 1e-5) {
    return;
  }
  const segments = 16;
  for (let index = 0; index < segments; index += 1) {
    const theta0 = (2 * Math.PI * index) / segments;
    const theta1 = (2 * Math.PI * (index + 1)) / segments;
    const a: Vec3 = [center[0] + Math.cos(theta0) * radius, center[1], center[2] + Math.sin(theta0) * radius];
    const b: Vec3 = [center[0] + Math.cos(theta1) * radius, center[1], center[2] + Math.sin(theta1) * radius];
    builder.addQuad([center, b, a, a], [0, 1, 0]);
  }
}

/**
 * One point on a cylinder.
 *
 * `across` and `around` are the two axes perpendicular to `axis`.
 *
 * @param axis - Length axis.
 * @param center - Cylinder centre.
 * @param axial - Offset along `axis`.
 * @param across - Offset on the first perpendicular axis.
 * @param around - Offset on the second perpendicular axis.
 * @returns The point.
 */
function placeOnAxis(
  axis: "x" | "y" | "z",
  center: Vec3,
  axial: number,
  across: number,
  around: number,
): Vec3 {
  if (axis === "x") {
    return [center[0] + axial, center[1] + across, center[2] + around];
  }
  if (axis === "y") {
    return [center[0] + across, center[1] + axial, center[2] + around];
  }
  return [center[0] + across, center[1] + around, center[2] + axial];
}

/**
 * A unit step along one axis.
 *
 * @param axis - Length axis.
 * @param sign - 1 or -1.
 * @returns The step.
 */
function axisStep(axis: "x" | "y" | "z", sign: number): Vec3 {
  if (axis === "x") {
    return [sign, 0, 0];
  }
  if (axis === "y") {
    return [0, sign, 0];
  }
  return [0, 0, sign];
}

/**
 * Direction from the centre through the middle of some points.
 *
 * @param center - Interior point.
 * @param points - Face corners.
 * @returns The outward hint. A zero vector when the points sit on the centre.
 */
function outward(center: Vec3, points: readonly Vec3[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
    z += point[2];
  }
  const count = Math.max(points.length, 1);
  return [x / count - center[0], y / count - center[1], z / count - center[2]];
}

/**
 * Add a round rod between two points.
 *
 * The cross-section is a faceted circle. One spoke lies along world +Z
 * when the rod is not itself along Z, so a vertical member reaches
 * exactly `radius` in depth. `sides` is a multiple of 4 when that reach
 * must also land on X.
 *
 * @param builder - Mesh being filled.
 * @param from - Centre of the start cap.
 * @param to - Centre of the end cap.
 * @param radius - Radius at `from`. A non-positive value adds nothing.
 * @param endRadius - Radius at `to`. Defaults to `radius`.
 * @param sides - Facets around the rod. Defaults to 6.
 */
function addRod(
  builder: Builder,
  from: Vec3,
  to: Vec3,
  radius: number,
  endRadius = radius,
  sides = 6,
): void {
  if (radius <= 1e-5 || endRadius <= 1e-5 || sides < 3) {
    return;
  }
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz);
  if (length <= 1e-5) {
    return;
  }
  const axis: Vec3 = [dx / length, dy / length, dz / length];
  const ref: Vec3 = Math.abs(dot(axis, [0, 0, 1])) > 0.85 ? [0, 1, 0] : [0, 0, 1];
  const along = dot(ref, axis);
  const raw: Vec3 = [ref[0] - axis[0] * along, ref[1] - axis[1] * along, ref[2] - axis[2] * along];
  const spokeLength = Math.hypot(raw[0], raw[1], raw[2]);
  if (spokeLength <= 1e-8) {
    return;
  }
  const spoke: Vec3 = [raw[0] / spokeLength, raw[1] / spokeLength, raw[2] / spokeLength];
  const bitangent: Vec3 = [
    axis[1] * spoke[2] - axis[2] * spoke[1],
    axis[2] * spoke[0] - axis[0] * spoke[2],
    axis[0] * spoke[1] - axis[1] * spoke[0],
  ];
  const ringAt = (end: Vec3, ringRadius: number): Vec3[] => {
    const ring: Vec3[] = [];
    for (let index = 0; index < sides; index += 1) {
      const theta = (2 * Math.PI * index) / sides;
      const cosine = Math.cos(theta);
      const sine = Math.sin(theta);
      ring.push([
        end[0] + (spoke[0] * cosine + bitangent[0] * sine) * ringRadius,
        end[1] + (spoke[1] * cosine + bitangent[1] * sine) * ringRadius,
        end[2] + (spoke[2] * cosine + bitangent[2] * sine) * ringRadius,
      ]);
    }
    return ring;
  };
  const start = ringAt(from, radius);
  const finish = ringAt(to, endRadius);
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    const a = start[index] ?? from;
    const b = start[next] ?? from;
    const c = finish[next] ?? to;
    const d = finish[index] ?? to;
    const hint: Vec3 = [
      (a[0] + b[0] + c[0] + d[0]) / 4 - (from[0] + to[0]) / 2,
      (a[1] + b[1] + c[1] + d[1]) / 4 - (from[1] + to[1]) / 2,
      (a[2] + b[2] + c[2] + d[2]) / 4 - (from[2] + to[2]) / 2,
    ];
    builder.addQuad([a, d, c, b], hint);
  }
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    const s0 = start[index] ?? from;
    const s1 = start[next] ?? from;
    const e0 = finish[index] ?? to;
    const e1 = finish[next] ?? to;
    builder.addTri([from, s1, s0], [-axis[0], -axis[1], -axis[2]]);
    builder.addTri([to, e0, e1], axis);
  }
}

/**
 * One latitude of an ellipsoid.
 *
 * `yFrac` is -1 at the bottom pole and 1 at the top. The equator is 0.
 * Poles are a single point. The equator keeps the full horizontal radius.
 * Any other band pulls in, so the shell fills the same box without a
 * rectangular corner.
 *
 * @param center - Ellipsoid centre.
 * @param radius - Half-axes.
 * @param yFrac - Signed height, from -1 to 1.
 * @param segments - Vertices around a band. A multiple of 4 hits both axes.
 * @returns The band. A pole has one point.
 */
function latitude(center: Vec3, radius: Vec3, yFrac: number, segments: number): Vec3[] {
  const [rx, ry, rz] = radius;
  const y = center[1] + yFrac * ry;
  if (Math.abs(Math.abs(yFrac) - 1) < 1e-8) {
    return [[center[0], y, center[2]]];
  }
  const ring = Math.sqrt(Math.max(0, 1 - yFrac * yFrac));
  const equator = Math.abs(yFrac) < 1e-8;
  const row: Vec3[] = [];
  for (let index = 0; index < segments; index += 1) {
    const phi = (2 * Math.PI * index) / segments;
    let cosine = Math.cos(phi);
    let sine = Math.sin(phi);
    if (Math.abs(cosine) < 1e-10) {
      cosine = 0;
    }
    if (Math.abs(sine) < 1e-10) {
      sine = 0;
    }
    const scale = equator ? 1 : 0.68 + ((index * 3 + Math.round((yFrac + 1) * 8)) % 4) * 0.05;
    row.push([center[0] + cosine * ring * rx * scale, y, center[2] + sine * ring * rz * scale]);
  }
  return row;
}

/**
 * Stitch latitude bands into an outward shell.
 *
 * The first band is the top. A band of one point is a pole.
 *
 * @param builder - Mesh being filled.
 * @param rows - Bands from the top downward.
 * @param center - Interior point used as the outward hint.
 */
function addLathe(builder: Builder, rows: Vec3[][], center: Vec3): void {
  for (let band = 0; band < rows.length - 1; band += 1) {
    const north = rows[band];
    const south = rows[band + 1];
    if (north === undefined || south === undefined) {
      continue;
    }
    if (north.length === 1 && south.length > 1) {
      const pole = north[0];
      if (pole === undefined) {
        continue;
      }
      for (let index = 0; index < south.length; index += 1) {
        const a = south[index];
        const b = south[(index + 1) % south.length];
        if (a === undefined || b === undefined) {
          continue;
        }
        builder.addTri([pole, a, b], outward(center, [pole, a, b]));
      }
      continue;
    }
    if (south.length === 1 && north.length > 1) {
      const pole = south[0];
      if (pole === undefined) {
        continue;
      }
      for (let index = 0; index < north.length; index += 1) {
        const a = north[index];
        const b = north[(index + 1) % north.length];
        if (a === undefined || b === undefined) {
          continue;
        }
        builder.addTri([pole, b, a], outward(center, [pole, a, b]));
      }
      continue;
    }
    if (north.length !== south.length || north.length < 3) {
      continue;
    }
    for (let index = 0; index < north.length; index += 1) {
      const next = (index + 1) % north.length;
      const a = north[index];
      const b = north[next];
      const c = south[next];
      const d = south[index];
      if (a === undefined || b === undefined || c === undefined || d === undefined) {
        continue;
      }
      builder.addQuad([a, b, c, d], outward(center, [a, b, c, d]));
    }
  }
}

/**
 * Add a faceted ellipsoid.
 *
 * Poles and the four equator vertices on the axes stay on `radius`, so
 * the mesh fills that box. The bands between them pull inward.
 *
 * @param builder - Mesh being filled.
 * @param center - Ellipsoid centre.
 * @param radius - Half-axes, x then y then z. A non-positive axis adds nothing.
 */
function addEllipsoid(builder: Builder, center: Vec3, radius: Vec3): void {
  if (radius[0] <= 1e-5 || radius[1] <= 1e-5 || radius[2] <= 1e-5) {
    return;
  }
  const segments = 8;
  const steps = 4;
  const rows: Vec3[][] = [];
  for (let index = 0; index <= steps; index += 1) {
    rows.push(latitude(center, radius, 1 - (2 * index) / steps, segments));
  }
  addLathe(builder, rows, center);
}

/** How far up a trellis the vine climbs, measured from the ground. */
const VINE_CLIMB = {
  small: 0.3,
  mid: 0.6,
  full: 0.95,
} as const;

/** Horizontal reach of one sprig. Full is wider, so close poles nearly meet. */
const SPRIG_REACH = {
  small: 0.22,
  mid: 0.34,
  full: 0.48,
} as const;

/**
 * How far a sprig leans past that reach into a gap, at the top of a full vine.
 * Lower on the pole the vine has climbed less, so it leans less.
 */
const GAP_SPREAD = 0.22;

/** Bottom radius of an upright before a crowded row shrinks it. */
const POLE_RADIUS = 0.062;

/** Top radius as a fraction of the bottom. The pole is wider at the ground. */
const POLE_TAPER = 0.62;

/** Pole count when the block omits it. */
const UPRIGHTS_DEFAULT = 8;

/** Sprig height, the step between sprig tips, and the most sprigs on one pole. */
const SPRIG_HEIGHT = 0.5;
const LEVEL_PITCH = 0.38;
const LEVEL_CAP = 36;

/**
 * Canopy size as a fraction of the block, and where its top sits.
 *
 * `top` is the fraction of the height from the ground up to the canopy top.
 * Full meets the top of the box. `trunk` scales the full trunk thickness.
 * `clumps` is how many leaf balls form the crown. `branches` is how many
 * limbs leave the trunk. Small has no branches.
 */
const TREE_STAGE = {
  small: { width: 0.38, canopy: 0.28, top: 0.62, trunk: 0.38, clumps: 5, branches: 0 },
  mid: { width: 0.68, canopy: 0.45, top: 0.82, trunk: 0.7, clumps: 10, branches: 2 },
  full: { width: 0.92, canopy: 0.62, top: 1, trunk: 1, clumps: 14, branches: 3 },
} as const;

/**
 * Leaf balls in crown space. X, Y, and Z are the centre as a fraction of
 * the crown radii, and the last value is the ball's radius in that space.
 * The first five reach the sides, the top, the bottom, and the front, so
 * a small crown still fills its box. Later balls only fill the gaps.
 */
const TREE_CLUMPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.64, 0, 0, 0.36],
  [-0.64, 0, 0, 0.36],
  [0, 0.64, 0, 0.36],
  [0, -0.6, 0, 0.4],
  [0, 0.04, 0.64, 0.36],
  [0, 0.02, -0.64, 0.36],
  [0, 0.1, 0, 0.42],
  [0.3, 0.26, 0.14, 0.22],
  [-0.28, 0.28, -0.12, 0.22],
  [0.12, 0.24, -0.3, 0.22],
  [-0.14, 0.22, 0.28, 0.22],
  [0.28, -0.12, 0.22, 0.22],
  [-0.26, -0.1, -0.2, 0.22],
  [0.04, 0.4, 0.06, 0.18],
];

/**
 * Branch aim as a fraction of the crown. X and Z are horizontal, Y is up
 * from the crown centre. Full uses all three. Mid uses the first two,
 * shorter.
 */
const TREE_BRANCHES: ReadonlyArray<readonly [number, number, number]> = [
  [0.62, 0.18, 0.28],
  [-0.48, 0.34, -0.2],
  [0.1, 0.12, -0.58],
];

/**
 * Mound size as a fraction of the block. The mound sits on the ground.
 * `clumps` is how many leaf balls it uses. Small keeps the ones that
 * set the footprint and the top.
 */
const SHRUB_STAGE = {
  small: { width: 0.4, height: 0.35, clumps: 5 },
  mid: { width: 0.7, height: 0.62, clumps: 9 },
  full: { width: 0.95, height: 0.88, clumps: 13 },
} as const;

/**
 * Leaf balls in mound space. X and Z are fractions of the half-width and
 * half-depth. Y is a fraction of the height above the ground. The last
 * two values are the horizontal and vertical radii in that space. The
 * first four sit on the ground and reach the sides. The fifth reaches
 * the top. Later balls only fill the gaps.
 */
const SHRUB_CLUMPS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0.58, 0.16, 0, 0.42, 0.16],
  [-0.58, 0.16, 0, 0.42, 0.16],
  [0, 0.16, 0.58, 0.42, 0.16],
  [0, 0.16, -0.58, 0.42, 0.16],
  [0, 0.64, 0, 0.32, 0.36],
  [0, 0.28, 0, 0.38, 0.22],
  [0.32, 0.34, 0.22, 0.24, 0.2],
  [-0.3, 0.32, -0.2, 0.24, 0.2],
  [0.18, 0.36, -0.3, 0.22, 0.18],
  [-0.16, 0.3, 0.28, 0.22, 0.18],
  [0.22, 0.22, 0.16, 0.2, 0.16],
  [-0.2, 0.2, -0.14, 0.2, 0.16],
  [0.06, 0.48, 0.08, 0.2, 0.16],
];

/**
 * Keep a known growth stage.
 *
 * @param growth - Stage named by the block.
 * @returns That stage, or full when the value is not one of the three.
 */
function plantGrowth(growth: PlantGrowth): PlantGrowth {
  if (growth === "small" || growth === "mid") {
    return growth;
  }
  return "full";
}

/**
 * Keep a pole count inside 2..16.
 *
 * @param uprights - Count named by the block. A non-finite value means 8.
 * @returns The count the mesh draws.
 */
function uprightCount(uprights: number): number {
  if (!Number.isFinite(uprights)) {
    return UPRIGHTS_DEFAULT;
  }
  return Math.min(16, Math.max(2, Math.round(uprights)));
}

/**
 * Place the uprights so each pole and its outward sprigs stay inside the width.
 *
 * The radius starts near 0.06 and shrinks when the poles would crowd.
 * The reach shrinks only when a sprig would leave the block.
 *
 * @param sx - Block width.
 * @param count - How many poles.
 * @param reach - How far a sprig sticks out from its pole.
 * @returns The radius, the reach that fits, and one centre per pole.
 */
function trellisRow(sx: number, count: number, reach: number): { radius: number; reach: number; xs: number[] } {
  const fitted = Math.min(Math.max(reach, 0.02), sx * 0.46);
  const span = Math.max(sx - 2 * fitted, 0);
  const step = count <= 1 ? span : span / Math.max(count - 1, 1);
  const radius = Math.min(POLE_RADIUS, Math.max(step * 0.22, 0.004));
  const xs: number[] = [];
  for (let index = 0; index < count; index += 1) {
    xs.push(count === 1 ? 0 : -sx / 2 + fitted + (span * index) / Math.max(count - 1, 1));
  }
  return { radius, reach: fitted, xs };
}

/**
 * Add one tapered upright as a single closed shell.
 *
 * Six sides put a vertex on +Z and on -Z. The top is narrower than the base.
 *
 * @param builder - Mesh being filled.
 * @param x - Centre on x.
 * @param y0 - Bottom, on the ground of the size box.
 * @param y1 - Top of the size box.
 * @param radius - Radius at the ground. A non-positive value adds nothing.
 */
function addUpright(builder: Builder, x: number, y0: number, y1: number, radius: number): void {
  if (radius <= 1e-5 || y1 - y0 <= 1e-5) {
    return;
  }
  const sides = 6;
  const topRadius = radius * POLE_TAPER;
  const ring = (y: number, ringRadius: number): Vec3[] => {
    const points: Vec3[] = [];
    for (let index = 0; index < sides; index += 1) {
      const theta = (2 * Math.PI * index) / sides;
      points.push([x + Math.sin(theta) * ringRadius, y, Math.cos(theta) * ringRadius]);
    }
    return points;
  };
  const start = ring(y0, radius);
  const finish = ring(y1, topRadius);
  const vertices: Vec3[] = [...start, ...finish, [x, y0, 0], [x, y1, 0]];
  const bottomCenter = sides * 2;
  const topCenter = bottomCenter + 1;
  const faces: [number, number, number][] = [];
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    faces.push([index, next, sides + next]);
    faces.push([index, sides + next, sides + index]);
    faces.push([bottomCenter, next, index]);
    faces.push([topCenter, sides + index, sides + next]);
  }
  builder.addShell(vertices, faces, [x, (y0 + y1) / 2, 0]);
}

/**
 * Add one sprig growing out from a pole.
 *
 * The sprig is a closed lump, so it reads from the yard camera and not
 * only edge-on. Its highest vertex is the top, so a stack can end on an
 * exact height. Depth stays inside `reach`. `spreadNeg` and `spreadPos`
 * push the wider part of the sprig further along x, toward a neighbour.
 *
 * @param builder - Mesh being filled.
 * @param x - Pole centre on x.
 * @param yTip - Height of the top.
 * @param sprigH - How far the sprig hangs below the top.
 * @param dirX - Horizontal aim on x. Together with `dirZ` this is a unit direction.
 * @param dirZ - Horizontal aim on z.
 * @param reach - How far the outer point sits from the pole before the sideways lean.
 * @param spreadNeg - Extra reach toward -x. Zero keeps that side on the clump.
 * @param spreadPos - Extra reach toward +x. Zero keeps that side on the clump.
 */
function addSprig(
  builder: Builder,
  x: number,
  yTip: number,
  sprigH: number,
  dirX: number,
  dirZ: number,
  reach: number,
  spreadNeg = 0,
  spreadPos = 0,
): void {
  if (sprigH <= 1e-5 || reach <= 1e-5) {
    return;
  }
  const sideX = -dirZ;
  const sideZ = dirX;
  const point = (along: number, across: number, y: number): Vec3 => {
    const dx = dirX * reach * along + sideX * reach * across;
    const dz = dirZ * reach * along + sideZ * reach * across;
    const extra = dx > 0 ? spreadPos : spreadNeg;
    const gain = Math.min(Math.abs(dx) / (reach * 0.4), 1);
    const shift = dx === 0 || extra <= 0 ? 0 : Math.sign(dx) * extra * gain;
    return [x + dx + shift, y, dz];
  };
  const top = point(0.42, 0, yTip);
  const out = point(1, 0, yTip - sprigH * 0.42);
  const base = point(0.06, 0, yTip - sprigH);
  const left = point(0.38, 0.4, yTip - sprigH * 0.5);
  const right = point(0.38, -0.4, yTip - sprigH * 0.5);
  const inn: Vec3 = [x, yTip - sprigH * 0.48, 0];
  const equator = [2, 3, 4, 5];
  const faces: [number, number, number][] = [];
  for (let index = 0; index < equator.length; index += 1) {
    const current = equator[index] ?? 2;
    const next = equator[(index + 1) % equator.length] ?? 2;
    faces.push([0, current, next]);
    faces.push([1, next, current]);
  }
  builder.addShell(
    [top, base, out, left, inn, right],
    faces,
    point(0.4, 0, yTip - sprigH * 0.48),
  );
}

/**
 * Slim uprights with a vine that climbs from the ground.
 *
 * The poles run the full height and taper toward the top. There are no
 * rails. The row stays shallow and does not follow the block depth.
 * Growth changes how high the sprigs reach. Each sprig is about half a
 * yard unit deep. Higher sprigs lean a little further sideways into the
 * gaps, and only toward a neighbouring pole, so a full vine spreads more
 * than a small one.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param growth - How far the vine has climbed.
 * @param uprights - How many poles. A value outside 2..16 snaps back into range.
 * @returns A custom mesh with a wood run and a leaf run.
 */
function buildTrellis(sx: number, sy: number, growth: PlantGrowth, uprights = UPRIGHTS_DEFAULT): BodyPlan {
  const stage = plantGrowth(growth);
  const count = uprightCount(uprights);
  const y0 = -sy / 2;
  const y1 = sy / 2;
  const row = trellisRow(sx, count, SPRIG_REACH[stage]);
  const builder = new Builder();
  builder.part("wood");
  for (const x of row.xs) {
    addUpright(builder, x, y0, y1, row.radius);
  }
  builder.part("leaf");
  const cover = VINE_CLIMB[stage] * sy;
  const topY = y0 + cover;
  const sprigH = Math.min(SPRIG_HEIGHT, cover);
  const levels = Math.min(LEVEL_CAP, Math.max(1, Math.ceil(cover / LEVEL_PITCH)));
  const firstTip = Math.min(y0 + sprigH, topY);
  for (let index = 0; index < row.xs.length; index += 1) {
    const x = row.xs[index] ?? 0;
    const openToward = (neighbor: number | undefined): number => {
      if (neighbor === undefined) {
        return 0;
      }
      return Math.max(Math.abs(neighbor - x) * 0.5 - row.reach, 0);
    };
    const openNeg = openToward(index > 0 ? row.xs[index - 1] : undefined);
    const openPos = openToward(index + 1 < row.xs.length ? row.xs[index + 1] : undefined);
    for (let level = 0; level < levels; level += 1) {
      const tipY = levels === 1 ? topY : firstTip + ((topY - firstTip) * level) / (levels - 1);
      const risen = sy > 1e-5 ? Math.max(tipY - y0, 0) / sy : 0;
      const lean = GAP_SPREAD * (risen / VINE_CLIMB.full);
      for (let leaf = 0; leaf < 3; leaf += 1) {
        const angle = (leaf * 2 * Math.PI) / 3 + level * 0.55;
        addSprig(
          builder,
          x,
          tipY,
          sprigH,
          Math.sin(angle),
          -Math.cos(angle),
          row.reach,
          Math.min(openNeg, lean),
          Math.min(openPos, lean),
        );
      }
    }
  }
  return { mode: "custom", ...builder.build() };
}

/**
 * Trunk and canopy inside the size box.
 *
 * The canopy width follows the block width and depth. Its height and its
 * top follow the block height. The crown is separate faceted balls, not
 * one shell, so each clump reads as leaves. Small is a few of those balls
 * on a slim trunk. Mid adds more balls and two short branches. Full fills
 * the crown and carries three branches up into it. Trunk thickness follows
 * the shorter ground side, then the growth stage, and stays inside the canopy.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @param growth - Sapling, mid, or full canopy.
 * @returns A custom mesh with a wood run and a leaf run.
 */
function buildTree(sx: number, sy: number, sz: number, growth: PlantGrowth): BodyPlan {
  const stage = TREE_STAGE[plantGrowth(growth)];
  const builder = new Builder();
  const y0 = -sy / 2;
  const canopyW = stage.width * sx;
  const canopyD = stage.width * sz;
  const canopyH = stage.canopy * sy;
  const top = y0 + stage.top * sy;
  const canopyY = top - canopyH / 2;
  const foot = Math.min(sx, sz);
  const fullTrunk = Math.min(Math.max(0.18 * foot, 0.1), 0.22 * foot);
  const trunk = Math.min(fullTrunk * stage.trunk, canopyW * 0.45, canopyD * 0.45);
  const trunkH = Math.max(canopyY - y0, 0);
  const rx = canopyW / 2;
  const ry = canopyH / 2;
  const rz = canopyD / 2;
  builder.part("wood");
  const baseR = trunk / 2;
  const topR = Math.max(baseR * 0.55, 0.02);
  const crownBase = canopyY - ry;
  const forkLift = stage.branches >= 3 ? 0.42 : stage.branches > 0 ? 0.22 : 0.08;
  const trunkTop = Math.min(canopyY, Math.max(crownBase + ry * forkLift, y0 + baseR * 2));
  if (trunkH > 1e-4 && baseR > 1e-4 && trunkTop - y0 > 1e-4) {
    addRod(builder, [0, y0, 0], [0, trunkTop, 0], baseR, topR, 6);
    addTreeBranches(builder, stage.branches, trunkTop, canopyY, rx, ry, rz, topR);
  }
  builder.part("leaf");
  for (const clump of TREE_CLUMPS.slice(0, stage.clumps)) {
    addIcosahedron(
      builder,
      [rx * clump[0], canopyY + ry * clump[1], rz * clump[2]],
      [rx * clump[3], ry * clump[3], rz * clump[3]],
    );
  }
  return { mode: "custom", ...builder.build() };
}

/**
 * Add the limbs for one growth stage.
 *
 * They leave the top of the trunk and rise into the crown. Full reaches
 * further than mid. Small adds nothing. Tips stay below the top of the crown.
 *
 * @param builder - Mesh being filled.
 * @param count - How many branches. Zero skips them.
 * @param forkY - Height where the trunk ends and the branches start.
 * @param canopyY - Crown centre.
 * @param rx - Half the crown width.
 * @param ry - Half the crown height.
 * @param rz - Half the crown depth.
 * @param topR - Trunk radius at the fork.
 */
function addTreeBranches(
  builder: Builder,
  count: number,
  forkY: number,
  canopyY: number,
  rx: number,
  ry: number,
  rz: number,
  topR: number,
): void {
  if (count <= 0) {
    return;
  }
  const grown = count >= 3;
  const startR = Math.min(Math.max(topR * 0.62, 0.025), 0.08) * (grown ? 1 : 0.7);
  const endR = Math.max(startR * 0.42, 0.015);
  const reach = grown ? 0.55 : 0.4;
  const rise = grown ? 0.7 : 0.4;
  for (const spec of TREE_BRANCHES.slice(0, count)) {
    const endY = Math.min(forkY + ry * rise, canopyY + ry * 0.45);
    addRod(
      builder,
      [0, forkY, 0],
      [spec[0] * rx * reach, Math.max(endY, forkY + 0.08), spec[2] * rz * reach],
      startR,
      endR,
      5,
    );
  }
}

/** Faces of a regular icosahedron, in the same order as {@link ICOSAHEDRON}. */
const ICOSAHEDRON_FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

/**
 * Unit icosahedron corners, already divided so each axis reaches 1.
 *
 * The raw corners use the golden ratio. Dividing by it puts a corner on
 * each face of the box from -1 to 1.
 */
const ICOSAHEDRON: ReadonlyArray<readonly [number, number, number]> = (() => {
  const phi = (1 + Math.sqrt(5)) / 2;
  const raw: ReadonlyArray<readonly [number, number, number]> = [
    [-1, phi, 0],
    [1, phi, 0],
    [-1, -phi, 0],
    [1, -phi, 0],
    [0, -1, phi],
    [0, 1, phi],
    [0, -1, -phi],
    [0, 1, -phi],
    [phi, 0, -1],
    [phi, 0, 1],
    [-phi, 0, -1],
    [-phi, 0, 1],
  ];
  return raw.map((corner) => [corner[0] / phi, corner[1] / phi, corner[2] / phi] as const);
})();

/**
 * Add one faceted leaf ball.
 *
 * An icosahedron keeps big flat faces, so a cluster reads as leaves
 * rather than one smooth crown. Scaling is elliptical. A non-positive
 * axis adds nothing.
 *
 * @param builder - Mesh being filled.
 * @param center - Ball centre.
 * @param radius - Half-axes, x then y then z.
 */
function addIcosahedron(builder: Builder, center: Vec3, radius: Vec3): void {
  if (radius[0] <= 1e-5 || radius[1] <= 1e-5 || radius[2] <= 1e-5) {
    return;
  }
  const vertices: Vec3[] = ICOSAHEDRON.map((corner) => [
    center[0] + corner[0] * radius[0],
    center[1] + corner[1] * radius[1],
    center[2] + corner[2] * radius[2],
  ]);
  builder.addShell(vertices, ICOSAHEDRON_FACES, center);
}

/**
 * Low mound on the ground, with a short stem inside it.
 *
 * The mound's width follows the block width and depth. Its height follows
 * the block height. The leaves are the same faceted balls as a tree crown,
 * set low so the mound is widest at the ground. Small uses a few balls.
 * Mid and full add more. The stem stays inside the mound.
 *
 * @param sx - Width.
 * @param sy - Height.
 * @param sz - Depth.
 * @param growth - Small, mid, or full mound.
 * @returns A custom mesh with a wood run and a leaf run.
 */
function buildShrub(sx: number, sy: number, sz: number, growth: PlantGrowth): BodyPlan {
  const stage = SHRUB_STAGE[plantGrowth(growth)];
  const builder = new Builder();
  const y0 = -sy / 2;
  const width = stage.width * sx;
  const depth = stage.width * sz;
  const height = stage.height * sy;
  const stemH = height * 0.28;
  const stemR = Math.min(width, depth) * 0.06;
  const rx = width / 2;
  const rz = depth / 2;
  builder.part("wood");
  if (stemH > 1e-4 && stemR > 1e-4) {
    addRod(builder, [0, y0, 0], [0, y0 + stemH, 0], stemR * 1.2, stemR * 0.65, 6);
  }
  builder.part("leaf");
  for (const clump of SHRUB_CLUMPS.slice(0, stage.clumps)) {
    addIcosahedron(
      builder,
      [rx * clump[0], y0 + height * clump[1], rz * clump[2]],
      [rx * clump[3], height * clump[4], rz * clump[3]],
    );
  }
  return { mode: "custom", ...builder.build() };
}
