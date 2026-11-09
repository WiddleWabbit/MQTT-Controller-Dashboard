import type { BindingItem, BoxDescriptor, CameraPose, Facing, YardLayout } from "./types";

/**
 * Quarter turn about +Y, in radians, for a stored facing.
 *
 * This is the only conversion from a facing value to a rotation.
 * Facing 0 is 0. Facing 90 is a right-handed quarter turn.
 *
 * @param facing - 0, 90, 180, or 270.
 * @returns Radians for `rotation.y`.
 */
export function facingRadians(facing: Facing): number {
  return (facing * Math.PI) / 180;
}

const FRONT: Record<Facing, [number, number, number]> = {
  0: [0, 0, -1],
  90: [-1, 0, 0],
  180: [0, 0, 1],
  270: [1, 0, 0],
};

/**
 * World direction of one local edge.
 *
 * Taken from the front normal, which is local −Z. Local +X is front × up.
 * Local +Z points the other way. Local +Y is world up. Facing 90 sends
 * local +X along world −Z.
 *
 * @param facing - 0, 90, 180, or 270.
 * @param axis - Edge of the block.
 * @returns A unit world direction.
 */
export function localAxis(facing: Facing, axis: "x" | "y" | "z"): [number, number, number] {
  if (axis === "y") {
    return [0, 1, 0];
  }
  const front = FRONT[facing];
  if (axis === "z") {
    return [-front[0], -front[1], -front[2]];
  }
  return [-front[2], 0, front[0]];
}

/**
 * Turn a layout document into boxes.
 *
 * The position is the minimum corner. Nothing in the result is an address
 * of a model file.
 *
 * @param layout - Parsed yard document.
 * @returns One descriptor per object, in document order.
 */
export function blocksFromLayout(layout: YardLayout): BoxDescriptor[] {
  return layout.objects.map((object) => ({
    id: object.id,
    type: object.type,
    name: object.name,
    position: [object.position.x, object.position.y, object.position.z],
    size: [object.size.x, object.size.y, object.size.z],
    facing: object.facing,
    colour: object.colour,
    shape: object.shape ?? "box",
    profile: object.profile ?? { kind: "flat" },
    ...(object.shape === "thin-pots"
      ? { potsAcross: object.pots_across ?? 4, potRows: object.pot_rows ?? 3 }
      : {}),
    ...(object.shape === "trellis" || object.shape === "tree" || object.shape === "shrub"
      ? { growth: object.growth ?? "full" }
      : {}),
    ...(object.shape === "trellis" ? { uprights: object.uprights ?? 8 } : {}),
    ...(object.roof === undefined ? {} : { roof: object.roof }),
    ...(object.extends_yard === true ? { extendsYard: true } : {}),
    ...(object.outline === undefined ? {} : { outline: object.outline }),
    ...(object.open === undefined || object.open.length === 0 ? {} : { open: object.open }),
  }));
}

/**
 * Whether a block joins the lawn and the home frame.
 *
 * A building stays out unless the operator extends the yard. Every other
 * block counts.
 *
 * @param object - One box from the layout.
 * @returns True when the ground and the home pose include it.
 */
export function countsTowardYard(object: BoxDescriptor): boolean {
  return object.type !== "building" || object.extendsYard === true;
}

/**
 * Ground width and depth for a set of boxes.
 *
 * An empty yard is 32 by 32. Otherwise the ground covers the rotated
 * footprints plus a margin of 4 on every side, and is still at least 32.
 * A building is left out unless it extends the yard.
 *
 * @param objects - Boxes already taken from the layout.
 * @returns Width, depth, and the centre of the ground on X and Z.
 */
export function groundSize(objects: readonly BoxDescriptor[]): {
  width: number;
  depth: number;
  centerX: number;
  centerZ: number;
} {
  const framed = objects.filter(countsTowardYard);
  if (framed.length === 0) {
    return { width: 32, depth: 32, centerX: 0, centerZ: 0 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const object of framed) {
    const box = footprint(object);
    minX = Math.min(minX, box.minX);
    maxX = Math.max(maxX, box.maxX);
    minZ = Math.min(minZ, box.minZ);
    maxZ = Math.max(maxZ, box.maxZ);
  }
  return {
    width: Math.max(32, maxX - minX + 8),
    depth: Math.max(32, maxZ - minZ + 8),
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
  };
}

/**
 * Orthographic home pose.
 *
 * The camera sits on the +X +Y +Z side of the scene. Pitch is asin(1 / sqrt(3)).
 *
 * @param objects - Boxes to frame. An empty list still frames the ground.
 * @returns Pose looking at the scene centre.
 */
export function homePose(objects: BoxDescriptor[]): CameraPose {
  const ground = groundSize(objects);
  const framed = objects.filter(countsTowardYard);
  let minY = 0;
  let maxY = 0;
  if (framed.length > 0) {
    minY = Number.POSITIVE_INFINITY;
    maxY = Number.NEGATIVE_INFINITY;
    for (const object of framed) {
      const box = footprint(object);
      const rise = object.type === "building" ? (object.roof?.rise ?? 0) : 0;
      minY = Math.min(minY, box.minY);
      maxY = Math.max(maxY, box.maxY + rise);
    }
  }
  const target: [number, number, number] = [ground.centerX, (minY + maxY) / 2, ground.centerZ];
  const direction = normalize([1, 1, 1]);
  const distance = Math.max(ground.width, ground.depth, maxY - minY, 1) * 2;
  const position = add(target, scale(direction, distance));
  const corners = boxCorners(ground.centerX, ground.centerZ, ground.width, ground.depth, minY, maxY);
  const frame = project(position, target, corners);
  return {
    position,
    target,
    up: [0, 1, 0],
    zoom: 1 / Math.max(frame[0], frame[1], 1e-6),
    frame,
  };
}

/**
 * Orthographic pose on the object's front normal.
 *
 * Up is +Y. The face is framed with a padding factor of 1.4.
 *
 * @param object - The block whose front face is shown.
 * @returns Pose looking at the block centre from outside that face.
 */
export function frontPose(object: BoxDescriptor): CameraPose {
  const [px, py, pz] = object.position;
  const [sx, sy, sz] = object.size;
  const target: [number, number, number] = [px + sx / 2, py + sy / 2, pz + sz / 2];
  const normal = FRONT[object.facing];
  const distance = Math.max(sx, sy, sz, 1) * 2;
  const sideways = object.facing === 90 || object.facing === 270;
  const halfW = ((sideways ? sz : sx) / 2) * 1.4;
  const halfH = (sy / 2) * 1.4;
  return {
    position: add(target, scale(normal, distance)),
    target,
    up: [0, 1, 0],
    zoom: 1 / Math.max(halfW, halfH, 1e-6),
    frame: [halfW, halfH],
  };
}

/** Ground kept in frame around a focused block, in yard units. */
const TANK_GROUND_MARGIN = 2;

/**
 * Orthographic close-up of one block on the home diagonal.
 *
 * Pitch stays `asin(1 / sqrt(3))`, so the ground has area. The frame covers
 * the block plus two yard units of ground on every side. A tank page uses
 * this so the open top stays visible. A zone, pump, or controller uses it too.
 *
 * @param object - The block to frame.
 * @returns Pose aimed below the block's mid height.
 */
export function focusPose(object: BoxDescriptor): CameraPose {
  const [px, py, pz] = object.position;
  const [sx, sy, sz] = object.size;
  const target: [number, number, number] = [px + sx / 2, py + sy * 0.42, pz + sz / 2];
  const direction = normalize([1, 1, 1]);
  const distance = Math.max(sx, sy, sz, 1) * 3;
  const position = add(target, scale(direction, distance));
  const swapped = object.facing === 90 || object.facing === 270;
  const halfX = (swapped ? sz : sx) / 2 + TANK_GROUND_MARGIN;
  const halfZ = (swapped ? sx : sz) / 2 + TANK_GROUND_MARGIN;
  const corners = boxCorners(px + sx / 2, pz + sz / 2, halfX * 2, halfZ * 2, py, py + sy);
  const frame = project(position, target, corners);
  return {
    position,
    target,
    up: [0, 1, 0],
    zoom: 1 / Math.max(frame[0], frame[1], 1e-6),
    frame: [frame[0] * 1.08, frame[1] * 1.08],
  };
}

/**
 * Pixel shift that moves a framed subject into the open part of the page.
 *
 * Above 700px the card sits on the left: 100px in, and up to 440px wide.
 * At 700px and below the card sits on the bottom, at most 42 percent of
 * the height plus 12px. The shift is half of that covered span.
 *
 * @param widthPx - Canvas width.
 * @param heightPx - Canvas height.
 * @returns Pixels toward screen-right and screen-up. Both are 0 when the size is empty.
 */
export function cardShift(widthPx: number, heightPx: number): { rightPx: number; upPx: number } {
  if (widthPx <= 0 || heightPx <= 0) {
    return { rightPx: 0, upPx: 0 };
  }
  if (widthPx <= 700) {
    const card = Math.min(heightPx * 0.42 + 12, heightPx * 0.5);
    return { rightPx: 0, upPx: card / 2 };
  }
  const sheetLeft = Math.min(widthPx - 80, 100 + Math.min(440, widthPx - 132));
  return { rightPx: Math.max(0, sheetLeft) / 2, upPx: 0 };
}

/**
 * Move a pose so its previous target sits in the open part of the page.
 *
 * The view direction and the frame stay put. The look-at point moves
 * opposite the shift, which carries the subject the other way on screen.
 *
 * @param pose - Pose to shift.
 * @param widthPx - Canvas width.
 * @param heightPx - Canvas height.
 * @returns The shifted pose, or `pose` itself when there is nothing to move.
 */
export function shiftAside(pose: CameraPose, widthPx: number, heightPx: number): CameraPose {
  const shift = cardShift(widthPx, heightPx);
  if (shift.rightPx === 0 && shift.upPx === 0) {
    return pose;
  }
  const aspect = widthPx / Math.max(heightPx, 1);
  const halfHeight = Math.max(pose.frame[1], pose.frame[0] / Math.max(aspect, 0.01));
  const backward = normalize(sub(pose.position, pose.target));
  const right = normalize(cross([0, 1, 0], backward));
  const up = cross(backward, right);
  const delta = add(
    scale(right, -(2 * halfHeight * aspect) * (shift.rightPx / widthPx)),
    scale(up, -(2 * halfHeight) * (shift.upPx / heightPx)),
  );
  return {
    ...pose,
    position: add(pose.position, delta),
    target: add(pose.target, delta),
  };
}

/**
 * Report whether a world point lies inside a pose's frame.
 *
 * @param pose - Camera pose.
 * @param point - World point.
 * @returns True when both view axes fall inside the frame.
 */
export function poseContains(pose: CameraPose, point: [number, number, number]): boolean {
  const backward = normalize(sub(pose.position, pose.target));
  const right = normalize(cross([0, 1, 0], backward));
  const up = cross(backward, right);
  const relative = sub(point, pose.target);
  return (
    Math.abs(dot(relative, right)) <= pose.frame[0] + 1e-6 &&
    Math.abs(dot(relative, up)) <= pose.frame[1] + 1e-6
  );
}

/**
 * Smoothstep from pose a to pose b.
 *
 * @param a - Pose at t = 0.
 * @param b - Pose at t = 1.
 * @param t - Progress, 0..1, over 600 ms. Values outside that clamp.
 * @returns The interpolated pose. The endpoints are exactly `a` and `b`.
 */
export function lerpPose(a: CameraPose, b: CameraPose, t: number): CameraPose {
  if (t <= 0) {
    return a;
  }
  if (t >= 1) {
    return b;
  }
  const smooth = t * t * (3 - 2 * t);
  return {
    position: mix(a.position, b.position, smooth),
    target: mix(a.target, b.target, smooth),
    up: mix(a.up, b.up, smooth),
    zoom: a.zoom + (b.zoom - a.zoom) * smooth,
    frame: mix(a.frame, b.frame, smooth),
  };
}

/**
 * Edit mode is for an authenticated pointer, not a narrow phone.
 *
 * @param widthPx - Viewport width.
 * @param authenticated - Whether an operator is signed in.
 * @returns True only when both the width is above 768 and the operator is signed in.
 */
export function editModeAvailable(widthPx: number, authenticated: boolean): boolean {
  return authenticated && widthPx > 768;
}

/**
 * Objects to recolour when a controller block is selected.
 *
 * @param selectedId - Selected object, or null.
 * @param objects - Layout objects.
 * @param bindings - Binding rows.
 * @returns Ids whose binding uses the selected controller's prefix.
 *   Empty when the selection is not a bound controller.
 */
export function highlightedObjectIds(
  selectedId: string | null,
  objects: { id: string; type: string }[],
  bindings: BindingItem[],
): string[] {
  if (selectedId === null) {
    return [];
  }
  const selected = objects.find((object) => object.id === selectedId);
  if (selected === undefined || selected.type !== "controller") {
    return [];
  }
  const controller = bindings.find(
    (item) => item.object_id === selectedId && item.kind === "controller",
  );
  if (controller === undefined) {
    return [];
  }
  return objects
    .filter((object) =>
      bindings.some((item) => item.object_id === object.id && item.prefix === controller.prefix),
    )
    .map((object) => object.id);
}

/**
 * Replace the binding for one channel, or clear it.
 *
 * @param items - Current rows.
 * @param objectId - Object to attach. An empty string clears the channel.
 * @param target - Hardware the dropdown refers to.
 * @returns The next whole set. The previous object on that channel is released,
 *   and the chosen object leaves whatever it was linked to before.
 */
export function assignHardware(
  items: BindingItem[],
  objectId: string,
  target: Pick<BindingItem, "prefix" | "slot" | "channel" | "kind">,
): BindingItem[] {
  if (objectId === "") {
    return items.filter((item) => !sameHardware(item, target));
  }
  const kept = items.filter((item) => item.object_id !== objectId && !sameHardware(item, target));
  return [
    ...kept,
    {
      object_id: objectId,
      prefix: target.prefix,
      slot: target.slot,
      channel: target.channel,
      kind: target.kind,
    },
  ];
}

function footprint(object: BoxDescriptor): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} {
  const [px, py, pz] = object.position;
  const [sx, sy, sz] = object.size;
  const centerX = px + sx / 2;
  const centerY = py + sy / 2;
  const centerZ = pz + sz / 2;
  const swapped = object.facing === 90 || object.facing === 270;
  const halfX = (swapped ? sz : sx) / 2;
  const halfZ = (swapped ? sx : sz) / 2;
  return {
    minX: centerX - halfX,
    maxX: centerX + halfX,
    minY: centerY - sy / 2,
    maxY: centerY + sy / 2,
    minZ: centerZ - halfZ,
    maxZ: centerZ + halfZ,
  };
}

function boxCorners(
  centerX: number,
  centerZ: number,
  width: number,
  depth: number,
  minY: number,
  maxY: number,
): [number, number, number][] {
  const halfW = width / 2;
  const halfD = depth / 2;
  const corners: [number, number, number][] = [];
  for (const y of [minY, maxY]) {
    for (const x of [centerX - halfW, centerX + halfW]) {
      for (const z of [centerZ - halfD, centerZ + halfD]) {
        corners.push([x, y, z]);
      }
    }
  }
  return corners;
}

function project(
  position: [number, number, number],
  target: [number, number, number],
  corners: [number, number, number][],
): [number, number] {
  const backward = normalize(sub(position, target));
  const right = normalize(cross([0, 1, 0], backward));
  const up = cross(backward, right);
  let halfW = 0;
  let halfH = 0;
  for (const corner of corners) {
    const relative = sub(corner, target);
    halfW = Math.max(halfW, Math.abs(dot(relative, right)));
    halfH = Math.max(halfH, Math.abs(dot(relative, up)));
  }
  return [halfW, halfH];
}

function sameHardware(
  item: BindingItem,
  target: Pick<BindingItem, "prefix" | "slot" | "channel" | "kind">,
): boolean {
  if (item.kind !== target.kind || item.prefix !== target.prefix) {
    return false;
  }
  if (target.kind === "controller") {
    return true;
  }
  return item.slot === target.slot && item.channel === target.channel;
}

function add(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(value: [number, number, number], factor: number): [number, number, number] {
  return [value[0] * factor, value[1] * factor, value[2] * factor];
}

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(value: [number, number, number]): [number, number, number] {
  const length = Math.hypot(value[0], value[1], value[2]);
  return [value[0] / length, value[1] / length, value[2] / length];
}

function mix<T extends readonly number[]>(a: T, b: T, t: number): T {
  return a.map((value, index) => value + ((b[index] ?? value) - value) * t) as unknown as T;
}
