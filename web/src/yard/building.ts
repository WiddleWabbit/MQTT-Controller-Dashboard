import { HOME_VIEW_BACK } from "./frame";
import type { BoxDescriptor, Facing, PlanCorner, RoofKind } from "./types";

/** Wall thickness in yard units. Twice a fence sheet, still a shell. */
export const WALL_THICKNESS = 0.4;

/** Gap kept between a view line and the top of a wall it crosses. */
export const VIEW_GAP = 0.15;

/**
 * How far the camera must turn before the building shell is rebuilt.
 * A close-up along one diagonal stays inside one step.
 */
export const SHELL_VIEW_STEP_DEGREES = 4;

/**
 * A lowered wall stays down until the clearance rises by this much.
 * Orbiting across a grazing line does not flicker the top.
 */
export const HOLD_BAND = 0.3;

/** Roof stored on a building. Rise is yard units above the wall top. */
export interface RoofSpec {
  kind: RoofKind;
  rise: number;
}

/** An axis-aligned rectangle on the ground. */
export interface XZRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** One point the walls and the roof must not cover. */
export interface ViewPoint {
  x: number;
  y: number;
  z: number;
}

/** One wall of the shell, already clipped and already shortened. */
export interface WallSpan {
  id: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  height: number;
}

/** One corner of a roof triangle, in world space. */
export type RoofVertex = [number, number, number];

/** The part of a shell that sits past the lawn. Walls stay at full height. */
export interface BuildingGhost {
  walls: WallSpan[];
  roof: RoofVertex[][];
}

/** The shell the view draws for one building. */
export interface PlannedBuilding {
  id: string;
  /** Bounding box actually drawn. Null when the clip removes the building. */
  footprint: XZRect | null;
  /** Base of the walls. */
  baseY: number;
  walls: WallSpan[];
  /** Empty when the roof would cover the yard. */
  roof: RoofVertex[][];
  /** The part past the lawn, drawn only while editing. Null otherwise. */
  ghost: BuildingGhost | null;
}

/** Fields the planner needs from one building block. */
export interface BuildingInput {
  id: string;
  position: [number, number, number];
  size: [number, number, number];
  facing: Facing;
  roof: RoofSpec;
  extendsYard: boolean;
  /** Omitted means the rectangle of `size`. */
  outline?: readonly PlanCorner[];
  /** Edge indexes with no wall. Omitted means every edge is a wall. */
  open?: readonly number[];
}

/** A mesh the scene can upload. Empty buffers draw nothing. */
export interface ShellMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

type Vec3 = [number, number, number];

/**
 * Lowest top a wall may keep while it is in the way.
 *
 * A tall house and a short shed both leave a readable base.
 *
 * @param wallHeight - Stored wall height in yard units.
 * @returns The sill, never above the wall.
 */
export function sillHeight(wallHeight: number): number {
  return Math.min(0.6, wallHeight * 0.25);
}

/**
 * Bucket for the direction from the look-at point toward the camera.
 *
 * Length is ignored, so a zoom along one diagonal stays in the bucket.
 * Yaw is `atan2(x, z)` and pitch is the elevation of the unit vector.
 * Each is rounded to {@link SHELL_VIEW_STEP_DEGREES}. A zero offset uses
 * the home diagonal. The angles only decide when the shell is planned.
 * The planner still receives the live offset.
 *
 * @param toward - Offset from the look-at point to the camera.
 * @returns A stable bucket id, `yaw:pitch`.
 */
export function shellViewKey(toward: readonly [number, number, number]): string {
  const [x, y, z] = shellDirection(toward);
  const yaw = (Math.atan2(x, z) * 180) / Math.PI;
  const pitch = (Math.asin(Math.min(1, Math.max(-1, y))) * 180) / Math.PI;
  return `${yawBucket(yaw)}:${pitchBucket(pitch)}`;
}

/**
 * Unit offset, or the home diagonal when the offset has no length.
 *
 * @param toward - Offset from the look-at point to the camera.
 * @returns A unit direction.
 */
function shellDirection(toward: readonly [number, number, number]): [number, number, number] {
  const length = Math.hypot(toward[0], toward[1], toward[2]);
  const source = length < 1e-9 ? HOME_VIEW_BACK : toward;
  const scale = length < 1e-9 ? Math.hypot(HOME_VIEW_BACK[0], HOME_VIEW_BACK[1], HOME_VIEW_BACK[2]) : length;
  return [source[0] / scale, source[1] / scale, source[2] / scale];
}

/**
 * Yaw bucket, wrapped so the two names of a half turn meet.
 *
 * @param degrees - `atan2(x, z)` in degrees.
 * @returns The bucket index.
 */
function yawBucket(degrees: number): number {
  const cycle = Math.round(360 / SHELL_VIEW_STEP_DEGREES);
  let bucket = Math.round(degrees / SHELL_VIEW_STEP_DEGREES) % cycle;
  if (bucket < 0) {
    bucket += cycle;
  }
  return bucket;
}

/**
 * Pitch bucket. Elevation stays inside a half turn, so it does not wrap.
 *
 * @param degrees - Elevation of the unit offset.
 * @returns The bucket index.
 */
function pitchBucket(degrees: number): number {
  return Math.round(degrees / SHELL_VIEW_STEP_DEGREES);
}

/**
 * Keep a lowered top until the clearance has risen clear of it.
 *
 * @param previous - Height drawn last time. Missing means there is nothing to hold.
 * @param required - Height the view lines ask for now.
 * @returns The height to draw.
 */
export function holdHeight(previous: number | undefined, required: number): number {
  if (previous === undefined) {
    return required;
  }
  if (required > previous && required < previous + HOLD_BAND) {
    return previous;
  }
  return required;
}

/**
 * World footprint of one block after its quarter turn.
 *
 * The turn is about the centre. Facing 90 swaps the ground edges.
 *
 * @param position - Minimum corner before the turn.
 * @param size - Edge lengths. Y is ignored.
 * @param facing - Quarter turn about +Y.
 * @returns The axis-aligned ground rectangle.
 */
export function worldFootprint(
  position: readonly [number, number, number],
  size: readonly [number, number, number],
  facing: Facing,
): XZRect {
  const centerX = position[0] + size[0] / 2;
  const centerZ = position[2] + size[2] / 2;
  const swapped = facing === 90 || facing === 270;
  const halfX = (swapped ? size[2] : size[0]) / 2;
  const halfZ = (swapped ? size[0] : size[2]) / 2;
  return {
    minX: centerX - halfX,
    maxX: centerX + halfX,
    minZ: centerZ - halfZ,
    maxZ: centerZ + halfZ,
  };
}

/**
 * Ground rectangle the home pose already frames.
 *
 * @param ground - Width, depth, and centre from `groundSize`.
 * @returns The lawn edges.
 */
export function lawnRect(ground: { width: number; depth: number; centerX: number; centerZ: number }): XZRect {
  return {
    minX: ground.centerX - ground.width / 2,
    maxX: ground.centerX + ground.width / 2,
    minZ: ground.centerZ - ground.depth / 2,
    maxZ: ground.centerZ + ground.depth / 2,
  };
}

/**
 * Intersection of two ground rectangles.
 *
 * @param left - First rectangle.
 * @param right - Second rectangle.
 * @returns The overlap, or null when the rectangles miss.
 */
export function intersectRect(left: XZRect, right: XZRect): XZRect | null {
  const minX = Math.max(left.minX, right.minX);
  const maxX = Math.min(left.maxX, right.maxX);
  const minZ = Math.max(left.minZ, right.minZ);
  const maxZ = Math.min(left.maxZ, right.maxZ);
  if (maxX - minX < 1e-6 || maxZ - minZ < 1e-6) {
    return null;
  }
  return { minX, maxX, minZ, maxZ };
}

/**
 * Ground union of every block that is not a building.
 *
 * Plants and decor count, so the yard edge includes the path. A yard
 * with only buildings has no content rectangle.
 *
 * @param blocks - Boxes in the layout.
 * @returns The union, or null when nothing but buildings is placed.
 */
export function contentRect(blocks: readonly BoxDescriptor[]): XZRect | null {
  let rect: XZRect | null = null;
  for (const block of blocks) {
    if (block.type === "building") {
      continue;
    }
    const next = worldFootprint(block.position, block.size, block.facing);
    rect = rect === null ? next : unionRect(rect, next);
  }
  return rect;
}

/**
 * Points the shell must leave visible.
 *
 * The four ground corners of the content rectangle keep the yard readable.
 * Tanks, zones, pumps, and controllers also keep their top corners.
 * A plant does not pull a wall down. A yard that is only a building
 * protects nothing, so the shell stays at full height.
 *
 * @param blocks - Boxes in the layout.
 * @param content - Union of the non-building footprints. Null when there are none.
 * @returns Points in world space.
 */
export function viewPoints(blocks: readonly BoxDescriptor[], content: XZRect | null): ViewPoint[] {
  const points: ViewPoint[] = [];
  if (content !== null) {
    points.push(
      { x: content.minX, y: 0, z: content.minZ },
      { x: content.maxX, y: 0, z: content.minZ },
      { x: content.maxX, y: 0, z: content.maxZ },
      { x: content.minX, y: 0, z: content.maxZ },
    );
  }
  for (const block of blocks) {
    if (block.type !== "tank" && block.type !== "zone" && block.type !== "pump" && block.type !== "controller") {
      continue;
    }
    const foot = worldFootprint(block.position, block.size, block.facing);
    const top = block.position[1] + block.size[1];
    points.push(
      { x: foot.minX, y: top, z: foot.minZ },
      { x: foot.maxX, y: top, z: foot.minZ },
      { x: foot.maxX, y: top, z: foot.maxZ },
      { x: foot.minX, y: top, z: foot.maxZ },
    );
  }
  return points;
}

/**
 * World height of the roof surface over one ground point.
 *
 * A shed is low on the front edge, which is local −Z, and high on the back.
 * A gable ridge runs across the front, through the middle of the plan.
 * The height follows the original plan, including over a clipped piece.
 *
 * @param building - Plan, wall height, facing, and roof.
 * @param x - World X.
 * @param z - World Z.
 * @returns Roof height in world Y.
 */
export function roofHeight(building: BuildingInput, x: number, z: number): number {
  const [px, py, pz] = building.position;
  const [sx, sy, sz] = building.size;
  const local = worldToLocal(building.facing, px + sx / 2, pz + sz / 2, x, z);
  const halfZ = sz / 2;
  const lz = Math.min(halfZ, Math.max(-halfZ, local.z));
  const plate = py + sy;
  if (building.roof.kind === "shed") {
    return plate + (building.roof.rise * (lz + halfZ)) / sz;
  }
  return plate + building.roof.rise * (1 - Math.abs(lz) / halfZ);
}

/**
 * Read the planner fields off one layout box.
 *
 * @param block - A box from the layout. A block that is not a building,
 *   or a building with no roof, is not a shell.
 * @returns The planner input, or null when the box is not a building.
 */
export function buildingInput(block: BoxDescriptor): BuildingInput | null {
  if (block.type !== "building" || block.roof === undefined) {
    return null;
  }
  return {
    id: block.id,
    position: block.position,
    size: block.size,
    facing: block.facing,
    roof: block.roof,
    extendsYard: block.extendsYard === true,
    ...(block.outline === undefined ? {} : { outline: block.outline }),
    ...(block.open === undefined ? {} : { open: block.open }),
  };
}

/**
 * Clip one building and decide which walls and whether the roof are drawn.
 *
 * Extend keeps the whole plan. Otherwise each real side stops at the lawn,
 * and the cut stays open. A wall drops to just under each view line that
 * meets it, and no lower than the sill, and every solid wall then shares
 * that lowest top. The roof is omitted when the plan
 * stands between a protected point and the camera, even if the line clears
 * the ridge. A ray through a notch does not count. `previous` holds the last
 * drawn tops so a small rise does not restore a wall.
 *
 * @param building - The stored plan.
 * @param lawn - Lawn the home pose frames. Ignored when the building extends the yard.
 * @param towardCamera - Direction from the look-at point toward the camera. It is normalised here.
 * @param protectedPoints - Points that stay visible.
 * @param previous - Last drawn height by `${id}:${wall id}`.
 * @param editing - When true, the part past the lawn is returned as a ghost.
 * @returns The solid shell and, while editing, the ghost.
 */
export function planBuilding(
  building: BuildingInput,
  lawn: XZRect,
  towardCamera: readonly [number, number, number],
  protectedPoints: readonly ViewPoint[],
  previous: ReadonlyMap<string, number>,
  editing: boolean,
): PlannedBuilding {
  const full = worldFootprint(building.position, building.size, building.facing);
  const footprint = building.extendsYard ? full : intersectRect(full, lawn);
  const baseY = building.position[1];
  const fullHeight = building.size[1];
  const toward = normalise(towardCamera);
  const polygon = worldOutline(building);
  const blocksView = roofBlocks(toward, protectedPoints, polygon);
  const region = building.extendsYard ? null : lawn;
  const clipped = footprint === null ? [] : solidSpans(building, region, fullHeight);
  const walls = shorten(building, clipped, baseY, fullHeight, toward, protectedPoints, previous);
  const roof = footprint !== null && !blocksView ? roofOver(building, region) : [];
  const ghost = ghostOf(building, full, footprint, lawn, fullHeight, editing, blocksView);
  return { id: building.id, footprint, baseY, walls, roof, ghost };
}

/**
 * Write the drawn wall tops back into the hold map.
 *
 * Keys that this building no longer draws are dropped. Other buildings stay.
 *
 * @param planned - Shell just planned.
 * @param held - Map updated in place.
 */
export function rememberHeights(planned: PlannedBuilding, held: Map<string, number>): void {
  const prefix = `${planned.id}:`;
  for (const key of [...held.keys()]) {
    if (key.startsWith(prefix)) {
      held.delete(key);
    }
  }
  for (const wall of planned.walls) {
    held.set(`${planned.id}:${wall.id}`, wall.height);
  }
}

/**
 * Turn walls and roof triangles into one indexed mesh.
 *
 * Walls are vertical boxes of {@link WALL_THICKNESS}, open at the bottom.
 * Vertices are in world space.
 *
 * @param walls - Spans to extrude.
 * @param roof - Roof triangles. Empty draws no roof.
 * @param baseY - Bottom of the walls.
 * @returns Positions, normals, and indexes. All three are empty when nothing is drawn.
 */
export function shellGeometry(
  walls: readonly WallSpan[],
  roof: readonly (readonly RoofVertex[])[],
  baseY: number,
): ShellMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const wall of walls) {
    pushWall(positions, normals, indices, wall, baseY);
  }
  for (const triangle of roof) {
    pushTriangle(positions, normals, indices, triangle);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
  };
}

/**
 * One shared top for the shell, low enough to clear every view line.
 *
 * Each wall finds the lowest line that meets it, and no lower than the sill.
 * The shell then uses the lowest of those tops, so one tall side does not
 * stay up beside a short one. A side the lines miss would stay full, and
 * still comes down with the others.
 *
 * @param building - Plan that owns the walls. Its id keys the hold map.
 * @param walls - Spans at full height.
 * @param baseY - Bottom of the walls.
 * @param fullHeight - Stored wall height.
 * @param toward - Unit direction toward the camera.
 * @param points - Protected points.
 * @param previous - Last drawn heights.
 * @returns The walls, each at the shared height.
 */
function shorten(
  building: BuildingInput,
  walls: WallSpan[],
  baseY: number,
  fullHeight: number,
  toward: Vec3 | null,
  points: readonly ViewPoint[],
  previous: ReadonlyMap<string, number>,
): WallSpan[] {
  const wallHeights = walls.map((wall) => holdHeight(previous.get(`${building.id}:${wall.id}`), spanLimit(wall, baseY, fullHeight, toward, points)));
  const lowest = wallHeights.reduce((min, height) => Math.min(min, height), fullHeight);
  return walls.map((wall) => ({ ...wall, height: lowest }));
}

/**
 * The part of the real sides that sits past the lawn.
 *
 * An edge made by the cut is not a wall. Open edges are absent. The roof
 * covers those same outside pieces, and a notch stays open.
 *
 * @param building - Stored plan.
 * @param full - Bounding box of the plan.
 * @param footprint - Part of that box on the lawn. Null when the box misses.
 * @param lawn - Lawn rectangle.
 * @param fullHeight - Stored wall height.
 * @param editing - When false, nothing past the lawn is drawn.
 * @param omitRoof - When true, the ghost has no roof.
 * @returns The ghost, or null when there is nothing past the lawn.
 */
function ghostOf(
  building: BuildingInput,
  full: XZRect,
  footprint: XZRect | null,
  lawn: XZRect,
  fullHeight: number,
  editing: boolean,
  omitRoof: boolean,
): BuildingGhost | null {
  if (!editing || (footprint !== null && sameRect(full, footprint))) {
    return null;
  }
  const region = footprint === null ? null : lawn;
  const walls = outsideSpans(building, region, fullHeight).map((wall, index) => ({ ...wall, id: `ghost-${index}-${wall.id}` }));
  const roof = omitRoof ? [] : roofOutside(building, region);
  if (walls.length === 0 && roof.length === 0) {
    return null;
  }
  return { walls, roof };
}

/**
 * Whether the plan stands between the yard and the camera.
 *
 * A protected point counts when its view line crosses the outline on the
 * ground. The line counts even when it clears the ridge. A ray through a
 * notch does not. A near-vertical view counts a point that already sits
 * inside the outline.
 *
 * @param toward - Unit direction toward the camera, or null when it has no length.
 * @param points - Points that stay visible.
 * @param plan - The stored outline in world space, before the lawn clip.
 * @returns True when the roof should be left off.
 */
function roofBlocks(toward: Vec3 | null, points: readonly ViewPoint[], plan: readonly PlanCorner[]): boolean {
  if (toward === null) {
    return false;
  }
  return points.some((point) => viewCrossesPlan(plan, toward, point));
}

/**
 * Whether one view line crosses an outline on the way to the camera.
 *
 * @param plan - Outline on the ground.
 * @param toward - Unit direction toward the camera.
 * @param point - Start of the line.
 * @returns True when the ground track meets the outline ahead of the point.
 */
function viewCrossesPlan(plan: readonly PlanCorner[], toward: Vec3, point: ViewPoint): boolean {
  const vx = toward[0];
  const vz = toward[2];
  if (Math.hypot(vx, vz) < 1e-4) {
    return pointInside(plan, point.x, point.z);
  }
  if (pointInside(plan, point.x, point.z)) {
    return true;
  }
  for (let index = 0; index < plan.length; index += 1) {
    const start = plan[index];
    const end = plan[(index + 1) % plan.length];
    if (start === undefined || end === undefined) {
      continue;
    }
    if (rayHitsSegment(point.x, point.z, vx, vz, start, end)) {
      return true;
    }
  }
  return false;
}

function roofTriangles(building: BuildingInput, rect: XZRect): RoofVertex[][] {
  const [px, , pz] = building.position;
  const [sx, , sz] = building.size;
  const centerX = px + sx / 2;
  const centerZ = pz + sz / 2;
  const splitZ = building.facing === 0 || building.facing === 180;
  const splitAt = splitZ ? centerZ : centerX;
  const ridgeCrosses =
    building.roof.kind === "gable" && (splitZ ? rect.minZ < splitAt - 1e-6 && rect.maxZ > splitAt + 1e-6 : rect.minX < splitAt - 1e-6 && rect.maxX > splitAt + 1e-6);
  if (!ridgeCrosses) {
    return quad(building, rect);
  }
  if (splitZ) {
    return [...quad(building, { ...rect, maxZ: splitAt }), ...quad(building, { ...rect, minZ: splitAt })];
  }
  return [...quad(building, { ...rect, maxX: splitAt }), ...quad(building, { ...rect, minX: splitAt })];
}

function quad(building: BuildingInput, rect: XZRect): RoofVertex[][] {
  const corner = (x: number, z: number): RoofVertex => [x, roofHeight(building, x, z), z];
  const a = corner(rect.minX, rect.minZ);
  const b = corner(rect.minX, rect.maxZ);
  const c = corner(rect.maxX, rect.maxZ);
  const d = corner(rect.maxX, rect.minZ);
  return [
    [a, b, c],
    [a, c, d],
  ];
}

function rayWallY(point: ViewPoint, toward: Vec3, wall: WallSpan): number | null {
  const vx = toward[0];
  const vz = toward[2];
  if (Math.hypot(vx, vz) < 1e-6) {
    return null;
  }
  const sx = wall.x1 - wall.x0;
  const sz = wall.z1 - wall.z0;
  const denom = vx * sz - vz * sx;
  if (Math.abs(denom) < 1e-9) {
    return null;
  }
  const qx = wall.x0 - point.x;
  const qz = wall.z0 - point.z;
  const t = (qx * sz - qz * sx) / denom;
  const s = (qx * vz - qz * vx) / denom;
  if (t <= 1e-4 || s < -1e-4 || s > 1 + 1e-4) {
    return null;
  }
  return point.y + t * toward[1];
}

function pushWall(positions: number[], normals: number[], indices: number[], wall: WallSpan, baseY: number): void {
  const dx = wall.x1 - wall.x0;
  const dz = wall.z1 - wall.z0;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6 || wall.height <= 0) {
    return;
  }
  const nx = -dz / length;
  const nz = dx / length;
  const half = WALL_THICKNESS / 2;
  const hx = nx * half;
  const hz = nz * half;
  const y0 = baseY;
  const y1 = baseY + wall.height;
  const b0: Vec3 = [wall.x0 + hx, y0, wall.z0 + hz];
  const b1: Vec3 = [wall.x1 + hx, y0, wall.z1 + hz];
  const b2: Vec3 = [wall.x1 - hx, y0, wall.z1 - hz];
  const b3: Vec3 = [wall.x0 - hx, y0, wall.z0 - hz];
  const t0: Vec3 = [b0[0], y1, b0[2]];
  const t1: Vec3 = [b1[0], y1, b1[2]];
  const t2: Vec3 = [b2[0], y1, b2[2]];
  const t3: Vec3 = [b3[0], y1, b3[2]];
  pushQuad(positions, normals, indices, [b0, b1, t1, t0]);
  pushQuad(positions, normals, indices, [b1, b2, t2, t1]);
  pushQuad(positions, normals, indices, [b2, b3, t3, t2]);
  pushQuad(positions, normals, indices, [b3, b0, t0, t3]);
  pushQuad(positions, normals, indices, [t0, t1, t2, t3]);
}

function pushQuad(positions: number[], normals: number[], indices: number[], corners: readonly [Vec3, Vec3, Vec3, Vec3]): void {
  const normal = faceNormal(corners[0], corners[1], corners[2]);
  const start = positions.length / 3;
  for (const corner of corners) {
    positions.push(corner[0], corner[1], corner[2]);
    normals.push(normal[0], normal[1], normal[2]);
  }
  indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
}

function pushTriangle(positions: number[], normals: number[], indices: number[], corners: readonly RoofVertex[]): void {
  if (corners.length !== 3) {
    return;
  }
  const [a, b, c] = corners as [RoofVertex, RoofVertex, RoofVertex];
  let normal = faceNormal(a, b, c);
  let order: [RoofVertex, RoofVertex, RoofVertex] = [a, b, c];
  if (normal[1] < 0) {
    normal = [-normal[0], -normal[1], -normal[2]];
    order = [a, c, b];
  }
  const start = positions.length / 3;
  for (const corner of order) {
    positions.push(corner[0], corner[1], corner[2]);
    normals.push(normal[0], normal[1], normal[2]);
  }
  indices.push(start, start + 1, start + 2);
}

function faceNormal(a: readonly number[], b: readonly number[], c: readonly number[]): Vec3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  return normalise([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]) ?? [0, 1, 0];
}

function outsideRects(full: XZRect, kept: XZRect | null): XZRect[] {
  if (kept === null) {
    return [full];
  }
  const parts: XZRect[] = [];
  if (kept.minX > full.minX + 1e-6) {
    parts.push({ minX: full.minX, maxX: kept.minX, minZ: full.minZ, maxZ: full.maxZ });
  }
  if (kept.maxX < full.maxX - 1e-6) {
    parts.push({ minX: kept.maxX, maxX: full.maxX, minZ: full.minZ, maxZ: full.maxZ });
  }
  if (kept.minZ > full.minZ + 1e-6) {
    parts.push({ minX: kept.minX, maxX: kept.maxX, minZ: full.minZ, maxZ: kept.minZ });
  }
  if (kept.maxZ < full.maxZ - 1e-6) {
    parts.push({ minX: kept.minX, maxX: kept.maxX, minZ: kept.maxZ, maxZ: full.maxZ });
  }
  return parts;
}

function sameRect(left: XZRect, right: XZRect): boolean {
  return (
    Math.abs(left.minX - right.minX) < 1e-6 &&
    Math.abs(left.maxX - right.maxX) < 1e-6 &&
    Math.abs(left.minZ - right.minZ) < 1e-6 &&
    Math.abs(left.maxZ - right.maxZ) < 1e-6
  );
}

function contains(rect: XZRect, x: number, z: number): boolean {
  return x >= rect.minX - 1e-4 && x <= rect.maxX + 1e-4 && z >= rect.minZ - 1e-4 && z <= rect.maxZ + 1e-4;
}

function unionRect(left: XZRect, right: XZRect): XZRect {
  return {
    minX: Math.min(left.minX, right.minX),
    maxX: Math.max(left.maxX, right.maxX),
    minZ: Math.min(left.minZ, right.minZ),
    maxZ: Math.max(left.maxZ, right.maxZ),
  };
}

/** One axis-aligned piece of an outline edge, in world space. */
interface Segment {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** One stored side after the quarter turn. */
interface PlanEdge {
  id: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  open: boolean;
}

/**
 * Local corners of a building.
 *
 * An omitted outline is the rectangle `(0, 0)`, `(width, 0)`, `(width, depth)`,
 * `(0, depth)`. Local Z grows toward the back, which is the high side of a shed.
 *
 * @param width - Local width, `size.x`.
 * @param depth - Local depth, `size.z`.
 * @param outline - Stored corners. Omitted means the rectangle.
 * @returns A copy of the corners the planner and the editor share.
 */
export function outlineCorners(width: number, depth: number, outline: readonly PlanCorner[] | undefined): PlanCorner[] {
  if (outline !== undefined && outline.length >= 4) {
    return outline.map((corner) => ({ x: corner.x, z: corner.z }));
  }
  return [
    { x: 0, z: 0 },
    { x: width, z: 0 },
    { x: width, z: depth },
    { x: 0, z: depth },
  ];
}

/**
 * World ground position of one local plan point.
 *
 * The local origin is the unrotated minimum corner. The turn is about the
 * centre, the same turn {@link worldFootprint} uses. Facing 0 leaves the
 * point at position plus the local offset.
 *
 * @param position - Minimum corner before the turn.
 * @param size - Edge lengths. Y is ignored.
 * @param facing - Quarter turn about +Y.
 * @param localX - Local X, across the front.
 * @param localZ - Local Z, toward the back.
 * @returns The world ground point.
 */
export function worldOfLocal(
  position: readonly [number, number, number],
  size: readonly [number, number, number],
  facing: Facing,
  localX: number,
  localZ: number,
): { x: number; z: number } {
  const { cos, sin } = facingBasis(facing);
  const lx = localX - size[0] / 2;
  const lz = localZ - size[2] / 2;
  return {
    x: position[0] + size[0] / 2 + lx * cos + lz * sin,
    z: position[2] + size[2] / 2 - lx * sin + lz * cos,
  };
}

/**
 * Whether corners are a closed orthogonal plan of this size.
 *
 * Each edge changes exactly one of X or Z. The box of the corners is
 * `(0, 0)` to `(width, depth)`, the winding is counter-clockwise, and
 * non-adjacent edges do not meet.
 *
 * @param corners - Local corners.
 * @param width - `size.x`.
 * @param depth - `size.z`.
 * @returns True when the layout would store this outline.
 */
export function isOrthogonalPlan(corners: readonly PlanCorner[], width: number, depth: number): boolean {
  if (corners.length < 4 || width < 1 || depth < 1) {
    return false;
  }
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let area = 0;
  for (let index = 0; index < corners.length; index += 1) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    if (start === undefined || end === undefined) {
      return false;
    }
    if (!Number.isInteger(start.x) || !Number.isInteger(start.z)) {
      return false;
    }
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    if ((dx === 0) === (dz === 0)) {
      return false;
    }
    minX = Math.min(minX, start.x);
    minZ = Math.min(minZ, start.z);
    maxX = Math.max(maxX, start.x);
    maxZ = Math.max(maxZ, start.z);
    area += start.x * end.z - end.x * start.z;
  }
  if (minX !== 0 || minZ !== 0 || maxX !== width || maxZ !== depth || area <= 0) {
    return false;
  }
  return !edgesConflict(corners);
}

/**
 * Whether a local point lies on the outline, including the corners.
 *
 * @param point - Local ground point.
 * @param corners - Local outline.
 * @returns True when the point is on some edge.
 */
export function pointOnOutline(point: PlanCorner, corners: readonly PlanCorner[]): boolean {
  for (let index = 0; index < corners.length; index += 1) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    if (start !== undefined && end !== undefined && onSegment(point.x, point.z, start, end)) {
      return true;
    }
  }
  return false;
}

/**
 * Rectangles that fill an orthogonal plan.
 *
 * Bands run between the distinct world Z values. A notch is not one of
 * the rectangles, so a schedule line can pass through it. A four-corner
 * plan is one piece, the same box {@link worldFootprint} returns.
 *
 * @param building - Plan, position, size, and facing.
 * @returns World rectangles, in band order.
 */
export function planPieces(building: BuildingInput): XZRect[] {
  const corners = worldOutline(building);
  const bands: number[] = [];
  const ordered = [...corners].sort((left, right) => left.z - right.z);
  for (const corner of ordered) {
    const last = bands[bands.length - 1];
    if (last === undefined || Math.abs(corner.z - last) > 1e-4) {
      bands.push(corner.z);
    }
  }
  const pieces: XZRect[] = [];
  for (let index = 0; index < bands.length - 1; index += 1) {
    const minZ = bands[index];
    const maxZ = bands[index + 1];
    if (minZ === undefined || maxZ === undefined || maxZ - minZ < 1e-6) {
      continue;
    }
    const crossings = xCrossings(corners, (minZ + maxZ) / 2);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const minX = crossings[pair];
      const maxX = crossings[pair + 1];
      if (minX === undefined || maxX === undefined || maxX - minX < 1e-6) {
        continue;
      }
      pieces.push({ minX, maxX, minZ, maxZ });
    }
  }
  return pieces;
}

function worldOutline(building: BuildingInput): PlanCorner[] {
  return outlineCorners(building.size[0], building.size[2], building.outline).map((corner) =>
    worldOfLocal(building.position, building.size, building.facing, corner.x, corner.z),
  );
}

function planEdges(building: BuildingInput): PlanEdge[] {
  const local = outlineCorners(building.size[0], building.size[2], building.outline);
  const full = worldFootprint(building.position, building.size, building.facing);
  const open = new Set(building.open ?? []);
  return local.map((corner, index) => {
    const next = local[(index + 1) % local.length] ?? corner;
    const start = worldOfLocal(building.position, building.size, building.facing, corner.x, corner.z);
    const end = worldOfLocal(building.position, building.size, building.facing, next.x, next.z);
    return {
      id: sideId(start, end, full, index),
      x0: start.x,
      z0: start.z,
      x1: end.x,
      z1: end.z,
      open: open.has(index),
    };
  });
}

function solidSpans(building: BuildingInput, region: XZRect | null, height: number): WallSpan[] {
  const walls: WallSpan[] = [];
  for (const edge of planEdges(building)) {
    if (edge.open) {
      continue;
    }
    const clipped = region === null ? { inside: edgeSegment(edge), outside: [] as Segment[] } : clipToRect(edgeSegment(edge), region);
    walls.push(...spansFrom(edge.id, clipped.inside === null ? [] : [clipped.inside], height));
  }
  return walls;
}

function outsideSpans(building: BuildingInput, lawn: XZRect | null, height: number): WallSpan[] {
  const walls: WallSpan[] = [];
  for (const edge of planEdges(building)) {
    if (edge.open) {
      continue;
    }
    const parts = lawn === null ? [edgeSegment(edge)] : clipToRect(edgeSegment(edge), lawn).outside;
    walls.push(...spansFrom(edge.id, parts, height));
  }
  return walls;
}

function roofOver(building: BuildingInput, region: XZRect | null): RoofVertex[][] {
  const triangles: RoofVertex[][] = [];
  for (const piece of planPieces(building)) {
    const used = region === null ? piece : intersectRect(piece, region);
    if (used === null) {
      continue;
    }
    triangles.push(...roofTriangles(building, used));
  }
  return triangles;
}

function roofOutside(building: BuildingInput, lawn: XZRect | null): RoofVertex[][] {
  const triangles: RoofVertex[][] = [];
  for (const piece of planPieces(building)) {
    const parts = lawn === null ? [piece] : outsideRects(piece, intersectRect(piece, lawn));
    for (const part of parts) {
      triangles.push(...roofTriangles(building, part));
    }
  }
  return triangles;
}

function spanLimit(
  wall: WallSpan,
  baseY: number,
  fullHeight: number,
  toward: Vec3 | null,
  points: readonly ViewPoint[],
): number {
  let limit = fullHeight;
  if (toward === null) {
    return limit;
  }
  for (const point of points) {
    const hit = rayWallY(point, toward, wall);
    if (hit === null || hit > baseY + fullHeight + 1e-6 || hit < baseY - 1e-6) {
      continue;
    }
    limit = Math.min(limit, Math.max(sillHeight(fullHeight), hit - baseY - VIEW_GAP));
  }
  return limit;
}

function edgeSegment(edge: PlanEdge): Segment {
  return { x0: edge.x0, z0: edge.z0, x1: edge.x1, z1: edge.z1 };
}

function spansFrom(id: string, segments: readonly Segment[], height: number): WallSpan[] {
  return segments
    .filter((segment) => Math.hypot(segment.x1 - segment.x0, segment.z1 - segment.z0) > 1e-6)
    .map((segment, index) => ({
      id: index === 0 ? id : `${id}:${index}`,
      x0: segment.x0,
      z0: segment.z0,
      x1: segment.x1,
      z1: segment.z1,
      height,
    }));
}

function sideId(start: PlanCorner, end: PlanCorner, full: XZRect, index: number): string {
  const covers = (from: number, to: number, min: number, max: number) => {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    return Math.abs(lo - min) < 1e-4 && Math.abs(hi - max) < 1e-4;
  };
  if (Math.abs(start.x - end.x) < 1e-4 && Math.abs(start.x - full.minX) < 1e-4 && covers(start.z, end.z, full.minZ, full.maxZ)) {
    return "minX";
  }
  if (Math.abs(start.x - end.x) < 1e-4 && Math.abs(start.x - full.maxX) < 1e-4 && covers(start.z, end.z, full.minZ, full.maxZ)) {
    return "maxX";
  }
  if (Math.abs(start.z - end.z) < 1e-4 && Math.abs(start.z - full.minZ) < 1e-4 && covers(start.x, end.x, full.minX, full.maxX)) {
    return "minZ";
  }
  if (Math.abs(start.z - end.z) < 1e-4 && Math.abs(start.z - full.maxZ) < 1e-4 && covers(start.x, end.x, full.minX, full.maxX)) {
    return "maxZ";
  }
  return `edge-${index}`;
}

function clipToRect(segment: Segment, rect: XZRect): { inside: Segment | null; outside: Segment[] } {
  const vertical = Math.abs(segment.x0 - segment.x1) <= 1e-6;
  const horizontal = Math.abs(segment.z0 - segment.z1) <= 1e-6;
  if (vertical === horizontal) {
    return { inside: null, outside: [segment] };
  }
  if (vertical) {
    const x = segment.x0;
    if (x < rect.minX - 1e-6 || x > rect.maxX + 1e-6) {
      return { inside: null, outside: [segment] };
    }
    return splitSpan(segment.z0, segment.z1, rect.minZ, rect.maxZ, (z0, z1) => ({ x0: x, z0, x1: x, z1 }));
  }
  const z = segment.z0;
  if (z < rect.minZ - 1e-6 || z > rect.maxZ + 1e-6) {
    return { inside: null, outside: [segment] };
  }
  return splitSpan(segment.x0, segment.x1, rect.minX, rect.maxX, (x0, x1) => ({ x0, z0: z, x1, z1: z }));
}

function splitSpan(
  from: number,
  to: number,
  min: number,
  max: number,
  make: (start: number, end: number) => Segment,
): { inside: Segment | null; outside: Segment[] } {
  const forward = from <= to;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const left = Math.max(lo, min);
  const right = Math.min(hi, max);
  const emit = (start: number, end: number, bucket: Segment[]) => {
    if (end - start > 1e-6) {
      bucket.push(forward ? make(start, end) : make(end, start));
    }
  };
  if (right - left <= 1e-6) {
    return { inside: null, outside: [make(from, to)] };
  }
  const inside: Segment[] = [];
  const outside: Segment[] = [];
  emit(left, right, inside);
  if (lo < left - 1e-6) {
    emit(lo, left, outside);
  }
  if (hi > right + 1e-6) {
    emit(right, hi, outside);
  }
  return { inside: inside[0] ?? null, outside };
}

function xCrossings(corners: readonly PlanCorner[], mid: number): number[] {
  const xs: number[] = [];
  for (let index = 0; index < corners.length; index += 1) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    if (start === undefined || end === undefined) {
      continue;
    }
    const zLo = Math.min(start.z, end.z);
    const zHi = Math.max(start.z, end.z);
    if (zHi - zLo < 1e-6 || zLo > mid + 1e-9 || mid >= zHi - 1e-9) {
      continue;
    }
    const t = (mid - start.z) / (end.z - start.z);
    xs.push(start.x + t * (end.x - start.x));
  }
  xs.sort((left, right) => left - right);
  return xs;
}

function pointInside(corners: readonly PlanCorner[], x: number, z: number): boolean {
  for (let index = 0; index < corners.length; index += 1) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    if (start !== undefined && end !== undefined && onSegment(x, z, start, end)) {
      return true;
    }
  }
  let inside = false;
  for (let index = 0; index < corners.length; index += 1) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    if (start === undefined || end === undefined || start.z === end.z) {
      continue;
    }
    if ((start.z > z) === (end.z > z)) {
      continue;
    }
    const at = start.x + ((z - start.z) * (end.x - start.x)) / (end.z - start.z);
    if (x < at) {
      inside = !inside;
    }
  }
  return inside;
}

function rayHitsSegment(x: number, z: number, vx: number, vz: number, start: PlanCorner, end: PlanCorner): boolean {
  const sx = end.x - start.x;
  const sz = end.z - start.z;
  const denom = vx * sz - vz * sx;
  if (Math.abs(denom) < 1e-9) {
    return false;
  }
  const qx = start.x - x;
  const qz = start.z - z;
  const t = (qx * sz - qz * sx) / denom;
  const s = (qx * vz - qz * vx) / denom;
  return t > 1e-4 && s >= -1e-4 && s <= 1 + 1e-4;
}

function onSegment(x: number, z: number, start: PlanCorner, end: PlanCorner): boolean {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const cross = dx * (z - start.z) - dz * (x - start.x);
  if (Math.abs(cross) > 1e-4) {
    return false;
  }
  const dot = (x - start.x) * dx + (z - start.z) * dz;
  if (dot < -1e-4) {
    return false;
  }
  return dot <= dx * dx + dz * dz + 1e-4;
}

function edgesConflict(corners: readonly PlanCorner[]): boolean {
  const count = corners.length;
  for (let left = 0; left < count; left += 1) {
    for (let right = left + 1; right < count; right += 1) {
      if (right === left + 1 || (left === 0 && right === count - 1)) {
        continue;
      }
      const a = corners[left];
      const b = corners[(left + 1) % count];
      const c = corners[right];
      const d = corners[(right + 1) % count];
      if (a === undefined || b === undefined || c === undefined || d === undefined) {
        continue;
      }
      if (segmentsConflict(a, b, c, d)) {
        return true;
      }
    }
  }
  return false;
}

function segmentsConflict(a: PlanCorner, b: PlanCorner, c: PlanCorner, d: PlanCorner): boolean {
  if (onSegment(a.x, a.z, c, d) || onSegment(b.x, b.z, c, d) || onSegment(c.x, c.z, a, b) || onSegment(d.x, d.z, a, b)) {
    return true;
  }
  const left = cornerCross(c, d, a) * cornerCross(c, d, b);
  const right = cornerCross(a, b, c) * cornerCross(a, b, d);
  return left < 0 && right < 0;
}

function cornerCross(origin: PlanCorner, end: PlanCorner, point: PlanCorner): number {
  return (end.x - origin.x) * (point.z - origin.z) - (end.z - origin.z) * (point.x - origin.x);
}

function worldToLocal(facing: Facing, centerX: number, centerZ: number, x: number, z: number): { x: number; z: number } {
  return worldToLocalOffset(facing, x - centerX, z - centerZ);
}

function worldToLocalOffset(facing: Facing, dx: number, dz: number): { x: number; z: number } {
  const { cos, sin } = facingBasis(facing);
  return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
}

/**
 * Quarter-turn basis shared by the footprint and the outline.
 *
 * Facing 0 is identity. Facing 90 sends local +X toward world −Z.
 *
 * @param facing - Quarter turn about +Y.
 * @returns Cosine and sine of that turn.
 */
function facingBasis(facing: Facing): { cos: number; sin: number } {
  const turns = facing / 90;
  const cos = turns === 1 || turns === 3 ? 0 : turns === 2 ? -1 : 1;
  const sin = turns === 1 ? 1 : turns === 3 ? -1 : 0;
  return { cos, sin };
}

function normalise(value: readonly number[]): Vec3 | null {
  const length = Math.hypot(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
  if (length < 1e-9) {
    return null;
  }
  return [(value[0] ?? 0) / length, (value[1] ?? 0) / length, (value[2] ?? 0) / length];
}
