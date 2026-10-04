import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildGizmo } from "./gizmo";
import type { BoxDescriptor } from "../yard/types";

const block: BoxDescriptor = {
  id: "zone-garden",
  type: "zone",
  name: "Garden",
  position: [0, 0, 0],
  size: [4, 2, 3],
  facing: 0,
  colour: "green",
};

function arrowDirection(gizmo: THREE.Object3D, name: string): THREE.Vector3 {
  const handle = gizmo.getObjectByName(name);
  if (handle === undefined) {
    throw new Error(name);
  }
  handle.updateWorldMatrix(true, true);
  return new THREE.Vector3(0, 1, 0).transformDirection(handle.matrixWorld);
}

describe("buildGizmo", () => {
  it("puts one handle on each axis, a move handle, and two rotate buttons", () => {
    const gizmo = buildGizmo(block);
    for (const name of ["bounds", "size-x", "size-y", "size-z", "move", "rotate-cw", "rotate-ccw"]) {
      expect(gizmo.getObjectByName(name)).toBeDefined();
    }
    gizmo.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        expect(object.castShadow).toBe(false);
      }
    });
    const sizeX = gizmo.getObjectByName("size-x");
    expect(sizeX?.userData.handle).toBe("size-x");
    expect(gizmo.getObjectByName("move")?.userData.handle).toBe("move");
  });

  it("points each size arrow along that local edge, including after a quarter turn", () => {
    const gizmo = buildGizmo(block);
    gizmo.updateMatrixWorld(true);
    const x = arrowDirection(gizmo, "size-x");
    const y = arrowDirection(gizmo, "size-y");
    const z = arrowDirection(gizmo, "size-z");
    expect(x.x).toBeGreaterThan(0.9);
    expect(y.y).toBeGreaterThan(0.9);
    expect(z.z).toBeGreaterThan(0.9);

    const turned = buildGizmo({ ...block, facing: 90 });
    turned.updateMatrixWorld(true);
    const turnedX = arrowDirection(turned, "size-x");
    expect(turnedX.z).toBeLessThan(-0.9);
    expect(Math.abs(turnedX.x)).toBeLessThan(0.1);
  });
});
