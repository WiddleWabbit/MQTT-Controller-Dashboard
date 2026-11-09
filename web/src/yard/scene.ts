import * as THREE from "three";
import { blockColour, groundColour, type YardStyle } from "./appearance";
import {
  buildingInput,
  contentRect,
  lawnRect,
  planBuilding,
  rememberHeights,
  shellGeometry,
  viewPoints,
} from "./building";
import { buildBody, isFinishedShape, isPlantShape, openVessel, type PotGrid } from "./body";
import {
  COLOURS,
  FILL_COLOUR,
  HIGHLIGHT_COLOUR,
  LINK_BLUE,
  LINK_BLUE_DEEP,
  LINK_GREY,
  LINK_YELLOW,
  LINK_YELLOW_DEEP,
  mixHex,
} from "./colours";
import type { DrawnLink } from "./links";
import { LINK_WIDTH, LINK_Y, ribbonPositions } from "./route";
import { applyWeather, daylight, type WeatherName } from "./daylight";
import { SUN_DISTANCE, sunDirection } from "./frame";
import { isSheet } from "./profile";
import { facingRadians, groundSize } from "./poses";
import type { BlockShape, BoxDescriptor, CameraPose, PlantGrowth, SurfaceProfile } from "./types";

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
  /**
   * Block that stays solid while every other block fades.
   * When it names a tank, that tank is drawn open and gets the water.
   * A zone, pump, or controller leaves every tank closed.
   * Null or omitted falls back to `openId`, then to a solid closed yard.
   */
  focusId?: string | null;
  /**
   * Tank drawn open, with its own water, while every other block fades.
   * Used when `focusId` is omitted. Null or omitted keeps every tank closed.
   */
  openId?: string | null;
  /** Solar position. Null or omitted keeps the fixed daytime rig. */
  sun?: SunView | null;
  /** Weather grade. Omitted means clear, which leaves the time-of-day light unchanged. */
  weather?: WeatherName;
  /** Drawn style. Omitted means infographic. */
  style?: YardStyle;
  /** Direction from the look-at point toward the camera. Omitted uses +X +Y +Z. */
  towardCamera?: [number, number, number];
  /** When true, the part of a building past the lawn is drawn pale. */
  editing?: boolean;
  /** Last drawn wall tops. Updated in place so a grazing orbit does not flicker. */
  heldWalls?: Map<string, number>;
  /** Degrees clockwise from -Z. Omitted means 0. */
  north?: number;
  /**
   * Lines on the ground. Omitted draws none.
   * A pulsing line keeps its own material, so a faded block does not fade it.
   */
  links?: readonly DrawnLink[];
}

/**
 * Replace the scene with the ground, three lights, and one group per block.
 *
 * A flat rectangle shares one box. A flat cylinder shares one cylinder.
 * Any other body has its own mesh. Each colour token has one Lambert
 * material, plus the fill, the highlight, and the pulsing pump. A hemisphere
 * lights upward faces and casts nothing. The sun casts a soft shadow onto
 * the ground.
 *
 * @param scene - Scene to rebuild. Previous children are removed.
 * @param model - Boxes and the live flags that change their colour.
 */
export function buildYard(scene: THREE.Scene, model: YardModel): void {
  disposeContents(scene);
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const cylinderGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
  const openCylinderGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 24, 1, true);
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
    const created = new THREE.MeshLambertMaterial({ color: blockColour(style) });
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
    const color = blockColour(style);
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
  scene.background = null;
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

  // Lambert multiplies irradiance by 1/π. The hemisphere keeps upward faces
  // light when the sun is low. Ambient and sun stay under a full white so a
  // lit face is not clipped. A known sun sits along azimuth and elevation.
  // An unknown sun keeps the fixed rig and the daytime pair. The moon grade
  // supplies its own aim once the sun is fully down.
  const light = applyWeather(daylight(model.sun ?? null), model.weather ?? "clear");
  const ambient = new THREE.AmbientLight(light.ambientColor, light.ambientIntensity);
  const fill = new THREE.HemisphereLight(light.fillSky, light.fillGround, light.fillIntensity);
  fill.name = "fill";
  fill.position.set(0, 1, 0);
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
  // The map is redrawn when the yard is built and when the shell changes.
  // A camera move leaves it.
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  scene.add(ambient, fill, sun, sun.target);

  for (const block of model.blocks) {
    if (block.type === "building") {
      continue;
    }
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
    const subject = model.focusId ?? model.openId ?? null;
    const openTank = subject === block.id && block.type === "tank";
    const selected = block.id === model.selectedId;
    const aside = subject != null && block.id !== subject;
    const leaf = materialFor(block, model, tokenMaterial, highlightMaterial, openZoneMaterial, pumpMaterial);
    const bodyMesh = new THREE.Mesh(
      bodyGeometry(
        boxGeometry,
        cylinderGeometry,
        openCylinderGeometry,
        shape,
        [sx, sy, sz],
        profile,
        openTank,
        { across: block.potsAcross ?? 4, rows: block.potRows ?? 3 },
        block.growth ?? "full",
        block.uprights ?? 8,
      ),
      isPlantShape(shape)
        ? plantMaterials(leaf, leaf, selected, aside)
        : blockMaterial(leaf, selected, openTank, aside, isFinishedShape(shape)),
    );
    bodyMesh.name = "body";
    const unit =
      bodyMesh.geometry === boxGeometry ||
      bodyMesh.geometry === cylinderGeometry ||
      bodyMesh.geometry === openCylinderGeometry;
    bodyMesh.scale.set(unit ? sx : 1, unit ? sy : 1, unit ? sz : 1);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.userData.objectId = block.id;
    group.add(bodyMesh);
    // A sheet is thinner than its placement box. A finished body is drawn
    // inside that box. The invisible mesh keeps a click on the footprint.
    if (isSheet(profile) || isFinishedShape(shape)) {
      const hit = new THREE.Mesh(boxGeometry, hitMaterial);
      hit.name = "hit";
      hit.scale.set(sx, sy, sz);
      hit.castShadow = false;
      hit.receiveShadow = false;
      hit.userData.objectId = block.id;
      group.add(hit);
    }
    if (openTank) {
      const fraction = model.fillById.get(block.id) ?? 0;
      if (fraction > 0) {
        const inset = 0.08;
        const height = sy * (1 - inset * 2) * Math.min(fraction, 1);
        const fillGeometry = shape === "box" ? boxGeometry : cylinderGeometry;
        const fill = new THREE.Mesh(fillGeometry, fillMaterial);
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
  updateBuildingViews(scene, model);
  addLinks(scene, model.links ?? []);
}

/**
 * Replace every building shell for the current view.
 *
 * The rest of the scene stays. Call this when the camera orbits, so the
 * walls and the roof can get out of the way without rebuilding the yard.
 *
 * @param scene - Scene that already holds the ground and the other blocks.
 * @param model - Boxes, the view direction, and the wall-height hold.
 */
export function updateBuildingViews(scene: THREE.Scene, model: YardModel): void {
  removeBuildings(scene);
  const toward = model.towardCamera ?? [1, 1, 1];
  const editing = model.editing === true;
  const held = model.heldWalls ?? new Map<string, number>();
  const lawn = lawnRect(groundSize(model.blocks));
  const points = viewPoints(model.blocks, contentRect(model.blocks));
  const style = model.style ?? "infographic";
  const subject = model.focusId ?? model.openId ?? null;
  for (const block of model.blocks) {
    if (block.type !== "building" || block.roof === undefined) {
      continue;
    }
    const input = buildingInput(block);
    if (input === null) {
      continue;
    }
    const planned = planBuilding(input, lawn, toward, points, held, editing);
    rememberHeights(planned, held);
    const source = new THREE.MeshLambertMaterial({ color: blockColour(style), side: THREE.DoubleSide });
    const solid = blockMaterial(
      source,
      block.id === model.selectedId,
      false,
      subject !== null && block.id !== subject,
      true,
    );
    const group = new THREE.Group();
    group.name = `building:${block.id}`;
    const added = addShell(group, planned.walls, planned.roof, planned.baseY, solid, block.id);
    let ghostAdded = false;
    if (planned.ghost !== null) {
      const ghost = source.clone();
      ghost.transparent = true;
      ghost.opacity = 0.35;
      ghost.depthWrite = false;
      ghost.side = THREE.DoubleSide;
      ghostAdded = addShell(group, planned.ghost.walls, planned.ghost.roof, planned.baseY, ghost, null);
      if (!ghostAdded) {
        ghost.dispose();
      }
    }
    if (!added) {
      solid.dispose();
    }
    if (solid !== source) {
      source.dispose();
    }
    if (added || ghostAdded) {
      scene.add(group);
    }
  }
  markShadowDirty(scene);
}

/**
 * Drop the building groups and the meshes they own.
 *
 * Shared block materials are not on these groups.
 *
 * @param scene - Scene that may hold building groups.
 */
function removeBuildings(scene: THREE.Scene): void {
  const groups = scene.children.filter((child) => child.name.startsWith("building:"));
  for (const group of groups) {
    group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) {
        return;
      }
      object.geometry.dispose();
      const material = object.material;
      if (!Array.isArray(material)) {
        material.dispose();
      }
    });
    scene.remove(group);
  }
}

/**
 * Add one shell mesh to a building group.
 *
 * An empty plan adds nothing. A ghost passes a null id and does not take clicks.
 *
 * @param group - Building group in world space.
 * @param walls - Wall spans.
 * @param roof - Roof triangles.
 * @param baseY - Bottom of the walls.
 * @param material - Material for this shell. The caller disposes it when unused.
 * @param objectId - Block id for a click, or null for a ghost.
 * @returns True when a mesh was added.
 */
function addShell(
  group: THREE.Group,
  walls: Parameters<typeof shellGeometry>[0],
  roof: Parameters<typeof shellGeometry>[1],
  baseY: number,
  material: THREE.MeshLambertMaterial,
  objectId: string | null,
): boolean {
  const plan = shellGeometry(walls, roof, baseY);
  if (plan.positions.length === 0) {
    return false;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(plan.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(plan.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(plan.indices, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = objectId === null ? "ghost" : "solid";
  mesh.castShadow = objectId !== null;
  mesh.receiveShadow = objectId !== null;
  if (objectId === null) {
    mesh.raycast = () => undefined;
  } else {
    mesh.userData.objectId = objectId;
  }
  group.add(mesh);
  return true;
}

/** UI royal the running pump shifts toward. Both colour stops move, so the corners stay shaded. */
const PUMP_PULSE = "#2f5bff";

/**
 * Whether any pump or link changes colour over time.
 *
 * A still material does not keep the canvas awake.
 *
 * @param scene - Scene built by `buildYard`.
 * @returns True when a pump-on material or a pulsing line is present.
 */
export function sceneHasPulse(scene: THREE.Scene): boolean {
  let pulsing = false;
  scene.traverse((object) => {
    if (pulsing || !(object instanceof THREE.Mesh)) {
      return;
    }
    const material = object.material;
    if (Array.isArray(material)) {
      return;
    }
    pulsing = material.name === "pump-on" || material.name === "link-pulse";
  });
  return pulsing;
}

/**
 * Whether the next canvas frame should be scheduled.
 *
 * A camera flight, a pan or orbit drag, or a pulsing pump or line keeps
 * drawing. A still yard stops.
 *
 * @param flying - A pose blend is in progress.
 * @param dragging - The pointer is panning or orbiting.
 * @param pulsing - The scene has a pump or a line that changes colour.
 * @returns True when another frame is needed.
 */
export function frameContinues(flying: boolean, dragging: boolean, pulsing: boolean): boolean {
  return flying || dragging || pulsing;
}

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
 * Pulse every link whose pump is confirmed.
 *
 * The wave is the pump sine. A flat line is left alone. Colour is mixed
 * from the stored rest toward the stored peak, so a running line stays
 * deeper than the open-zone blue and a line that should be off stays yellow.
 *
 * @param scene - Scene built by `buildYard`.
 * @param seconds - Frame clock in seconds.
 */
export function pulseLinks(scene: THREE.Scene, seconds: number): void {
  const wave = 0.5 + 0.5 * Math.sin(seconds * 4);
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) {
      return;
    }
    const material = object.material;
    if (!(material instanceof THREE.MeshBasicMaterial) || material.name !== "link-pulse") {
      return;
    }
    const rest = material.userData.rest;
    const peak = material.userData.peak;
    if (typeof rest !== "string" || typeof peak !== "string") {
      return;
    }
    material.color.set(mixHex(rest, peak, wave));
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
 * shared cylinder. An open tank uses the open tube or a five-sided box.
 * The caller scales the shared meshes. Any other plan is a mesh already
 * sized in local space.
 *
 * @param box - Shared unit box.
 * @param cylinder - Shared unit cylinder, closed.
 * @param openCylinder - Shared unit cylinder with no caps.
 * @param shape - Solid named on the block.
 * @param size - Edge lengths.
 * @param profile - Surface treatment.
 * @param open - Whether this block is the open tank.
 * @param grid - Tray counts for a thin-pot set.
 * @param growth - Stage of a trellis, a tree, or a shrub.
 * @param uprights - Poles on a trellis. Other shapes ignore it.
 * @returns Geometry for the body mesh.
 */
function bodyGeometry(
  box: THREE.BoxGeometry,
  cylinder: THREE.CylinderGeometry,
  openCylinder: THREE.CylinderGeometry,
  shape: BlockShape,
  size: [number, number, number],
  profile: SurfaceProfile,
  open: boolean,
  grid: PotGrid,
  growth: PlantGrowth,
  uprights: number,
): THREE.BufferGeometry {
  const plan = open
    ? openVessel(shape, size, profile, grid, growth, uprights)
    : buildBody(shape, size, profile, grid, growth, uprights);
  if (plan.mode === "box") {
    return box;
  }
  if (plan.mode === "cylinder") {
    return cylinder;
  }
  if (plan.mode === "cylinder-open") {
    return openCylinder;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(plan.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(plan.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(plan.indices, 1));
  if (plan.parts !== undefined) {
    for (const part of plan.parts) {
      geometry.addGroup(part.start, part.count, part.role === "wood" ? 0 : 1);
    }
  }
  return geometry;
}

/**
 * Wood and leaf materials for a trellis, a tree, or a shrub.
 *
 * A trellis, a tree, and a shrub pass that same face colour for both
 * parts, so the stem, the trunk, the branches, and the leaves match every
 * other block, including royal and coral.
 * A selection or a fade clones each one.
 *
 * @param leaf - Foliage material already chosen for this block.
 * @param wood - Face colour for the wood group. Plants pass the same colour as the leaves.
 * @param selected - Whether this block is the editor selection.
 * @param aside - Whether another block is focused and this block should fade.
 * @returns The wood material, then the leaf material.
 */
function plantMaterials(
  leaf: THREE.MeshLambertMaterial,
  wood: THREE.MeshLambertMaterial,
  selected: boolean,
  aside: boolean,
): THREE.MeshLambertMaterial[] {
  return [blockMaterial(wood, selected, false, aside, true), blockMaterial(leaf, selected, false, aside, true)];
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
 * Choose the material for one block.
 *
 * The editor selection is a half-transparent clone. A plain block does not
 * write depth, so the handles behind it stay visible. A finished body still
 * writes depth, so its cavity stays readable while it is selected. An open
 * tank clones the colour and draws both sides, so the inside of the vessel
 * can be seen. Every other block, while one block is focused, is a 0.28
 * clone. The shared source stays opaque for the blocks that still use it.
 *
 * @param source - Opaque material chosen for this block.
 * @param selected - Whether this block is the editor selection.
 * @param openTank - Whether this block is the open tank.
 * @param aside - Whether another block is focused and this block should fade.
 * @param keepDepth - Whether a selected body still writes depth.
 * @returns The material for the body mesh.
 */
function blockMaterial(
  source: THREE.MeshLambertMaterial,
  selected: boolean,
  openTank: boolean,
  aside: boolean,
  keepDepth: boolean,
): THREE.MeshLambertMaterial {
  if (openTank) {
    const vessel = source.clone();
    vessel.side = THREE.DoubleSide;
    return vessel;
  }
  if (!selected && !aside) {
    return source;
  }
  const faded = source.clone();
  faded.transparent = true;
  faded.opacity = selected ? 0.5 : 0.28;
  faded.depthWrite = keepDepth || !selected;
  return faded;
}

/**
 * Add one solid ribbon per link.
 *
 * The ribbon does not cast or receive a shadow. It is drawn after the
 * ground and stays opaque while a focused page fades the other blocks.
 *
 * @param scene - Scene being built.
 * @param links - Lines that already have a path.
 */
function addLinks(scene: THREE.Scene, links: readonly DrawnLink[]): void {
  for (const link of links) {
    const ribbon = ribbonPositions(link.samples, LINK_WIDTH, LINK_Y);
    if (ribbon.positions.length === 0 || ribbon.indices.length === 0) {
      continue;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(ribbon.positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(ribbon.indices, 1));
    const mesh = new THREE.Mesh(geometry, linkMaterial(link));
    mesh.name = "link";
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
  }
}

/**
 * Choose the material for one line.
 *
 * A pulsing line stores its two stops. A flat line stores neither.
 *
 * @param link - Line colour and whether it pulses.
 * @returns A double-sided material with no lighting.
 */
function linkMaterial(link: DrawnLink): THREE.MeshBasicMaterial {
  if (link.pulse && link.tone === "yellow") {
    return pulseMaterial(LINK_YELLOW_DEEP, LINK_YELLOW);
  }
  if (link.pulse && link.tone === "blue") {
    return pulseMaterial(LINK_BLUE_DEEP, LINK_BLUE);
  }
  let color = LINK_BLUE_DEEP;
  if (link.tone === "grey") {
    color = LINK_GREY;
  } else if (link.tone === "yellow") {
    color = LINK_YELLOW_DEEP;
  }
  const material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  material.name = "link";
  return material;
}

/**
 * A line material that `pulseLinks` mixes each frame.
 *
 * @param rest - Colour at the bottom of the wave.
 * @param peak - Colour at the top of the wave.
 * @returns The material, starting at `rest`.
 */
function pulseMaterial(rest: string, peak: string): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: rest, side: THREE.DoubleSide });
  material.name = "link-pulse";
  material.userData.rest = rest;
  material.userData.peak = peak;
  return material;
}

/**
 * Ask the directional light to redraw its shadow on the next render.
 *
 * The light's own `autoUpdate` stays off, so a later camera move does not
 * draw the map again.
 *
 * @param scene - Scene that may hold the sun.
 */
function markShadowDirty(scene: THREE.Scene): void {
  const sun = scene.children.find((child) => child instanceof THREE.DirectionalLight);
  if (sun instanceof THREE.DirectionalLight) {
    sun.shadow.needsUpdate = true;
  }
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
