import type { ReportedChannel } from "../live/types";
import { isFinishedShape, isPlantShape } from "../yard/body";
import { isOrthogonalPlan, outlineCorners, worldOfLocal } from "../yard/building";
import type {
  BlockShape,
  ColourToken,
  Facing,
  GridPoint,
  ObjectType,
  PlanCorner,
  PlantGrowth,
  RoofKind,
  SceneObject,
} from "../yard/types";

/** One discovered channel or controller prefix the editor can offer. */
export interface HardwareChoice {
  prefix: string;
  slot: number | null;
  channel: number | null;
  kind: "sensor" | "solenoid" | "pump" | "controller";
  label: string;
}

const NEXT_FACING: Record<Facing, Facing> = {
  0: 90,
  90: 180,
  180: 270,
  270: 0,
};

const PREVIOUS_FACING: Record<Facing, Facing> = {
  0: 270,
  90: 0,
  180: 90,
  270: 180,
};

const DEFAULTS: Record<ObjectType, { name: string; size: GridPoint; colour: ColourToken }> = {
  decor: { name: "Decor", size: { x: 4, y: 1, z: 2 }, colour: "soil" },
  plant: { name: "Plant", size: { x: 1, y: 2, z: 1 }, colour: "green" },
  tank: { name: "Tank", size: { x: 3, y: 3, z: 3 }, colour: "blue" },
  pump: { name: "Pump", size: { x: 2, y: 2, z: 2 }, colour: "amber" },
  zone: { name: "Zone", size: { x: 4, y: 1, z: 4 }, colour: "green" },
  controller: { name: "Controller", size: { x: 2, y: 1, z: 2 }, colour: "slate" },
  building: { name: "Building", size: { x: 8, y: 4, z: 6 }, colour: "slate" },
};

/**
 * Round one grid component the way Python 3 rounds.
 *
 * Halves go to the even integer, so a drag and the layout save agree.
 *
 * @param value - Finite world or form number.
 * @returns The integer grid component.
 */
export function snapComponent(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("bad number");
  }
  const truncated = Math.trunc(value);
  const fraction = Math.abs(value - truncated);
  if (fraction < 0.5 || (fraction === 0.5 && truncated % 2 === 0)) {
    return truncated;
  }
  return truncated + Math.sign(value);
}

/**
 * Snap a point onto the integer grid.
 *
 * @param point - World or form point.
 * @returns Integer components. Y is unchanged apart from the snap.
 */
export function snapPoint(point: GridPoint): GridPoint {
  return {
    x: snapComponent(point.x),
    y: snapComponent(point.y),
    z: snapComponent(point.z),
  };
}

/**
 * Move a block by a ground-plane drag.
 *
 * The position is the minimum corner. Y stays. The delta is snapped with
 * the same half-to-even rule as the server.
 *
 * @param start - Position when the pointer went down.
 * @param startHit - Ground point under the pointer then.
 * @param hit - Ground point under the pointer now.
 * @returns The next minimum corner.
 */
export function dragPosition(
  start: GridPoint,
  startHit: { x: number; z: number },
  hit: { x: number; z: number },
): GridPoint {
  return {
    x: snapComponent(start.x + (hit.x - startHit.x)),
    y: start.y,
    z: snapComponent(start.z + (hit.z - startHit.z)),
  };
}

/**
 * Set one component of the minimum corner.
 *
 * @param object - Block being edited.
 * @param axis - `x`, `y`, or `z`.
 * @param value - Requested component before the grid snap.
 * @returns A copy with that component snapped. A non-finite value
 *   returns the same block.
 */
export function setPosition(object: SceneObject, axis: "x" | "y" | "z", value: number): SceneObject {
  if (!Number.isFinite(value)) {
    return object;
  }
  return {
    ...object,
    position: { ...object.position, [axis]: snapComponent(value) },
  };
}

/**
 * Set one edge length.
 *
 * @param object - Block being edited.
 * @param axis - `x`, `y`, or `z`.
 * @param length - Requested length before snap and clamp.
 * @returns A copy whose edge is an integer from 1 to 64. A non-finite
 *   length leaves the block unchanged.
 */
export function resizeAxis(object: SceneObject, axis: "x" | "y" | "z", length: number): SceneObject {
  if (!Number.isFinite(length)) {
    return object;
  }
  const snapped = Math.min(64, Math.max(1, snapComponent(length)));
  if (object.type !== "building" || axis === "y" || object.outline === undefined) {
    return {
      ...object,
      size: { ...object.size, [axis]: snapped },
    };
  }
  const outline = object.outline.map((corner) => scaleCorner(corner, axis, object.size[axis], snapped));
  const width = axis === "x" ? snapped : object.size.x;
  const depth = axis === "z" ? snapped : object.size.z;
  const cuts = readCornerCuts(width, depth, outline);
  if (cuts === null) {
    const cleared: SceneObject = { ...object, size: { ...object.size, [axis]: snapped } };
    delete cleared.outline;
    delete cleared.open;
    return cleared;
  }
  const next: SceneObject = { ...object, size: { ...object.size, [axis]: snapped }, outline };
  if (cuts.every((bite) => bite === null)) {
    delete next.outline;
  }
  return next;
}

/**
 * Turn a block one quarter about +Y.
 *
 * @param object - Block being edited.
 * @returns A copy whose facing is the next value in 0, 90, 180, 270.
 */
export function rotateQuarter(object: SceneObject): SceneObject {
  return { ...object, facing: NEXT_FACING[object.facing] };
}

/**
 * Turn a block back one quarter about +Y.
 *
 * @param object - Block being edited.
 * @returns A copy whose facing is the previous value in 0, 90, 180, 270.
 */
export function rotateQuarterBack(object: SceneObject): SceneObject {
  return { ...object, facing: PREVIOUS_FACING[object.facing] };
}

/**
 * Change what a block is without moving it.
 *
 * Name, colour, place, size, and facing stay. A block that is no longer
 * a tank loses its calibration fields and its zero offset, because the
 * layout rejects those keys on any other type. A pump shape is cleared when the block is no
 * longer a pump, and so is its source-tank list. A garden bed, a pot, or
 * a thin-pot set is cleared when the block is no longer a zone. A trellis,
 * a tree, or a shrub is cleared when the block is no longer a plant or a
 * zone, and so is its upright count. Choosing the type it already has
 * returns the same block.
 *
 * @param object - Block being edited.
 * @param type - Type chosen in the inspector.
 * @returns The block with that type.
 */
export function changeObjectType(object: SceneObject, type: ObjectType): SceneObject {
  if (object.type === type) {
    return object;
  }
  const next: SceneObject = { ...object, type };
  if (type !== "tank") {
    delete next.capacity_litres;
    delete next.raw_empty;
    delete next.raw_full;
    delete next.zero_litres;
  }
  if (type !== "pump") {
    delete next.source_tank_ids;
    if (next.shape === "pump") {
      delete next.shape;
    }
  }
  if (type !== "zone" && (next.shape === "garden-bed" || next.shape === "pot" || next.shape === "thin-pots")) {
    delete next.shape;
    delete next.pots_across;
    delete next.pot_rows;
  }
  if (type !== "plant" && type !== "zone" && next.shape !== undefined && isPlantShape(next.shape)) {
    delete next.shape;
    delete next.growth;
    delete next.uprights;
  }
  if (type === "building") {
    delete next.shape;
    delete next.profile;
    delete next.growth;
    delete next.uprights;
    delete next.extends_yard;
    next.roof = { kind: "shed", rise: 2 };
  } else {
    delete next.roof;
    delete next.extends_yard;
    delete next.outline;
    delete next.open;
  }
  return next;
}

/** One box corner. 0 is the front left, then counter-clockwise. */
export type BoxCorner = 0 | 1 | 2 | 3;

/** Distances of one rectangular bite, in yard units. */
export interface CornerBite {
  /** Distance back from the box corner along the previous wall. */
  along: number;
  /** Distance from the box corner along the next wall. */
  depth: number;
}

/** The four box corners, each bitten or square. */
export type CornerCuts = readonly [CornerBite | null, CornerBite | null, CornerBite | null, CornerBite | null];

/**
 * Read at most one rectangular bite on each box corner.
 *
 * Corner 0 is the front left. `along` runs back along the previous wall
 * and `depth` runs along the next wall. A missing outline is four square
 * corners. A plan that is not the rectangle plus those bites returns null,
 * so the editor leaves it alone.
 *
 * @param width - Local width, `size.x`.
 * @param depth - Local depth, `size.z`.
 * @param outline - Stored corners. Omitted means the rectangle.
 * @returns The four bites, or null when the outline is another shape.
 */
export function readCornerCuts(width: number, depth: number, outline: readonly PlanCorner[] | undefined): CornerCuts | null {
  if (outline === undefined || isStoredRectangle(outline, width, depth)) {
    return [null, null, null, null];
  }
  if (!isOrthogonalPlan(outline, width, depth)) {
    return null;
  }
  const cuts: (CornerBite | null)[] = [null, null, null, null];
  let index = 0;
  for (const corner of [0, 1, 2, 3] as const) {
    const frame = cornerFrame(corner, width, depth);
    const point = outline[index];
    if (point !== undefined && point.x === frame.x && point.z === frame.z) {
      index += 1;
      continue;
    }
    const start = outline[index];
    const middle = outline[index + 1];
    const end = outline[index + 2];
    if (start === undefined || middle === undefined || end === undefined) {
      return null;
    }
    const bite = biteOf(frame, start, middle, end);
    if (bite === null) {
      return null;
    }
    cuts[corner] = bite;
    index += 3;
  }
  if (index !== outline.length) {
    return null;
  }
  return [cuts[0] ?? null, cuts[1] ?? null, cuts[2] ?? null, cuts[3] ?? null];
}

/**
 * Cut one square box corner.
 *
 * The bite is two yards on each wall, or one less than the free wall when
 * that wall is shorter. A corner that already has a bite is left as it is.
 * A plan this editor does not understand is left as it is.
 *
 * @param object - Building being edited.
 * @param corner - Box corner, 0 front left through 3 back left.
 * @returns The building with that one bite, or the same building.
 */
export function cutCorner(object: SceneObject, corner: number): SceneObject {
  if (object.type !== "building" || !isBoxCorner(corner)) {
    return object;
  }
  const cuts = readCornerCuts(object.size.x, object.size.z, object.outline);
  if (cuts === null || cuts[corner] !== null) {
    return object;
  }
  const alongMax = roomFor(cuts, corner, "along", object.size.x, object.size.z);
  const depthMax = roomFor(cuts, corner, "depth", object.size.x, object.size.z);
  if (alongMax < 1 || depthMax < 1) {
    return object;
  }
  const next: (CornerBite | null)[] = [...cuts];
  next[corner] = { along: Math.min(2, alongMax), depth: Math.min(2, depthMax) };
  return applyCuts(object, next);
}

/**
 * Change the two walls of one existing bite.
 *
 * Each side snaps and stays at least 1, and it stops one yard short of the
 * bite on the neighbouring corner. Both sides at 0 or below restore the
 * corner. One side at 0 clamps that side to 1. A corner with no bite is
 * left as it is.
 *
 * @param object - Building being edited.
 * @param corner - Box corner, 0 front left through 3 back left.
 * @param along - Requested distance back along the previous wall.
 * @param depth - Requested distance along the next wall.
 * @returns The building with that bite resized, or the same building.
 */
export function setCornerCut(object: SceneObject, corner: number, along: number, depth: number): SceneObject {
  if (object.type !== "building" || !isBoxCorner(corner) || !Number.isFinite(along) || !Number.isFinite(depth)) {
    return object;
  }
  const cuts = readCornerCuts(object.size.x, object.size.z, object.outline);
  const current = cuts?.[corner];
  if (cuts === null || current === null || current === undefined) {
    return object;
  }
  const alongSnapped = snapComponent(along);
  const depthSnapped = snapComponent(depth);
  if (alongSnapped <= 0 && depthSnapped <= 0) {
    return clearCornerCut(object, corner);
  }
  const alongMax = roomFor(cuts, corner, "along", object.size.x, object.size.z);
  const depthMax = roomFor(cuts, corner, "depth", object.size.x, object.size.z);
  if (alongMax < 1 || depthMax < 1) {
    return object;
  }
  const nextAlong = Math.min(alongMax, Math.max(1, alongSnapped));
  const nextDepth = Math.min(depthMax, Math.max(1, depthSnapped));
  if (current.along === nextAlong && current.depth === nextDepth) {
    return object;
  }
  const next: (CornerBite | null)[] = [...cuts];
  next[corner] = { along: nextAlong, depth: nextDepth };
  return applyCuts(object, next);
}

/**
 * Put one box corner back.
 *
 * Restoring the last bite omits the outline.
 *
 * @param object - Building being edited.
 * @param corner - Box corner, 0 front left through 3 back left.
 * @returns The building with that bite removed, or the same building.
 */
export function clearCornerCut(object: SceneObject, corner: number): SceneObject {
  if (object.type !== "building" || !isBoxCorner(corner)) {
    return object;
  }
  const cuts = readCornerCuts(object.size.x, object.size.z, object.outline);
  if (cuts === null || cuts[corner] === null) {
    return object;
  }
  const next: (CornerBite | null)[] = [...cuts];
  next[corner] = null;
  return applyCuts(object, next);
}

/**
 * Open or close one edge.
 *
 * An empty list omits the field, which stores every edge as a wall.
 *
 * @param object - Building being edited.
 * @param index - Edge index, in outline order. Edge 0 is the front.
 * @param open - True leaves the edge without a wall.
 * @returns The building with that edge updated. An unknown index is ignored.
 */
export function setEdgeOpen(object: SceneObject, index: number, open: boolean): SceneObject {
  const count = outlineCorners(object.size.x, object.size.z, object.outline).length;
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    return object;
  }
  const current = new Set(object.open ?? []);
  if (open) {
    current.add(index);
  } else {
    current.delete(index);
  }
  const next: SceneObject = { ...object };
  const list = [...current].sort((left, right) => left - right);
  if (list.length === 0) {
    delete next.open;
  } else {
    next.open = list;
  }
  return next;
}

/**
 * Scale one local corner with a ground edge.
 *
 * A corner on the old far side stays on the new far side. Any other
 * corner scales and snaps.
 *
 * @param corner - Local corner before the resize.
 * @param axis - The ground edge being changed.
 * @param oldMax - The previous length of that edge.
 * @param newMax - The new length of that edge.
 * @returns The corner in the new box.
 */
function scaleCorner(corner: PlanCorner, axis: "x" | "z", oldMax: number, newMax: number): PlanCorner {
  if (axis === "x") {
    return { x: corner.x === oldMax ? newMax : snapComponent((corner.x * newMax) / oldMax), z: corner.z };
  }
  return { x: corner.x, z: corner.z === oldMax ? newMax : snapComponent((corner.z * newMax) / oldMax) };
}

/**
 * Store an outline, shifting the block so the box still starts at the origin.
 *
 * The world position of every corner stays put. A rectangle omits the
 * outline. A plan the layout would reject leaves the block unchanged.
 *
 * @param object - Building being edited.
 * @param corners - New local corners, possibly with a minimum other than zero.
 * @param open - Edge indexes that stay open, already remapped.
 * @returns The building with that plan, or the original building.
 */
function placeOutline(object: SceneObject, corners: PlanCorner[], open: number[]): SceneObject {
  let minX = corners[0]?.x ?? 0;
  let minZ = corners[0]?.z ?? 0;
  let maxX = minX;
  let maxZ = minZ;
  for (const corner of corners) {
    minX = Math.min(minX, corner.x);
    minZ = Math.min(minZ, corner.z);
    maxX = Math.max(maxX, corner.x);
    maxZ = Math.max(maxZ, corner.z);
  }
  const shifted = corners.map((corner) => ({ x: corner.x - minX, z: corner.z - minZ }));
  const width = maxX - minX;
  const depth = maxZ - minZ;
  if (!isOrthogonalPlan(shifted, width, depth)) {
    return object;
  }
  const anchor = worldOfLocal(
    [object.position.x, object.position.y, object.position.z],
    [object.size.x, object.size.y, object.size.z],
    object.facing,
    minX,
    minZ,
  );
  const origin = worldOfLocal([0, object.position.y, 0], [width, object.size.y, depth], object.facing, 0, 0);
  const next: SceneObject = {
    ...object,
    position: {
      x: snapComponent(anchor.x - origin.x),
      y: object.position.y,
      z: snapComponent(anchor.z - origin.z),
    },
    size: { ...object.size, x: width, z: depth },
  };
  if (isStoredRectangle(shifted, width, depth)) {
    delete next.outline;
  } else {
    next.outline = shifted;
  }
  if (open.length === 0) {
    delete next.open;
  } else {
    next.open = open;
  }
  return next;
}

/**
 * Keep an opening only when both of its corners are still one edge.
 *
 * @param before - Outline before the cut.
 * @param after - Outline after the cut.
 * @param open - Edge indexes that were open.
 * @returns The indexes that still name the same edge.
 */
function remapOpen(before: readonly PlanCorner[], after: readonly PlanCorner[], open: readonly number[]): number[] {
  const kept: number[] = [];
  for (const index of open) {
    const start = before[index];
    const end = before[(index + 1) % before.length];
    if (start === undefined || end === undefined) {
      continue;
    }
    const found = after.findIndex((corner, edge) => {
      const next = after[(edge + 1) % after.length];
      if (next === undefined) {
        return false;
      }
      const forward = corner.x === start.x && corner.z === start.z && next.x === end.x && next.z === end.z;
      const backward = corner.x === end.x && corner.z === end.z && next.x === start.x && next.z === start.z;
      return forward || backward;
    });
    if (found >= 0) {
      kept.push(found);
    }
  }
  return kept;
}

/**
 * Whether a corner index is one of the four box corners.
 *
 * @param corner - Index from the editor.
 * @returns True for 0, 1, 2, or 3.
 */
function isBoxCorner(corner: number): corner is BoxCorner {
  return corner === 0 || corner === 1 || corner === 2 || corner === 3;
}

/** Local frame of one box corner. `prev` is the previous wall, `next` the following wall. */
interface CornerFrame {
  x: number;
  z: number;
  prevX: number;
  prevZ: number;
  nextX: number;
  nextZ: number;
  prevLen: number;
  nextLen: number;
}

/**
 * Directions of the two walls that meet at one box corner.
 *
 * Facing 0, corner 2 is `(width, depth)`. Its previous wall steps toward -Z
 * and its next wall steps toward -X. Corner 2 with along 2 and depth 3 on an
 * 8 by 6 box is the points `(8, 4)`, `(5, 4)`, `(5, 6)`.
 *
 * @param corner - Box corner.
 * @param width - Local width.
 * @param depth - Local depth.
 * @returns The corner and the two unit steps.
 */
function cornerFrame(corner: BoxCorner, width: number, depth: number): CornerFrame {
  if (corner === 0) {
    return { x: 0, z: 0, prevX: 0, prevZ: 1, nextX: 1, nextZ: 0, prevLen: depth, nextLen: width };
  }
  if (corner === 1) {
    return { x: width, z: 0, prevX: -1, prevZ: 0, nextX: 0, nextZ: 1, prevLen: width, nextLen: depth };
  }
  if (corner === 2) {
    return { x: width, z: depth, prevX: 0, prevZ: -1, nextX: -1, nextZ: 0, prevLen: depth, nextLen: width };
  }
  return { x: 0, z: depth, prevX: 1, prevZ: 0, nextX: 0, nextZ: -1, prevLen: width, nextLen: depth };
}

/**
 * How far one bite may run before it meets the neighbouring bite.
 *
 * The shared wall keeps at least one yard. `along` shares its wall with the
 * previous corner's `depth`. `depth` shares its wall with the next corner's
 * `along`.
 *
 * @param cuts - Bites already on the box.
 * @param corner - Corner being sized.
 * @param side - Which arm of the bite.
 * @param width - Local width.
 * @param depth - Local depth.
 * @returns The longest integer that still leaves a yard of wall.
 */
function roomFor(
  cuts: readonly (CornerBite | null)[],
  corner: BoxCorner,
  side: "along" | "depth",
  width: number,
  depth: number,
): number {
  const frame = cornerFrame(corner, width, depth);
  const edge = side === "along" ? frame.prevLen : frame.nextLen;
  const taken = side === "along" ? (cuts[(corner + 3) % 4]?.depth ?? 0) : (cuts[(corner + 1) % 4]?.along ?? 0);
  return edge - taken - 1;
}

/**
 * Read a bite when three corners replace one box corner.
 *
 * @param frame - The box corner and its two walls.
 * @param start - Point back along the previous wall.
 * @param middle - Inner corner of the bite.
 * @param end - Point along the next wall.
 * @returns The two distances, or null when the triple is not that bite.
 */
function biteOf(frame: CornerFrame, start: PlanCorner, middle: PlanCorner, end: PlanCorner): CornerBite | null {
  const along = axisDistance(frame.x, frame.z, frame.prevX, frame.prevZ, start);
  const depth = axisDistance(frame.x, frame.z, frame.nextX, frame.nextZ, end);
  if (along === null || depth === null || along < 1 || depth < 1 || along >= frame.prevLen || depth >= frame.nextLen) {
    return null;
  }
  const middleX = frame.x + frame.prevX * along + frame.nextX * depth;
  const middleZ = frame.z + frame.prevZ * along + frame.nextZ * depth;
  if (middle.x !== middleX || middle.z !== middleZ) {
    return null;
  }
  return { along, depth };
}

/**
 * Integer steps from a corner along one unit axis.
 *
 * @param originX - Corner X.
 * @param originZ - Corner Z.
 * @param unitX - Unit step in X, -1, 0, or 1.
 * @param unitZ - Unit step in Z, -1, 0, or 1.
 * @param point - Candidate point.
 * @returns The step count, or null when the point leaves that axis.
 */
function axisDistance(originX: number, originZ: number, unitX: number, unitZ: number, point: PlanCorner): number | null {
  const dx = point.x - originX;
  const dz = point.z - originZ;
  if (unitX === 0 && dx !== 0) {
    return null;
  }
  if (unitZ === 0 && dz !== 0) {
    return null;
  }
  const distance = unitX === 0 ? dz * unitZ : dx * unitX;
  if (!Number.isInteger(distance)) {
    return null;
  }
  return distance;
}

/**
 * Build the outline of a rectangle plus the bites that are present.
 *
 * @param width - Local width.
 * @param depth - Local depth.
 * @param cuts - One bite or null for each box corner.
 * @returns Corners in counter-clockwise order, starting at the front left.
 */
function outlineFromCuts(width: number, depth: number, cuts: readonly (CornerBite | null)[]): PlanCorner[] {
  const corners: PlanCorner[] = [];
  for (const corner of [0, 1, 2, 3] as const) {
    const frame = cornerFrame(corner, width, depth);
    const bite = cuts[corner];
    if (bite === null || bite === undefined) {
      corners.push({ x: frame.x, z: frame.z });
      continue;
    }
    const start = { x: frame.x + frame.prevX * bite.along, z: frame.z + frame.prevZ * bite.along };
    const end = { x: frame.x + frame.nextX * bite.depth, z: frame.z + frame.nextZ * bite.depth };
    corners.push(start, { x: start.x + end.x - frame.x, z: start.z + end.z - frame.z }, end);
  }
  return corners;
}

/**
 * Write four bites back onto a building and keep openings that still match.
 *
 * @param object - Building being edited.
 * @param cuts - The bites to store.
 * @returns The building with that outline.
 */
function applyCuts(object: SceneObject, cuts: readonly (CornerBite | null)[]): SceneObject {
  const before = outlineCorners(object.size.x, object.size.z, object.outline);
  const after = outlineFromCuts(object.size.x, object.size.z, cuts);
  return placeOutline(object, after, remapOpen(before, after, object.open ?? []));
}

/**
 * Whether stored corners are exactly the rectangle of this size.
 *
 * @param corners - Local corners.
 * @param width - Local width.
 * @param depth - Local depth.
 * @returns True when the list is the four box corners in order.
 */
function isStoredRectangle(corners: readonly PlanCorner[], width: number, depth: number): boolean {
  const rectangle = [
    { x: 0, z: 0 },
    { x: width, z: 0 },
    { x: width, z: depth },
    { x: 0, z: depth },
  ];
  return corners.length === rectangle.length && corners.every((corner, index) => corner.x === rectangle[index]?.x && corner.z === rectangle[index]?.z);
}

/**
 * Set the roof kind on a building and keep its rise.
 *
 * @param object - Building being edited.
 * @param kind - Shed or gable.
 * @returns The building with that roof.
 */
export function chooseRoof(object: SceneObject, kind: RoofKind): SceneObject {
  return { ...object, roof: { kind, rise: object.roof?.rise ?? 2 } };
}

/**
 * Set how far a roof rises above the walls.
 *
 * The value snaps to an integer from 1 to 16, the same limits the layout stores.
 *
 * @param object - Building being edited.
 * @param rise - Rise in yard units.
 * @returns The building with that rise.
 */
export function setRoofRise(object: SceneObject, rise: number): SceneObject {
  const snapped = Math.min(16, Math.max(1, snapComponent(rise)));
  return { ...object, roof: { kind: object.roof?.kind ?? "shed", rise: snapped } };
}

/**
 * Choose whether a building joins the lawn.
 *
 * False omits the field, which is the stored default.
 *
 * @param object - Building being edited.
 * @param extendsYard - True joins the lawn. False cuts the shell off at the lawn edge.
 * @returns The building with that choice.
 */
export function setExtendsYard(object: SceneObject, extendsYard: boolean): SceneObject {
  const next: SceneObject = { ...object };
  if (extendsYard) {
    next.extends_yard = true;
  } else {
    delete next.extends_yard;
  }
  return next;
}

/**
 * Set the solid on one block.
 *
 * A finished body drops the surface. A rectangle, a cylinder, and a
 * rounded cylinder keep it. Choosing a thin-pot set stores 4 across
 * and 3 rows when those counts are missing, and any other shape drops
 * the counts. Choosing a trellis, a tree, or a shrub stores full growth
 * when the stage is missing, and any other shape drops the stage.
 * Choosing a trellis stores 8 uprights when the count is missing, and
 * any other shape drops the count.
 *
 * @param object - Block being edited.
 * @param shape - Solid the operator picked.
 * @returns The block with that shape.
 */
export function chooseShape(object: SceneObject, shape: BlockShape): SceneObject {
  const next: SceneObject = { ...object, shape };
  if (shape === "thin-pots") {
    next.pots_across = object.pots_across ?? 4;
    next.pot_rows = object.pot_rows ?? 3;
  } else {
    delete next.pots_across;
    delete next.pot_rows;
  }
  if (isPlantShape(shape)) {
    next.growth = object.growth ?? "full";
  } else {
    delete next.growth;
  }
  if (shape === "trellis") {
    next.uprights = object.uprights ?? 8;
  } else {
    delete next.uprights;
  }
  if (!isFinishedShape(shape)) {
    return next;
  }
  delete next.profile;
  return next;
}

/**
 * Set the growth stage of a trellis, a tree, or a shrub.
 *
 * Any other shape is returned unchanged.
 *
 * @param object - Block being edited.
 * @param growth - Small, mid, or full.
 * @returns The block with that stage.
 */
export function setGrowth(object: SceneObject, growth: PlantGrowth): SceneObject {
  if (object.shape === undefined || !isPlantShape(object.shape)) {
    return object;
  }
  return { ...object, growth };
}

/**
 * Set how many uprights a trellis draws.
 *
 * The count snaps to an integer from 2 to 16. A block that is not a
 * trellis is returned unchanged, as is a count that is not a number.
 *
 * @param object - Block being edited.
 * @param uprights - Poles across the width.
 * @returns The block with that count.
 */
export function setUprights(object: SceneObject, uprights: number): SceneObject {
  if (object.shape !== "trellis" || Number.isNaN(uprights)) {
    return object;
  }
  return { ...object, uprights: Math.min(16, Math.max(2, Math.round(uprights))) };
}

/**
 * Set how many trays a thin-pot set draws.
 *
 * Counts snap to integers. Across is 1..16 and rows are 1..12. A block
 * that is not a thin-pot set is returned unchanged, as is a count that
 * is not finite.
 *
 * @param object - Block being edited.
 * @param across - Pots along the width.
 * @param rows - Pot rows up the height.
 * @returns The block with that grid.
 */
export function setPotGrid(object: SceneObject, across: number, rows: number): SceneObject {
  if (object.shape !== "thin-pots" || !Number.isFinite(across) || !Number.isFinite(rows)) {
    return object;
  }
  return {
    ...object,
    pots_across: Math.min(16, Math.max(1, Math.round(across))),
    pot_rows: Math.min(12, Math.max(1, Math.round(rows))),
  };
}

/**
 * Binding kind an object type can use.
 *
 * @param type - Yard object type.
 * @returns The hardware kind, or null for decor, plant, and building.
 */
export function bindingKind(type: ObjectType): HardwareChoice["kind"] | null {
  if (type === "tank") {
    return "sensor";
  }
  if (type === "zone") {
    return "solenoid";
  }
  if (type === "pump") {
    return "pump";
  }
  if (type === "controller") {
    return "controller";
  }
  return null;
}

/**
 * Keep the channels one object type is allowed to bind.
 *
 * @param type - Yard object type.
 * @param choices - Discovered channels and registered prefixes.
 * @returns The matching rows. Decor and plant return an empty list.
 */
export function channelsFor(type: ObjectType, choices: HardwareChoice[]): HardwareChoice[] {
  const kind = bindingKind(type);
  if (kind === null) {
    return [];
  }
  return choices.filter((choice) => choice.kind === kind);
}

/**
 * Stable key for one hardware choice.
 *
 * @param choice - Channel or prefix.
 * @returns A string that distinguishes kind, prefix, slot, and channel.
 */
export function hardwareKey(
  choice: Pick<HardwareChoice, "kind" | "prefix" | "slot" | "channel">,
): string {
  return `${choice.kind}:${choice.prefix}:${choice.slot ?? ""}:${choice.channel ?? ""}`;
}

/**
 * Build the editor's channel list from the live snapshot.
 *
 * A pump row uses channel 1. Each registered prefix is a controller choice.
 *
 * @param reported - Channel rows from the snapshot.
 * @param prefixes - Registered controller prefixes.
 * @returns Choices a tank, zone, pump, or controller can bind.
 */
export function hardwareChoices(reported: ReportedChannel[], prefixes: string[]): HardwareChoice[] {
  const choices: HardwareChoice[] = [];
  const seen = new Set<string>();
  for (const row of reported) {
    const choice = choiceFromReport(row);
    if (choice === null) {
      continue;
    }
    const key = hardwareKey(choice);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    choices.push(choice);
  }
  for (const prefix of prefixes) {
    choices.push({
      prefix,
      slot: null,
      channel: null,
      kind: "controller",
      label: prefix,
    });
  }
  return choices;
}

/**
 * Remove one tank id from every pump that lists it.
 *
 * An empty list is omitted. A pump that does not list the id is returned
 * as the same object.
 *
 * @param objects - Draft blocks.
 * @param tankId - Tank that was deleted or retyped.
 * @returns The blocks, with that id gone from every source list.
 */
export function dropSourceTank(objects: readonly SceneObject[], tankId: string): SceneObject[] {
  return objects.map((object) => {
    const ids = object.source_tank_ids;
    if (ids === undefined || !ids.includes(tankId)) {
      return object;
    }
    const nextIds = ids.filter((id) => id !== tankId);
    const next: SceneObject = { ...object };
    if (nextIds.length === 0) {
      delete next.source_tank_ids;
    } else {
      next.source_tank_ids = nextIds;
    }
    return next;
  });
}

/**
 * Place a new block just past the current row.
 *
 * @param objects - Blocks already in the draft.
 * @returns An integer point on the ground, one unit past the furthest +X edge.
 */
export function nextPlacement(objects: SceneObject[]): GridPoint {
  let maxX = 0;
  for (const object of objects) {
    maxX = Math.max(maxX, object.position.x + object.size.x);
  }
  return { x: maxX + 1, y: 0, z: 0 };
}

/**
 * Create one block of a palette type.
 *
 * @param type - One of the yard types.
 * @param id - Client id. The server checks uniqueness and length.
 * @param at - Minimum corner. It is snapped.
 * @returns A block with the default name, size, colour, and facing 0.
 *   A tank carries empty calibration fields and omits the zero offset,
 *   which means 0. A building carries a shed roof.
 */
export function createObject(type: ObjectType, id: string, at: GridPoint): SceneObject {
  const defaults = DEFAULTS[type];
  const object: SceneObject = {
    id,
    type,
    name: defaults.name,
    position: snapPoint(at),
    size: { ...defaults.size },
    facing: 0,
    colour: defaults.colour,
  };
  if (type === "tank") {
    object.capacity_litres = null;
    object.raw_empty = null;
    object.raw_full = null;
  }
  if (type === "building") {
    object.roof = { kind: "shed", rise: 2 };
  }
  return object;
}

function choiceFromReport(row: ReportedChannel): HardwareChoice | null {
  if (row.kind === "pump") {
    return {
      prefix: row.prefix,
      slot: row.slot,
      channel: 1,
      kind: "pump",
      label: `${row.prefix} pump ${row.slot}`,
    };
  }
  if (row.channel === null) {
    return null;
  }
  return {
    prefix: row.prefix,
    slot: row.slot,
    channel: row.channel,
    kind: row.kind,
    label: `${row.prefix} ${row.kind} ${row.slot}.${row.channel}`,
  };
}
