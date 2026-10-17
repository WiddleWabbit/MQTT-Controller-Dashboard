import type { BlockShape, SurfaceProfile } from "./types";
import { FENCE_PITCH, FENCE_RIB, SHEET_THICKNESS, profileOffset } from "./profile";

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
 * scales that mesh by the block size. A fence is a thin sheet across the
 * width and height, centred in the depth. Grooves keep the solid and cut
 * every vertical face. Cross cuts a grid on each face. A rounded cylinder
 * stays inside its size box.
 *
 * @param shape - Rectangle, cylinder, or rounded cylinder.
 * @param size - Edge lengths in yard units.
 * @param profile - Surface treatment. A sheet ignores the solid shape.
 * @returns A plan the scene can turn into a mesh.
 */
export function buildBody(shape: BlockShape, size: [number, number, number], profile: SurfaceProfile): BodyPlan {
  const [sx, sy, sz] = size;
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
 * cylinder is an open tube the scene scales. A fence stays a sheet.
 * Grooves and a cross drop their cuts for this view so the water can be seen.
 *
 * @param shape - Solid named on the block.
 * @param size - Edge lengths.
 * @param profile - Surface treatment.
 * @returns A plan with no top cap.
 */
export function openVessel(shape: BlockShape, size: [number, number, number], profile: SurfaceProfile): BodyPlan {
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
 * Cut a box on every face that the profile owns.
 *
 * Grooves indent the four vertical faces and leave the top and bottom
 * flat, with edges that meet the cuts. Cross also cuts a grid on the
 * top and the bottom. A point moves only when it sits on a face, so a
 * shared edge is the same point from both sides.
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
  const limitY = sy * 0.45;
  const limitZ = sz * 0.45;
  const builder = new Builder();
  const place = (x: number, y: number, z: number): Vec3 => {
    let px = x;
    let py = y;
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
    if (profile.kind === "cross" && (Math.abs(y + sy / 2) < eps || Math.abs(y - sy / 2) < eps)) {
      const cut = Math.min(faceCut(profile, x + sx / 2, z + sz / 2), limitY);
      py += y < 0 ? cut : -cut;
    }
    return [px, py, pz];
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
      const cut = indent(theta * mean, ring.y);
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
      builder.addQuad(
        [
          [0, -sy / 2, 0],
          b1,
          b0,
          b0,
        ],
        [0, -1, 0],
      );
      builder.addQuad(
        [
          [0, sy / 2, 0],
          t0,
          t1,
          t1,
        ],
        [0, 1, 0],
      );
    }
  }
  return { mode: "custom", ...builder.build() };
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
