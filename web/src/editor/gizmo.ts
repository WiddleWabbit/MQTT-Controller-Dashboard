import * as THREE from "three";
import { facingRadians } from "../yard/poses";
import type { BoxDescriptor } from "../yard/types";

const INK = 0x2c313a;
const WHITE = 0xffffff;

/**
 * White handles and a dark outline for the selected block.
 *
 * One arrow grows each local edge. A four-way handle on the front slides
 * the block. Two curved buttons above it turn it by a quarter. The arrows
 * point along the block's own axes, including after it has been rotated.
 *
 * @param block - Selected block, in layout units.
 * @returns A group whose children carry `userData.handle`.
 */
export function buildGizmo(block: BoxDescriptor): THREE.Group {
  const [sx, sy, sz] = block.size;
  const group = new THREE.Group();
  group.name = "gizmo";
  group.position.set(
    block.position[0] + sx / 2,
    block.position[1] + sy / 2,
    block.position[2] + sz / 2,
  );
  group.rotation.y = facingRadians(block.facing);

  const white = new THREE.MeshBasicMaterial({ color: WHITE });
  const ink = new THREE.MeshBasicMaterial({ color: INK });
  const hitMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const materials = { white, ink };

  const bounds = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(sx + 0.04, sy + 0.04, sz + 0.04)),
    new THREE.LineBasicMaterial({ color: INK }),
  );
  bounds.name = "bounds";
  group.add(bounds);

  group.add(placeArrow("size-x", [sx / 2 + 0.08, 0, 0], [0, 0, -Math.PI / 2], materials, hitMaterial));
  group.add(placeArrow("size-y", [0, sy / 2 + 0.08, 0], [0, 0, 0], materials, hitMaterial));
  group.add(placeArrow("size-z", [0, 0, sz / 2 + 0.08], [Math.PI / 2, 0, 0], materials, hitMaterial));

  const move = new THREE.Group();
  move.name = "move";
  move.userData.handle = "move";
  move.position.set(0, 0, -(sz / 2) - 0.15);
  move.add(placeArrow("move-x", [0, 0, 0], [0, 0, -Math.PI / 2], materials, hitMaterial, 0.45));
  move.add(placeArrow("move-x-back", [0, 0, 0], [0, 0, Math.PI / 2], materials, hitMaterial, 0.45));
  move.add(placeArrow("move-y", [0, 0, 0], [0, 0, 0], materials, hitMaterial, 0.45));
  move.add(placeArrow("move-y-back", [0, 0, 0], [0, 0, Math.PI], materials, hitMaterial, 0.45));
  clearHandle(move);
  move.userData.handle = "move";
  group.add(move);

  const cw = rotateButton("rotate-cw", materials, hitMaterial);
  cw.position.set(0.9, sy / 2 + 1.15, 0);
  const ccw = rotateButton("rotate-ccw", materials, hitMaterial);
  ccw.position.set(-0.9, sy / 2 + 1.15, 0);
  ccw.rotation.y = Math.PI;
  group.add(cw, ccw);
  return group;
}

/**
 * Handle name stored on a hit mesh or one of its parents.
 *
 * @param object - Object the raycaster returned.
 * @returns The handle name, or null when the hit is the block or the ground.
 */
export function handleName(object: THREE.Object3D): string | null {
  let current: THREE.Object3D | null = object;
  while (current !== null) {
    if (typeof current.userData.handle === "string") {
      return current.userData.handle;
    }
    current = current.parent;
  }
  return null;
}

function placeArrow(
  name: string,
  position: [number, number, number],
  rotation: [number, number, number],
  materials: { white: THREE.Material; ink: THREE.Material },
  hitMaterial: THREE.Material,
  scale = 1,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = name;
  holder.userData.handle = name;
  holder.position.set(position[0], position[1], position[2]);
  holder.rotation.set(rotation[0], rotation[1], rotation[2]);
  holder.scale.setScalar(scale);
  const outline = arrowShape(materials.ink);
  outline.scale.setScalar(1.28);
  const fill = arrowShape(materials.white);
  fill.renderOrder = 3;
  const hit = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.7, 1.1), hitMaterial);
  hit.position.y = 0.7;
  hit.userData.handle = name;
  hit.castShadow = false;
  hit.receiveShadow = false;
  holder.add(outline, fill, hit);
  holder.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = false;
      child.receiveShadow = false;
    }
  });
  return holder;
}

function arrowShape(material: THREE.Material): THREE.Group {
  const shape = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.9, 8), material);
  shaft.position.y = 0.45;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.42, 10), material);
  head.position.y = 1.05;
  shape.add(shaft, head);
  return shape;
}

function rotateButton(
  name: string,
  materials: { white: THREE.Material; ink: THREE.Material },
  hitMaterial: THREE.Material,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = name;
  holder.userData.handle = name;
  const arc = new THREE.TorusGeometry(0.62, 0.055, 6, 16, Math.PI * 1.05);
  const outline = new THREE.Mesh(arc, materials.ink);
  outline.scale.setScalar(1.22);
  outline.rotation.x = Math.PI / 2;
  const fill = new THREE.Mesh(arc, materials.white);
  fill.rotation.x = Math.PI / 2;
  fill.renderOrder = 3;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 8), materials.white);
  head.position.set(0.62, 0.12, 0);
  head.rotation.z = -Math.PI / 2;
  const hit = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 1.5), hitMaterial);
  hit.userData.handle = name;
  holder.add(outline, fill, head, hit);
  holder.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = false;
      child.receiveShadow = false;
    }
  });
  return holder;
}

function clearHandle(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (child !== object) {
      delete child.userData.handle;
    }
  });
}
