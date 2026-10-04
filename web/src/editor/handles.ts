import { resizeAxis, snapPoint } from "./edit";
import { localAxis } from "../yard/poses";
import type { SceneObject } from "../yard/types";

/** One world-space point or direction. */
export type Vec3 = [number, number, number];

/**
 * Change one edge by a drag along that axis.
 *
 * The opposite face stays put, including after the block has been turned.
 * The length snaps and stays within 1..64. The stored corner snaps too.
 *
 * @param start - Block as it was when the drag began.
 * @param axis - Local edge being pulled.
 * @param delta - World distance along that edge since the drag began.
 * @returns The resized block.
 */
export function resizeFromAxisDrag(start: SceneObject, axis: "x" | "y" | "z", delta: number): SceneObject {
  const resized = resizeAxis(start, axis, start.size[axis] + delta);
  const deltaSize = resized.size[axis] - start.size[axis];
  if (deltaSize === 0) {
    return resized;
  }
  const direction = localAxis(start.facing, axis);
  const half = deltaSize / 2;
  return {
    ...resized,
    position: snapPoint({
      x: start.position.x + start.size.x / 2 + direction[0] * half - resized.size.x / 2,
      y: start.position.y + start.size.y / 2 + direction[1] * half - resized.size.y / 2,
      z: start.position.z + start.size.z / 2 + direction[2] * half - resized.size.z / 2,
    }),
  };
}

/**
 * Distance from `start` to `point` along a direction.
 *
 * @param start - Point where the drag began, on the drag plane.
 * @param point - Point under the pointer now.
 * @param axis - Direction of the handle. It does not need to be unit length.
 * @returns Signed distance. Positive moves with the direction.
 */
export function dragAlongAxis(start: Vec3, point: Vec3, axis: Vec3): number {
  const direction = unit(axis);
  return dot(sub(point, start), direction);
}

/**
 * Normal of the plane a size handle drags on.
 *
 * The plane contains the axis and faces the camera. When the camera looks
 * straight along the axis, the normal falls back to a perpendicular.
 *
 * @param axis - Handle direction.
 * @param viewDir - Camera look direction.
 * @returns A unit normal.
 */
export function axisPlaneNormal(axis: Vec3, viewDir: Vec3): Vec3 {
  const direction = unit(axis);
  const along = dot(viewDir, direction);
  const perp = sub(viewDir, scale(direction, along));
  if (length(perp) < 1e-4) {
    const helper: Vec3 = Math.abs(direction[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    return unit(cross(direction, helper));
  }
  return unit(perp);
}

/**
 * Where a ray meets a plane.
 *
 * @param rayOrigin - Start of the ray.
 * @param rayDir - Ray direction. It does not need to be unit length.
 * @param planeOrigin - A point on the plane.
 * @param planeNormal - Plane normal.
 * @returns The hit, or null when the ray is parallel or points away.
 */
export function rayPlanePoint(
  rayOrigin: Vec3,
  rayDir: Vec3,
  planeOrigin: Vec3,
  planeNormal: Vec3,
): Vec3 | null {
  const denom = dot(rayDir, planeNormal);
  if (Math.abs(denom) < 1e-6) {
    return null;
  }
  const t = dot(sub(planeOrigin, rayOrigin), planeNormal) / denom;
  if (t < 0) {
    return null;
  }
  return add(rayOrigin, scale(rayDir, t));
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(value: Vec3, factor: number): Vec3 {
  return [value[0] * factor, value[1] * factor, value[2] * factor];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function length(value: Vec3): number {
  return Math.hypot(value[0], value[1], value[2]);
}

function unit(value: Vec3): Vec3 {
  const span = length(value);
  return [value[0] / span, value[1] / span, value[2] / span];
}
