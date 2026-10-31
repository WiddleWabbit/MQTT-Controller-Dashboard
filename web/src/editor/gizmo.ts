import * as THREE from "three";
import { facingRadians } from "../yard/poses";
import type { BoxDescriptor } from "../yard/types";

const INK = 0x2c313a;
/** Visible on the pale blocks. Slightly transparent so the edge under it still reads. */
const HANDLE = 0x3b6cff;
const HANDLE_OPACITY = 0.82;

/** How far the move handle sits from the block centre, in the ground plane. */
const MOVE_REACH = 0.85 * Math.SQRT2;

/**
 * Translucent handles and a dark outline for the selected block.
 *
 * One arrow grows each local edge. A four-way handle sits above the block
 * on the camera side, so a turn does not hide it on the far face. One
 * curved button sits off the side and turns the block by a quarter. The
 * arrows point along the block's own axes, including after it has been rotated.
 * The outline and the arrows draw in front of the block, so a roof cannot cover them.
 *
 * @param block - Selected block, in layout units.
 * @param cameraBack - Direction from the look-at point to the camera.
 *   Omitted, the handle sits on the home diagonal.
 * @returns A group whose children carry `userData.handle`.
 */
export function buildGizmo(
  block: BoxDescriptor,
  cameraBack: readonly [number, number, number] = [1, 1, 1],
): THREE.Group {
  const [sx, sy, sz] = block.size;
  const group = new THREE.Group();
  group.name = "gizmo";
  group.position.set(
    block.position[0] + sx / 2,
    block.position[1] + sy / 2,
    block.position[2] + sz / 2,
  );
  group.rotation.y = facingRadians(block.facing);

  const handleMaterial = new THREE.MeshBasicMaterial({
    color: HANDLE,
    transparent: true,
    opacity: HANDLE_OPACITY,
    depthWrite: false,
    depthTest: false,
  });
  const hitMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  const bounds = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(sx + 0.04, sy + 0.04, sz + 0.04)),
    new THREE.LineBasicMaterial({ color: INK, transparent: true, depthTest: false }),
  );
  bounds.name = "bounds";
  bounds.renderOrder = 4;
  group.add(bounds);

  group.add(placeArrow("size-x", [sx / 2 + 0.08, 0, 0], [0, 0, -Math.PI / 2], handleMaterial, hitMaterial));
  group.add(placeArrow("size-y", [0, sy / 2 + 0.08, 0], [0, 0, 0], handleMaterial, hitMaterial));
  group.add(placeArrow("size-z", [0, 0, sz / 2 + 0.08], [Math.PI / 2, 0, 0], handleMaterial, hitMaterial));

  const move = new THREE.Group();
  move.name = "move";
  move.userData.handle = "move";
  move.userData.lift = sy / 2 + 0.55;
  move.add(placeArrow("move-x", [0, 0, 0], [0, 0, -Math.PI / 2], handleMaterial, hitMaterial, 0.62));
  move.add(placeArrow("move-x-back", [0, 0, 0], [0, 0, Math.PI / 2], handleMaterial, hitMaterial, 0.62));
  move.add(placeArrow("move-z", [0, 0, 0], [Math.PI / 2, 0, 0], handleMaterial, hitMaterial, 0.62));
  move.add(placeArrow("move-z-back", [0, 0, 0], [-Math.PI / 2, 0, 0], handleMaterial, hitMaterial, 0.62));
  clearHandle(move);
  move.userData.handle = "move";
  group.add(move);
  placeMoveHandle(group, cameraBack);

  const rotate = rotateButton("rotate", handleMaterial, hitMaterial);
  rotate.position.set(sx / 2 + 0.95, sy / 2 + 0.35, 0);
  group.add(rotate);
  return group;
}

/**
 * Sit the move handle above the block, toward the camera.
 *
 * A near-vertical camera has no ground direction, so the handle stays on
 * the home diagonal. The gizmo's yaw is undone so a turned block does not
 * carry the handle with it.
 *
 * @param gizmo - Group from `buildGizmo`.
 * @param cameraBack - Direction from the look-at point to the camera.
 */
export function placeMoveHandle(gizmo: THREE.Object3D, cameraBack: readonly [number, number, number]): void {
  const move = gizmo.getObjectByName("move");
  if (move === undefined) {
    return;
  }
  const lift = typeof move.userData.lift === "number" ? move.userData.lift : move.position.y;
  let x = cameraBack[0];
  let z = cameraBack[2];
  if (Math.hypot(x, z) < 1e-4) {
    x = 1;
    z = 1;
  }
  const scale = MOVE_REACH / Math.hypot(x, z);
  const side = new THREE.Vector3(x * scale, lift, z * scale);
  side.applyAxisAngle(new THREE.Vector3(0, 1, 0), -gizmo.rotation.y);
  move.position.copy(side);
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
  handleMaterial: THREE.Material,
  hitMaterial: THREE.Material,
  scale = 1,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = name;
  holder.userData.handle = name;
  holder.position.set(position[0], position[1], position[2]);
  holder.rotation.set(rotation[0], rotation[1], rotation[2]);
  holder.scale.setScalar(scale);
  const shape = arrowShape(handleMaterial);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.7, 1.1), hitMaterial);
  hit.position.y = 0.7;
  hit.userData.handle = name;
  holder.add(shape, hit);
  holder.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = false;
      child.receiveShadow = false;
      child.renderOrder = 4;
    }
  });
  return holder;
}

function arrowShape(material: THREE.Material): THREE.Group {
  const shape = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.95, 10), material);
  shaft.position.y = 0.48;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.48, 12), material);
  head.position.y = 1.12;
  shape.add(shaft, head);
  return shape;
}

function rotateButton(
  name: string,
  handleMaterial: THREE.Material,
  hitMaterial: THREE.Material,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = name;
  holder.userData.handle = name;
  const arc = new THREE.TorusGeometry(0.78, 0.09, 8, 20, Math.PI * 1.15);
  const fill = new THREE.Mesh(arc, handleMaterial);
  fill.rotation.x = Math.PI / 2;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.36, 10), handleMaterial);
  head.position.set(0.78, 0.16, 0);
  head.rotation.z = -Math.PI / 2;
  const hit = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 1.9), hitMaterial);
  hit.userData.handle = name;
  holder.add(fill, head, hit);
  holder.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = false;
      child.receiveShadow = false;
      child.renderOrder = 4;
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
