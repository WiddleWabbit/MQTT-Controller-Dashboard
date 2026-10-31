import { buildingInput, intersectRect, lawnRect, planPieces } from "./building";
import { groundSize } from "./poses";
import type { BoxDescriptor } from "./types";

/** Ribbon width in yard units. */
export const LINK_WIDTH = 0.15;

/** Quarter-circle radius at a grid corner, in yard units. */
export const LINK_CORNER = 0.3;

/** Height of the ribbon. The ground is y = 0, so the line sits just above it. */
export const LINK_Y = 0.08;

/**
 * Gap kept around every block.
 *
 * Two of these still leave a grid cell in a one-yard gap. A wider margin
 * seals that gap, so the line cannot pass between neighbours.
 */
const CLEARANCE = 0.28;

/** Grid step. Ports and path cells sit on multiples of this. */
const STEP = 0.25;

/** Extra cost of a turn, so a clear L beats a staircase of the same length. */
const TURN = 0.9;

/**
 * How far past the footprint union the search may run.
 *
 * This is wider than the clearance, so a port just outside a block is
 * still inside the search.
 */
const PAD = 2;

/** One block's footprint on the ground. Position is the minimum corner. */
export interface Footprint {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** One point on the ground plane. */
export interface PlanPoint {
  x: number;
  z: number;
}

/** Orthogonal corners and the rounded centreline between two blocks. */
export interface Route {
  points: PlanPoint[];
  samples: PlanPoint[];
}

/** A rectangle on the ground. */
interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Inclusive search limits. */
interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** One A* node. `dir` is -1 at the start, then an index into the four steps. */
interface SearchNode {
  f: number;
  g: number;
  ix: number;
  iz: number;
  dir: number;
}

const DIRECTIONS: readonly PlanPoint[] = [
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
  { x: 0, z: -1 },
];

/**
 * Ground rectangles for the blocks the line must route around.
 *
 * @param blocks - Boxes. Height is ignored.
 * @returns One footprint per block, in the same order.
 */
export function footprintsOf(
  blocks: readonly { id: string; position: readonly [number, number, number]; size: readonly [number, number, number] }[],
): Footprint[] {
  return blocks.map((block) => ({
    id: block.id,
    x: block.position[0],
    z: block.position[2],
    w: block.size[0],
    d: block.size[2],
  }));
}

/**
 * Footprints the schedule lines route around.
 *
 * A building that does not extend the yard contributes only the part on
 * the lawn. A building that misses the lawn is not an obstacle. An L is
 * several rectangles, so the notch is not an obstacle. Every other block
 * keeps the rectangle `footprintsOf` uses.
 *
 * @param blocks - Boxes in the layout, including buildings.
 * @returns One footprint per obstacle piece. An L may contribute several.
 */
export function linkFootprints(blocks: readonly BoxDescriptor[]): Footprint[] {
  const lawn = lawnRect(groundSize(blocks));
  const footprints: Footprint[] = [];
  for (const block of blocks) {
    const building = buildingInput(block);
    if (building === null) {
      footprints.push(...footprintsOf([block]));
      continue;
    }
    for (const piece of planPieces(building)) {
      const used = building.extendsYard ? piece : intersectRect(piece, lawn);
      if (used === null) {
        continue;
      }
      footprints.push({
        id: block.id,
        x: used.minX,
        z: used.minZ,
        w: used.maxX - used.minX,
        d: used.maxZ - used.minZ,
      });
    }
  }
  return footprints;
}

/**
 * Route one block to another around every other footprint.
 *
 * The centreline meets a face at a right angle, stays on the yard grid,
 * and rounds each corner. A missing end, or a block with no free exit,
 * returns null.
 *
 * @param fromId - First block.
 * @param toId - Second block.
 * @param footprints - Every block the line must not enter, including the ends.
 * @param radius - Corner radius in yard units.
 * @returns Orthogonal corners and the rounded centreline, or null.
 */
export function routeBetween(
  fromId: string,
  toId: string,
  footprints: readonly Footprint[],
  radius: number,
): Route | null {
  if (fromId === toId) {
    return null;
  }
  const from = footprints.find((block) => block.id === fromId);
  const to = footprints.find((block) => block.id === toId);
  if (from === undefined || to === undefined) {
    return null;
  }
  const limits = searchBounds(footprints);
  let best: { cost: number; points: PlanPoint[] } | null = null;
  for (const start of ports(from, footprints, limits)) {
    for (const goal of ports(to, footprints, limits)) {
      const path = astar(start.cell, goal.cell, footprints, limits);
      if (path === null) {
        continue;
      }
      const stub =
        Math.hypot(start.face.x - start.cell.x, start.face.z - start.cell.z) +
        Math.hypot(goal.face.x - goal.cell.x, goal.face.z - goal.cell.z);
      const cost = path.cost + stub;
      if (best !== null && cost >= best.cost) {
        continue;
      }
      best = { cost, points: simplify(dedupe([start.face, ...path.cells, goal.face])) };
    }
  }
  if (best === null) {
    return null;
  }
  return { points: best.points, samples: fillet(best.points, radius) };
}

/**
 * Replace each grid corner with a quarter-circle.
 *
 * The radius shrinks so two curves on a short leg do not meet.
 * A straight run is unchanged. A sweep that is not a right angle is left sharp.
 *
 * @param points - Orthogonal corners.
 * @param radius - Corner radius in yard units.
 * @returns The centreline, with each accepted curve sampled.
 */
export function fillet(points: readonly PlanPoint[], radius: number): PlanPoint[] {
  if (points.length < 3 || radius <= 0.02) {
    return points.slice();
  }
  const first = points[0];
  if (first === undefined) {
    return [];
  }
  const out: PlanPoint[] = [first];
  const push = (point: PlanPoint) => {
    const last = out[out.length - 1];
    if (last === undefined || Math.hypot(point.x - last.x, point.z - last.z) > 0.01) {
      out.push(point);
    }
  };
  for (let index = 1; index < points.length - 1; index += 1) {
    const prev = points[index - 1];
    const corner = points[index];
    const next = points[index + 1];
    if (prev === undefined || corner === undefined || next === undefined) {
      continue;
    }
    const inLen = Math.hypot(corner.x - prev.x, corner.z - prev.z);
    const outLen = Math.hypot(next.x - corner.x, next.z - corner.z);
    const used = Math.min(radius, inLen / 2, outLen / 2);
    if (inLen < 1e-6 || outLen < 1e-6 || used < 0.04) {
      push(corner);
      continue;
    }
    const ux = (corner.x - prev.x) / inLen;
    const uz = (corner.z - prev.z) / inLen;
    const vx = (next.x - corner.x) / outLen;
    const vz = (next.z - corner.z) / outLen;
    const ax = corner.x - ux * used;
    const az = corner.z - uz * used;
    const bx = corner.x + vx * used;
    const bz = corner.z + vz * used;
    const ox = ax + vx * used;
    const oz = az + vz * used;
    const a0 = Math.atan2(az - oz, ax - ox);
    const a1 = Math.atan2(bz - oz, bx - ox);
    let sweep = a1 - a0;
    while (sweep > Math.PI) {
      sweep -= Math.PI * 2;
    }
    while (sweep < -Math.PI) {
      sweep += Math.PI * 2;
    }
    if (Math.abs(Math.abs(sweep) - Math.PI / 2) > 0.25) {
      push(corner);
      continue;
    }
    const steps = 7;
    for (let step = 0; step <= steps; step += 1) {
      const angle = a0 + sweep * (step / steps);
      push({ x: ox + Math.cos(angle) * used, z: oz + Math.sin(angle) * used });
    }
  }
  const last = points[points.length - 1];
  if (last !== undefined) {
    push(last);
  }
  return out;
}

/**
 * A flat ribbon around a centreline, with round caps.
 *
 * Vertices stay within half the width of the centreline. The ribbon lies
 * in the ground plane at `y`.
 *
 * @param samples - Centreline. Fewer than two points draw nothing.
 * @param width - Full width in yard units.
 * @param y - Height of every vertex.
 * @returns Positions in triples and triangle indices.
 */
export function ribbonPositions(
  samples: readonly PlanPoint[],
  width: number,
  y: number,
): { positions: Float32Array; indices: Uint32Array } {
  if (samples.length < 2) {
    return { positions: new Float32Array(), indices: new Uint32Array() };
  }
  const half = width / 2;
  const left: PlanPoint[] = [];
  const right: PlanPoint[] = [];
  for (let index = 0; index < samples.length; index += 1) {
    const point = samples[index];
    if (point === undefined) {
      continue;
    }
    const tangent = tangentAt(samples, index);
    left.push({ x: point.x - tangent.z * half, z: point.z + tangent.x * half });
    right.push({ x: point.x + tangent.z * half, z: point.z - tangent.x * half });
  }
  const verts: number[] = [];
  const push = (point: PlanPoint) => {
    verts.push(point.x, y, point.z);
  };
  for (const point of left) {
    push(point);
  }
  for (const point of right) {
    push(point);
  }
  const count = left.length;
  const indices: number[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const leftHere = index;
    const leftNext = index + 1;
    const rightHere = count + index;
    const rightNext = count + index + 1;
    indices.push(leftHere, rightHere, leftNext, rightHere, rightNext, leftNext);
  }
  const last = count - 1;
  const end = samples[samples.length - 1];
  const start = samples[0];
  const leftEnd = left[last];
  const rightEnd = right[last];
  const leftStart = left[0];
  const rightStart = right[0];
  if (end !== undefined && leftEnd !== undefined && rightEnd !== undefined) {
    addCap(verts, indices, push, end, last, count + last, semicircle(end, leftEnd, rightEnd, tangentAt(samples, last)));
  }
  if (start !== undefined && rightStart !== undefined && leftStart !== undefined) {
    const back = tangentAt(samples, 0);
    addCap(verts, indices, push, start, count, 0, semicircle(start, rightStart, leftStart, { x: -back.x, z: -back.z }));
  }
  return { positions: new Float32Array(verts), indices: new Uint32Array(indices) };
}

/**
 * Fan a semicircle cap onto the ribbon.
 *
 * @param verts - Position buffer being built.
 * @param indices - Triangle indices being built.
 * @param push - Appends one ground point at the ribbon height.
 * @param center - Cap centre, on the centreline.
 * @param startIndex - First rim vertex.
 * @param endIndex - Last rim vertex.
 * @param arc - Points between the rims.
 */
function addCap(
  verts: number[],
  indices: number[],
  push: (point: PlanPoint) => void,
  center: PlanPoint,
  startIndex: number,
  endIndex: number,
  arc: PlanPoint[],
): void {
  const centerIndex = verts.length / 3;
  push(center);
  const ring = [startIndex];
  for (const point of arc) {
    ring.push(verts.length / 3);
    push(point);
  }
  ring.push(endIndex);
  for (let index = 0; index < ring.length - 1; index += 1) {
    const here = ring[index];
    const next = ring[index + 1];
    if (here === undefined || next === undefined) {
      continue;
    }
    indices.push(centerIndex, here, next);
  }
}

/**
 * Search limits around the whole group.
 *
 * @param footprints - Blocks on the yard.
 * @returns The union expanded by the pad.
 */
function searchBounds(footprints: readonly Footprint[]): Bounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const block of footprints) {
    minX = Math.min(minX, block.x);
    maxX = Math.max(maxX, block.x + block.w);
    minZ = Math.min(minZ, block.z);
    maxZ = Math.max(maxZ, block.z + block.d);
  }
  return { minX: minX - PAD, maxX: maxX + PAD, minZ: minZ - PAD, maxZ: maxZ + PAD };
}

/**
 * Grow a footprint by a margin.
 *
 * @param block - Rectangle.
 * @param pad - Margin on every side.
 * @returns The larger rectangle.
 */
function inflate(block: Rect, pad: number): Rect {
  return { x: block.x - pad, z: block.z - pad, w: block.w + pad * 2, d: block.d + pad * 2 };
}

/**
 * Report whether an axis-aligned segment cuts through a rectangle.
 *
 * Touching the edge does not count. The segment is horizontal or vertical.
 *
 * @param start - Segment start.
 * @param end - Segment end.
 * @param rect - Rectangle.
 * @returns True when the segment enters the rectangle.
 */
function segmentHits(start: PlanPoint, end: PlanPoint, rect: Rect): boolean {
  const x0 = Math.min(start.x, end.x);
  const x1 = Math.max(start.x, end.x);
  const z0 = Math.min(start.z, end.z);
  const z1 = Math.max(start.z, end.z);
  if (Math.abs(start.x - end.x) < 1e-6) {
    return start.x > rect.x && start.x < rect.x + rect.w && z1 > rect.z && z0 < rect.z + rect.d;
  }
  return start.z > rect.z && start.z < rect.z + rect.d && x1 > rect.x && x0 < rect.x + rect.w;
}

/**
 * Report whether a grid cell sits inside a block's clearance or outside the search.
 *
 * A cell on the edge of a clearance is free.
 *
 * @param cell - Cell centre.
 * @param footprints - Blocks.
 * @param limits - Search limits.
 * @returns True when the line may not use the cell.
 */
function cellBlocked(cell: PlanPoint, footprints: readonly Footprint[], limits: Bounds): boolean {
  if (cell.x < limits.minX || cell.z < limits.minZ || cell.x > limits.maxX || cell.z > limits.maxZ) {
    return true;
  }
  return footprints.some((block) => {
    const rect = inflate(block, CLEARANCE);
    return cell.x > rect.x && cell.x < rect.x + rect.w && cell.z > rect.z && cell.z < rect.z + rect.d;
  });
}

/**
 * Report whether a stub crosses some other block's clearance.
 *
 * @param start - Segment start.
 * @param end - Segment end.
 * @param selfId - Block the stub is allowed to leave.
 * @param footprints - Blocks.
 * @returns True when another block is in the way.
 */
function hitsOthers(start: PlanPoint, end: PlanPoint, selfId: string, footprints: readonly Footprint[]): boolean {
  return footprints.some((block) => block.id !== selfId && segmentHits(start, end, inflate(block, CLEARANCE)));
}

/**
 * Drop a repeated neighbour.
 *
 * @param points - Points.
 * @returns The same points without neighbours closer than a cell.
 */
function dedupe(points: PlanPoint[]): PlanPoint[] {
  const out: PlanPoint[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last === undefined || Math.hypot(point.x - last.x, point.z - last.z) > 0.01) {
      out.push(point);
    }
  }
  return out;
}

/**
 * Drop points that lie on a straight grid run.
 *
 * A reversal is kept, so a doubled-back run is not cut across an obstacle.
 *
 * @param points - Orthogonal points.
 * @returns Corners only.
 */
function simplify(points: PlanPoint[]): PlanPoint[] {
  if (points.length < 3) {
    return points.slice();
  }
  const first = points[0];
  if (first === undefined) {
    return [];
  }
  const out: PlanPoint[] = [first];
  for (let index = 1; index < points.length - 1; index += 1) {
    const start = out[out.length - 1];
    const middle = points[index];
    const end = points[index + 1];
    if (start === undefined || middle === undefined || end === undefined) {
      continue;
    }
    const abx = middle.x - start.x;
    const abz = middle.z - start.z;
    const bcx = end.x - middle.x;
    const bcz = end.z - middle.z;
    const cross = abx * bcz - abz * bcx;
    const dot = abx * bcx + abz * bcz;
    if (Math.abs(cross) > 1e-4 || dot < 0) {
      out.push(middle);
    }
  }
  const last = points[points.length - 1];
  if (last !== undefined) {
    out.push(last);
  }
  return out;
}

/**
 * Push a heap entry and keep the smallest f at the front.
 *
 * @param heap - Heap of search nodes.
 * @param item - Node with an f score.
 */
function heapPush(heap: SearchNode[], item: SearchNode): void {
  heap.push(item);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    const parentNode = heap[parent];
    const node = heap[index];
    if (parentNode === undefined || node === undefined || parentNode.f <= node.f) {
      break;
    }
    heap[parent] = node;
    heap[index] = parentNode;
    index = parent;
  }
}

/**
 * Remove the node with the smallest f.
 *
 * @param heap - Heap of search nodes. Must not be empty.
 * @returns The removed node.
 */
function heapPop(heap: SearchNode[]): SearchNode {
  const top = heap[0];
  const last = heap.pop();
  if (top === undefined || last === undefined) {
    throw new Error("empty heap");
  }
  if (heap.length > 0) {
    heap[0] = last;
    let index = 0;
    for (;;) {
      let smallest = index;
      const left = index * 2 + 1;
      const right = left + 1;
      if (left < heap.length && (heap[left]?.f ?? Infinity) < (heap[smallest]?.f ?? Infinity)) {
        smallest = left;
      }
      if (right < heap.length && (heap[right]?.f ?? Infinity) < (heap[smallest]?.f ?? Infinity)) {
        smallest = right;
      }
      if (smallest === index) {
        break;
      }
      const swap = heap[smallest];
      const current = heap[index];
      if (swap === undefined || current === undefined) {
        break;
      }
      heap[smallest] = current;
      heap[index] = swap;
      index = smallest;
    }
  }
  return top;
}

/**
 * Find a grid path that stays outside every block.
 *
 * Movement is one cell north, south, east, or west. A turn adds cost.
 *
 * @param start - Start cell centre.
 * @param goal - Goal cell centre.
 * @param footprints - Blocks.
 * @param limits - Search limits.
 * @returns Cells and cost, or null when no path exists.
 */
function astar(
  start: PlanPoint,
  goal: PlanPoint,
  footprints: readonly Footprint[],
  limits: Bounds,
): { cells: PlanPoint[]; cost: number } | null {
  const sx = Math.round(start.x / STEP);
  const sz = Math.round(start.z / STEP);
  const gx = Math.round(goal.x / STEP);
  const gz = Math.round(goal.z / STEP);
  if (sx === gx && sz === gz) {
    return { cells: [{ x: sx * STEP, z: sz * STEP }], cost: 0 };
  }
  const best = new Map<string, number>();
  const prev = new Map<string, string>();
  const startKey = `${sx},${sz},-1`;
  best.set(startKey, 0);
  const heap: SearchNode[] = [];
  heapPush(heap, { f: 0, g: 0, ix: sx, iz: sz, dir: -1 });
  while (heap.length > 0) {
    const node = heapPop(heap);
    const key = `${node.ix},${node.iz},${node.dir}`;
    if (node.g !== best.get(key)) {
      continue;
    }
    if (node.ix === gx && node.iz === gz) {
      const cells: PlanPoint[] = [];
      let cursor: string | undefined = key;
      while (cursor !== undefined) {
        const parts = cursor.split(",");
        cells.push({ x: Number(parts[0]) * STEP, z: Number(parts[1]) * STEP });
        cursor = prev.get(cursor);
      }
      cells.reverse();
      return { cells, cost: node.g };
    }
    for (let dir = 0; dir < DIRECTIONS.length; dir += 1) {
      const step = DIRECTIONS[dir];
      if (step === undefined) {
        continue;
      }
      const ix = node.ix + step.x;
      const iz = node.iz + step.z;
      if (cellBlocked({ x: ix * STEP, z: iz * STEP }, footprints, limits)) {
        continue;
      }
      const turn = node.dir !== -1 && node.dir !== dir ? TURN : 0;
      const g = node.g + STEP + turn;
      const nextKey = `${ix},${iz},${dir}`;
      const known = best.get(nextKey);
      if (known !== undefined && g >= known) {
        continue;
      }
      best.set(nextKey, g);
      prev.set(nextKey, key);
      const h = (Math.abs(ix - gx) + Math.abs(iz - gz)) * STEP;
      heapPush(heap, { f: g + h, g, ix, iz, dir });
    }
  }
  return null;
}

/**
 * A point just outside one face, nearest the middle, with a clear exit.
 *
 * @param block - Block the line starts or ends on.
 * @param footprints - Blocks.
 * @param limits - Search limits.
 * @returns Up to four ports, one per open side.
 */
function ports(
  block: Footprint,
  footprints: readonly Footprint[],
  limits: Bounds,
): { face: PlanPoint; cell: PlanPoint }[] {
  const sides: { axis: "x" | "z"; sign: number; edge: number; face: number; a0: number; a1: number }[] = [
    { axis: "z", sign: -1, edge: block.z - CLEARANCE, face: block.z, a0: block.x, a1: block.x + block.w },
    {
      axis: "z",
      sign: 1,
      edge: block.z + block.d + CLEARANCE,
      face: block.z + block.d,
      a0: block.x,
      a1: block.x + block.w,
    },
    {
      axis: "x",
      sign: 1,
      edge: block.x + block.w + CLEARANCE,
      face: block.x + block.w,
      a0: block.z,
      a1: block.z + block.d,
    },
    { axis: "x", sign: -1, edge: block.x - CLEARANCE, face: block.x, a0: block.z, a1: block.z + block.d },
  ];
  const found: { face: PlanPoint; cell: PlanPoint }[] = [];
  for (const side of sides) {
    const fixed = side.sign > 0 ? Math.ceil((side.edge + 1e-4) / STEP) : Math.floor((side.edge - 1e-4) / STEP);
    const middle = (side.a0 + side.a1) / 2;
    const cells: { face: PlanPoint; cell: PlanPoint; jog: number }[] = [];
    for (let along = Math.ceil(side.a0 / STEP); along <= Math.floor(side.a1 / STEP); along += 1) {
      const cell = side.axis === "z" ? { x: along * STEP, z: fixed * STEP } : { x: fixed * STEP, z: along * STEP };
      if (cellBlocked(cell, footprints, limits)) {
        continue;
      }
      const face = side.axis === "z" ? { x: cell.x, z: side.face } : { x: side.face, z: cell.z };
      if (hitsOthers(face, cell, block.id, footprints)) {
        continue;
      }
      cells.push({ face, cell, jog: Math.abs(along * STEP - middle) });
    }
    cells.sort((left, right) => left.jog - right.jog);
    const best = cells[0];
    if (best !== undefined) {
      found.push({ face: best.face, cell: best.cell });
    }
  }
  return found;
}

/**
 * Unit tangent at one sample.
 *
 * @param samples - Centreline.
 * @param index - Sample index.
 * @returns Unit x and z. A zero length falls back to +X.
 */
function tangentAt(samples: readonly PlanPoint[], index: number): PlanPoint {
  const prev = samples[Math.max(0, index - 1)];
  const next = samples[Math.min(samples.length - 1, index + 1)];
  if (prev === undefined || next === undefined) {
    return { x: 1, z: 0 };
  }
  let x = next.x - prev.x;
  let z = next.z - prev.z;
  const length = Math.hypot(x, z) || 1;
  x /= length;
  z /= length;
  return { x, z };
}

/**
 * Points of a semicircle from one rim to the other, bulging outward.
 *
 * @param center - Cap centre.
 * @param start - First rim point.
 * @param end - Second rim point.
 * @param outward - Direction the cap should bulge.
 * @returns Points between the rims.
 */
function semicircle(center: PlanPoint, start: PlanPoint, end: PlanPoint, outward: PlanPoint): PlanPoint[] {
  const radius = Math.hypot(start.x - center.x, start.z - center.z);
  const a0 = Math.atan2(start.z - center.z, start.x - center.x);
  const a1 = Math.atan2(end.z - center.z, end.x - center.x);
  let sweep = a1 - a0;
  while (sweep <= -Math.PI) {
    sweep += Math.PI * 2;
  }
  while (sweep > Math.PI) {
    sweep -= Math.PI * 2;
  }
  const mid = a0 + sweep / 2;
  if (Math.cos(mid) * outward.x + Math.sin(mid) * outward.z < 0) {
    sweep += sweep > 0 ? -Math.PI * 2 : Math.PI * 2;
  }
  const points: PlanPoint[] = [];
  const steps = 6;
  for (let step = 1; step < steps; step += 1) {
    const angle = a0 + sweep * (step / steps);
    points.push({ x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius });
  }
  return points;
}
