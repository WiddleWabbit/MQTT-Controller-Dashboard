import type { BlockShape, SurfaceProfile } from "./types";
import { FENCE_PITCH, FENCE_RIB, SHEET_THICKNESS, profileOffset } from "./profile";

/**
 * Whether this solid is a finished body.
 *
 * A finished body is drawn as its own mesh and keeps a flat face.
 * The pump, the garden bed, the pot, and a thin-pot set are finished bodies.
 *
 * @param shape - Solid named on the block.
 * @returns True for a pump, a garden bed, a pot, or a thin-pot set.
 */
export function isFinishedShape(shape: BlockShape): boolean {
  return shape === "pump" || shape === "garden-bed" || shape === "pot" || shape === "thin-pots";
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

/** How a block asks the scene to draw its body. */
export type BodyPlan =
  | { mode: "box" }
  | { mode: "cylinder" }
  | { mode: "cylinder-open" }
  | { mode: "custom"; positions: Float32Array; normals: Float32Array; indices: Uint32Array };

type Vec3 = [number, number, number];

/**
 * Build the body of one block in local space, centred on the origin.
 *
 * A flat rectangle and a flat cylinder name a shared mesh. The scene
 * scales that mesh by the block size. A pump, a garden bed, a pot, and a
 * thin-pot set are finished bodies already sized to the block, and each
 * ignores the surface. A thin-pot set is a grid of shallow trays on the
 * front face, sized from the width. A fence is a thin sheet across the width and height, centred in the depth.
 * Grooves keep the solid and cut every vertical face. Cross cuts a grid on
 * each vertical face. The top and bottom stay free of grooves along them,
 * though a side cut may notch their edges. A rounded cap stays smooth.
 * A rounded cylinder stays inside its size box.
 *
 * @param shape - Rectangle, cylinder, rounded cylinder, pump, garden bed, pot, or thin-pot set.
 * @param size - Edge lengths in yard units.
 * @param profile - Surface treatment. A sheet ignores the solid shape. A finished body ignores the treatment.
 * @param grid - Tray counts for a thin-pot set. Other shapes ignore it.
 * @returns A plan the scene can turn into a mesh.
 */
export function buildBody(
  shape: BlockShape,
  size: [number, number, number],
  profile: SurfaceProfile,
  grid: PotGrid = DEFAULT_POT_GRID,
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
 * @returns A plan with no top cap, or the finished body when that is the shape.
 */
export function openVessel(
  shape: BlockShape,
  size: [number, number, number],
  profile: SurfaceProfile,
  grid: PotGrid = DEFAULT_POT_GRID,
): BodyPlan {
  if (isFinishedShape(shape)) {
    return buildBody(shape, size, profile, grid);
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
   * Copy the buffered mesh.
   *
   * @returns Positions, normals, and indices.
   */
  build(): { positions: Float32Array; normals: Float32Array; indices: Uint32Array } {
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      indices: Uint32Array.from(this.indices),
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
