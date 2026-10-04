import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { facingRadians } from "../yard/poses";
import { axisPlaneNormal, dragAlongAxis, rayPlanePoint, resizeFromAxisDrag } from "./handles";
import type { SceneObject } from "../yard/types";

const block: SceneObject = {
  id: "zone-garden",
  type: "zone",
  name: "Garden",
  position: { x: 2, y: 0, z: 4 },
  size: { x: 4, y: 2, z: 3 },
  facing: 0,
  colour: "green",
};

describe("resizeFromAxisDrag", () => {
  it("grows one edge from the minimum corner and clamps it", () => {
    const grown = resizeFromAxisDrag(block, "x", 1.4);
    expect(grown.size).toEqual({ x: 5, y: 2, z: 3 });
    expect(grown.position).toEqual(block.position);
    const shrunk = resizeFromAxisDrag(block, "y", -10);
    expect(shrunk.size.y).toBe(1);
    expect(shrunk.position.y).toBe(0);
  });

  it("keeps the opposite face put after a quarter turn", () => {
    const turned: SceneObject = { ...block, facing: 90 };
    const before = worldFace(turned, "x", -1);
    const grown = resizeFromAxisDrag(turned, "x", 2);
    expect(grown.size.x).toBe(6);
    expect(worldFace(grown, "x", -1).distanceTo(before)).toBeLessThan(1e-6);
    const moved = worldFace(grown, "x", 1).sub(worldFace(turned, "x", 1));
    expect(moved.z).toBeLessThan(-1.5);
    expect(Math.abs(moved.x)).toBeLessThan(1e-6);
  });
});

function worldFace(object: SceneObject, axis: "x" | "y" | "z", sign: 1 | -1): THREE.Vector3 {
  const group = new THREE.Group();
  group.position.set(
    object.position.x + object.size.x / 2,
    object.position.y + object.size.y / 2,
    object.position.z + object.size.z / 2,
  );
  group.rotation.y = facingRadians(object.facing);
  const half = object.size[axis] / 2;
  const local = new THREE.Vector3();
  if (axis === "x") {
    local.set(sign * half, 0, 0);
  } else if (axis === "y") {
    local.set(0, sign * half, 0);
  } else {
    local.set(0, 0, sign * half);
  }
  return group.localToWorld(local);
}

describe("dragAlongAxis", () => {
  it("measures the signed distance along the handle", () => {
    expect(dragAlongAxis([0, 0, 0], [2, 3, 0], [1, 0, 0])).toBeCloseTo(2);
    expect(dragAlongAxis([0, 0, 0], [2, 3, 0], [0, 1, 0])).toBeCloseTo(3);
    expect(dragAlongAxis([1, 0, 0], [0, 0, 0], [2, 0, 0])).toBeCloseTo(-1);
  });
});

describe("axis drag plane", () => {
  it("hits the plane facing the camera and reads the axis distance", () => {
    const normal = axisPlaneNormal([1, 0, 0], [0, 0, -1]);
    expect(normal[2]).toBeCloseTo(-1);
    const hit = rayPlanePoint([2, 0, 5], [0, 0, -1], [0, 0, 0], normal);
    expect(hit).not.toBeNull();
    expect(dragAlongAxis([0, 0, 0], hit ?? [0, 0, 0], [1, 0, 0])).toBeCloseTo(2);
  });

  it("still has a normal when the camera looks along the axis", () => {
    const normal = axisPlaneNormal([0, 1, 0], [0, 1, 0]);
    expect(Math.hypot(normal[0], normal[1], normal[2])).toBeCloseTo(1);
    expect(Math.abs(normal[1])).toBeLessThan(0.1);
  });
});
