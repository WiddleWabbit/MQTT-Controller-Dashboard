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
  it("puts one handle on each axis, a move handle, and one rotate button", () => {
    const gizmo = buildGizmo(block);
    for (const name of ["bounds", "size-x", "size-y", "size-z", "move", "rotate"]) {
      expect(gizmo.getObjectByName(name)).toBeDefined();
    }
    expect(gizmo.getObjectByName("rotate-ccw")).toBeUndefined();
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

  it("paints the handles in a translucent colour and keeps them in view", () => {
    const gizmo = buildGizmo(block);
    gizmo.updateMatrixWorld(true);
    gizmo.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) {
        return;
      }
      const material = object.material;
      if (!(material instanceof THREE.MeshBasicMaterial) || material.opacity === 0) {
        return;
      }
      expect(material.transparent).toBe(true);
      expect(material.opacity).toBeGreaterThan(0.6);
      expect(material.opacity).toBeLessThan(1);
      expect(material.color.getHex()).not.toBe(0xffffff);
    });

    const rotate = offsetFromCenter(gizmo, "rotate");
    expect(rotate.x).toBeGreaterThan(block.size[0] / 2);
    expect(rotate.y).toBeGreaterThan(block.size[1] / 2);

    for (const name of ["move-x", "move-z"]) {
      expect(Math.abs(arrowDirection(gizmo, name).y)).toBeLessThan(0.15);
    }
    const facingAway = buildGizmo({ ...block, facing: 180 });
    for (const built of [gizmo, facingAway]) {
      const move = offsetFromCenter(built, "move");
      expect(move.y).toBeGreaterThan(block.size[1] / 2);
      expect(move.x).toBeGreaterThan(0.4);
      expect(move.z).toBeGreaterThan(0.4);
    }
  });

  it("keeps the move handle on the camera side after the view turns around", () => {
    const turned = buildGizmo(block, [-1, 1, -1]);
    turned.updateMatrixWorld(true);
    const move = offsetFromCenter(turned, "move");
    expect(move.x).toBeLessThan(-0.4);
    expect(move.z).toBeLessThan(-0.4);
    expect(move.y).toBeGreaterThan(block.size[1] / 2);

    const overhead = offsetFromCenter(buildGizmo(block, [0, 1, 0]), "move");
    expect(overhead.x).toBeGreaterThan(0.4);
    expect(overhead.z).toBeGreaterThan(0.4);
  });

  it("draws the outline and the arrows in front of the shell", () => {
    const gizmo = buildGizmo(block);
    const bounds = gizmo.getObjectByName("bounds");
    expect(bounds).toBeInstanceOf(THREE.LineSegments);
    if (!(bounds instanceof THREE.LineSegments)) {
      return;
    }
    expect(bounds.renderOrder).toBe(4);
    const line = bounds.material;
    expect(line).toBeInstanceOf(THREE.LineBasicMaterial);
    if (!(line instanceof THREE.LineBasicMaterial)) {
      return;
    }
    expect(line.depthTest).toBe(false);
    expect(line.transparent).toBe(true);
    const arrow = gizmo.getObjectByName("size-y");
    expect(arrow).toBeDefined();
    arrow?.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshBasicMaterial)) {
        return;
      }
      if (object.material.opacity === 0) {
        return;
      }
      expect(object.material.depthTest).toBe(false);
      expect(object.renderOrder).toBe(4);
    });
  });
});

function offsetFromCenter(gizmo: THREE.Object3D, name: string): THREE.Vector3 {
  gizmo.updateMatrixWorld(true);
  const handle = gizmo.getObjectByName(name);
  if (handle === undefined) {
    throw new Error(name);
  }
  const origin = new THREE.Vector3().setFromMatrixPosition(gizmo.matrixWorld);
  return new THREE.Vector3().setFromMatrixPosition(handle.matrixWorld).sub(origin);
}
