import * as THREE from "three";
import { gradeColour, groundColour, skyColour, type YardStyle } from "./appearance";
import { buildBody } from "./body";
import { COLOURS, FILL_COLOUR, HIGHLIGHT_COLOUR, mixHex } from "./colours";
import { applyWeather, daylight, type WeatherName } from "./daylight";
import { SUN_DISTANCE, sunDirection } from "./frame";
import { isSheet } from "./profile";
import { facingRadians, groundSize } from "./poses";
import type { BlockShape, BoxDescriptor, CameraPose, SurfaceProfile } from "./types";

/** Elevation and azimuth from the live snapshot, in degrees. */
export interface SunView {
  elevation: number;
  azimuth: number;
}

/** What the yard draws on top of the layout boxes. */
export interface YardModel {
  blocks: BoxDescriptor[];
  /** Fill fraction per tank id. Missing and zero draw no water. */
  fillById: ReadonlyMap<string, number>;
  /** Zones and pumps whose latest report is on. */
  activeIds: ReadonlySet<string>;
  /** Objects linked to the selected controller. */
  highlightedIds: ReadonlySet<string>;
  /** Block drawn at half opacity. Null leaves every block solid. */
  selectedId: string | null;
  /** Solar position. Null or omitted keeps the fixed daytime rig. */
  sun?: SunView | null;
  /** Weather grade. Omitted means clear, which leaves the time-of-day light unchanged. */
  weather?: WeatherName;
  /** Drawn style. Omitted means infographic. */
  style?: YardStyle;
  /** Degrees clockwise from -Z. Omitted means 0. */
  north?: number;
}

/**
 * Replace the scene with the ground, two lights, and one group per block.
 *
 * A flat rectangle shares one box. A flat cylinder shares one cylinder.
 * Any other body has its own mesh. Each colour token has one Lambert
 * material, plus the fill, the highlight, and the pulsing pump. The sun
 * casts a soft shadow onto the ground.
 *
 * @param scene - Scene to rebuild. Previous children are removed.
 * @param model - Boxes and the live flags that change their colour.
 */
export function buildYard(scene: THREE.Scene, model: YardModel): void {
  disposeContents(scene);
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const cylinderGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
  const hitMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  });
  const style = model.style ?? "infographic";
  const byToken = new Map<string, THREE.MeshLambertMaterial>();
  const tokenMaterial = (token: string): THREE.MeshLambertMaterial => {
    const existing = byToken.get(token);
    if (existing !== undefined) {
      return existing;
    }
    const created = new THREE.MeshLambertMaterial({
      color: gradeColour(COLOURS[token as keyof typeof COLOURS] ?? COLOURS.slate, style),
    });
    byToken.set(token, created);
    return created;
  };
  const fillMaterial = new THREE.MeshLambertMaterial({ color: FILL_COLOUR });
  const highlightMaterial = new THREE.MeshLambertMaterial({ color: HIGHLIGHT_COLOUR });
  const openZoneMaterial = new THREE.MeshLambertMaterial({ color: COLOURS.royal });
  const pumpByToken = new Map<string, THREE.MeshLambertMaterial>();
  const pumpMaterial = (token: string): THREE.MeshLambertMaterial => {
    const existing = pumpByToken.get(token);
    if (existing !== undefined) {
      return existing;
    }
    const color = gradeColour(COLOURS[token as keyof typeof COLOURS] ?? COLOURS.amber, style);
    const created = new THREE.MeshLambertMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.2,
    });
    created.name = "pump-on";
    created.userData.base = color;
    pumpByToken.set(token, created);
    return created;
  };

  const ground = groundSize(model.blocks);
  scene.background = new THREE.Color(skyColour(style));
  const groundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(ground.width, ground.depth),
    new THREE.MeshLambertMaterial({ color: groundColour(style) }),
  );
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(ground.centerX, 0, ground.centerZ);
  groundMesh.name = "ground";
  groundMesh.castShadow = false;
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // Lambert multiplies irradiance by 1/π. The ambient term is a fraction of π
  // so shadowed faces stay a light gray. A known sun sits along azimuth and
  // elevation. An unknown sun keeps the fixed rig and the daytime pair.
  // The moon grade supplies its own aim once the sun is fully down.
  const light = applyWeather(daylight(model.sun ?? null), model.weather ?? "clear");
  const ambient = new THREE.AmbientLight(light.ambientColor, light.ambientIntensity);
  const sun = new THREE.DirectionalLight(light.sunColor, light.sunIntensity);
  const aim = light.aim ?? model.sun ?? null;
  if (aim == null) {
    sun.position.set(ground.centerX - 16, 28, ground.centerZ + 10);
  } else {
    const direction = sunDirection(model.north ?? 0, aim.azimuth, aim.elevation);
    sun.position.set(
      ground.centerX + direction[0] * SUN_DISTANCE,
      direction[1] * SUN_DISTANCE,
      ground.centerZ + direction[2] * SUN_DISTANCE,
    );
  }
  sun.target.position.set(ground.centerX, 0, ground.centerZ);
  sun.castShadow = light.castShadow;
  const shadowSpan = Math.max(ground.width, ground.depth);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = light.shadowRadius;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.04;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 80;
  sun.shadow.camera.left = -shadowSpan;
  sun.shadow.camera.right = shadowSpan;
  sun.shadow.camera.top = shadowSpan;
  sun.shadow.camera.bottom = -shadowSpan;
  scene.add(ambient, sun, sun.target);

  for (const block of model.blocks) {
    const [sx, sy, sz] = block.size;
    const group = new THREE.Group();
    group.name = `block:${block.id}`;
    group.userData.objectId = block.id;
    group.position.set(
      block.position[0] + sx / 2,
      block.position[1] + sy / 2,
      block.position[2] + sz / 2,
    );
    group.rotation.y = facingRadians(block.facing);
    const shape = block.shape ?? "box";
    const profile = block.profile ?? { kind: "flat" };
    const bodyMesh = new THREE.Mesh(
      bodyGeometry(boxGeometry, cylinderGeometry, shape, [sx, sy, sz], profile),
      shownMaterial(
        materialFor(block, model, tokenMaterial, highlightMaterial, openZoneMaterial, pumpMaterial),
        block.id === model.selectedId,
      ),
    );
    bodyMesh.name = "body";
    const fitted = bodyMesh.geometry !== boxGeometry && bodyMesh.geometry !== cylinderGeometry;
    bodyMesh.scale.set(fitted ? 1 : sx, fitted ? 1 : sy, fitted ? 1 : sz);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.userData.objectId = block.id;
    group.add(bodyMesh);
    if (isSheet(profile)) {
      const hit = new THREE.Mesh(boxGeometry, hitMaterial);
      hit.name = "hit";
      hit.scale.set(sx, sy, sz);
      hit.castShadow = false;
      hit.receiveShadow = false;
      hit.userData.objectId = block.id;
      group.add(hit);
    }
    if (block.type === "tank") {
      const fraction = model.fillById.get(block.id) ?? 0;
      if (fraction > 0) {
        const inset = 0.08;
        const height = sy * (1 - inset * 2) * Math.min(fraction, 1);
        const fillGeometry = shape === "box" ? boxGeometry : cylinderGeometry;
        const fill = new THREE.Mesh(fillGeometry, shownMaterial(fillMaterial, block.id === model.selectedId));
        fill.name = "fill";
        fill.scale.set(sx * (1 - inset), height, sz * (1 - inset));
        fill.position.y = -sy / 2 + sy * inset + height / 2;
        fill.castShadow = false;
        fill.receiveShadow = false;
        group.add(fill);
      }
    }
    scene.add(group);
  }
}

/** UI royal the running pump shifts toward. Both colour stops move, so the corners stay shaded. */
const PUMP_PULSE = "#2f5bff";

/**
 * Pulse every pump that is on. The material is the one already on the mesh.
 *
 * Intensity follows the existing sine. Colour is mixed from the stored base
 * toward UI royal on that same wave, then copied onto the emissive colour.
 * Mixing from the base each frame keeps the tint from drifting.
 *
 * @param scene - Scene built by `buildYard`.
 * @param seconds - Frame clock in seconds.
 */
export function pulsePumps(scene: THREE.Scene, seconds: number): void {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) {
      return;
    }
    const material = object.material;
    if (!(material instanceof THREE.MeshLambertMaterial) || material.name !== "pump-on") {
      return;
    }
    const wave = 0.5 + 0.5 * Math.sin(seconds * 4);
    material.emissiveIntensity = 0.15 + 0.45 * wave;
    const base = material.userData.base;
    if (typeof base !== "string") {
      return;
    }
    const next = mixHex(base, PUMP_PULSE, (0.34 + 0.66 * wave) * 0.82);
    material.color.set(next);
    material.emissive.set(next);
  });
}

/**
 * Copy a pose onto an orthographic camera, fitting both projected axes.
 *
 * @param camera - Camera to move.
 * @param pose - Home or front pose.
 * @param width - Canvas width in pixels.
 * @param height - Canvas height in pixels.
 */
export function applyPose(
  camera: THREE.OrthographicCamera,
  pose: CameraPose,
  width: number,
  height: number,
): void {
  const aspect = width / Math.max(height, 1);
  const [halfW, halfH] = pose.frame;
  const halfHeight = Math.max(halfH, halfW / Math.max(aspect, 0.01));
  camera.left = -halfHeight * aspect;
  camera.right = halfHeight * aspect;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.zoom = 1;
  camera.near = 0.1;
  camera.far = 4000;
  camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
  camera.updateProjectionMatrix();
}

/**
 * Choose the geometry for one block.
 *
 * A flat rectangle returns the shared box. A flat cylinder returns the
 * shared cylinder. The caller scales those. Any other plan is a mesh
 * already sized in local space.
 *
 * @param box - Shared unit box.
 * @param cylinder - Shared unit cylinder.
 * @param shape - Solid named on the block.
 * @param size - Edge lengths.
 * @param profile - Surface treatment.
 * @returns Geometry for the body mesh.
 */
function bodyGeometry(
  box: THREE.BoxGeometry,
  cylinder: THREE.CylinderGeometry,
  shape: BlockShape,
  size: [number, number, number],
  profile: SurfaceProfile,
): THREE.BufferGeometry {
  const plan = buildBody(shape, size, profile);
  if (plan.mode === "box") {
    return box;
  }
  if (plan.mode === "cylinder") {
    return cylinder;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(plan.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(plan.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(plan.indices, 1));
  return geometry;
}

function materialFor(
  block: BoxDescriptor,
  model: YardModel,
  tokenMaterial: (token: string) => THREE.MeshLambertMaterial,
  highlight: THREE.MeshLambertMaterial,
  openZone: THREE.MeshLambertMaterial,
  pumpMaterial: (token: string) => THREE.MeshLambertMaterial,
): THREE.MeshLambertMaterial {
  if (model.highlightedIds.has(block.id)) {
    return highlight;
  }
  if (block.type === "zone" && model.activeIds.has(block.id)) {
    return openZone;
  }
  if (block.type === "pump" && model.activeIds.has(block.id)) {
    return pumpMaterial(block.colour);
  }
  return tokenMaterial(block.colour);
}

/**
 * Draw the selected block at half opacity.
 *
 * The clone keeps the source colour. Other blocks that share the source
 * stay solid, and the block does not write depth, so handles behind it
 * remain visible.
 *
 * @param source - Opaque material chosen for this block.
 * @param selected - Whether this block is the editor selection.
 * @returns The source, or a half-transparent clone.
 */
function shownMaterial(source: THREE.MeshLambertMaterial, selected: boolean): THREE.MeshLambertMaterial {
  if (!selected) {
    return source;
  }
  const faded = source.clone();
  faded.transparent = true;
  faded.opacity = 0.5;
  faded.depthWrite = false;
  return faded;
}

function disposeContents(scene: THREE.Scene): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) {
      return;
    }
    geometries.add(object.geometry);
    const material = object.material;
    if (Array.isArray(material)) {
      for (const item of material) {
        materials.add(item);
      }
    } else {
      materials.add(material);
    }
  });
  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const material of materials) {
    material.dispose();
  }
  while (scene.children.length > 0) {
    const child = scene.children[0];
    if (child !== undefined) {
      scene.remove(child);
    }
  }
}
