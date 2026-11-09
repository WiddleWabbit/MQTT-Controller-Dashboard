import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { blockColour, groundColour } from "./appearance";
import { COLOURS, HIGHLIGHT_COLOUR } from "./colours";
import { daylight } from "./daylight";
import { SUN_DISTANCE, sunDirection } from "./frame";
import { blocksFromLayout } from "./poses";
import { buildYard, frameContinues, pulseLinks, pulsePumps, sceneHasPulse, updateBuildingViews } from "./scene";
import type { BoxDescriptor, YardLayout } from "./types";

const layout: YardLayout = {
  revision: 1,
  objects: [
    {
      id: "tank-main",
      type: "tank",
      name: "Main tank",
      position: { x: 0, y: 0, z: 0 },
      size: { x: 4, y: 3, z: 4 },
      facing: 0,
      colour: "blue",
    },
    {
      id: "zone-garden",
      type: "zone",
      name: "Garden",
      position: { x: 6, y: 0, z: 0 },
      size: { x: 2, y: 1, z: 2 },
      facing: 0,
      colour: "green",
    },
    {
      id: "pump-house",
      type: "pump",
      name: "Pump",
      position: { x: -4, y: 0, z: 2 },
      size: { x: 2, y: 2, z: 2 },
      facing: 0,
      colour: "amber",
    },
  ],
};

function blocks(): BoxDescriptor[] {
  return blocksFromLayout(layout);
}

/**
 * Sum of absolute channel differences between two hex colours.
 *
 * @param left - `#` optional `rrggbb`.
 * @param right - `#` optional `rrggbb`.
 * @returns The channel gap.
 */
function channelGap(left: string, right: string): number {
  const read = (value: string): number[] => {
    const hex = value.replace("#", "");
    return [0, 1, 2].map((index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
  };
  const a = read(left);
  const b = read(right);
  return a.reduce((total, channel, index) => total + Math.abs(channel - (b[index] ?? 0)), 0);
}

describe("buildYard", () => {
  it("holds an easterly horizon sun at 8° so its shadow stays on the ground", () => {
    const scene = new THREE.Scene();
    const sunSample = { elevation: 0, azimuth: 90 };
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      north: 0,
      sun: sunSample,
    });
    const sun = scene.children.find((child) => child instanceof THREE.DirectionalLight);
    const ground = scene.getObjectByName("ground");
    if (!(sun instanceof THREE.DirectionalLight) || !(ground instanceof THREE.Mesh)) {
      throw new Error("sun");
    }
    const grade = daylight(sunSample);
    const direction = sunDirection(0, 90, 8);
    expect(sun.position.x).toBeCloseTo(ground.position.x + direction[0] * SUN_DISTANCE);
    expect(sun.position.y).toBeCloseTo(direction[1] * SUN_DISTANCE);
    expect(sun.position.z).toBeCloseTo(ground.position.z + direction[2] * SUN_DISTANCE);
    expect(sun.position.y).toBeGreaterThan(4);
    expect(sun.castShadow).toBe(true);
    expect(sun.intensity).toBeCloseTo(grade.sunIntensity);
    expect(sun.intensity).not.toBeCloseTo(Math.PI * 0.38);
  });

  it("aims a dim moon opposite a sun that is fully down", () => {
    const scene = new THREE.Scene();
    const sunSample = { elevation: -90, azimuth: 0 };
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      north: 0,
      sun: sunSample,
    });
    const lights = scene.children.filter((child) => child instanceof THREE.Light);
    const ambient = lights.find((light) => light instanceof THREE.AmbientLight);
    const sun = lights.find((light) => light instanceof THREE.DirectionalLight);
    const ground = scene.getObjectByName("ground");
    const grade = daylight(sunSample);
    const aim = grade.aim;
    if (!(sun instanceof THREE.DirectionalLight) || !(ground instanceof THREE.Mesh) || aim == null) {
      throw new Error("moon");
    }
    const direction = sunDirection(0, aim.azimuth, aim.elevation);
    expect(ambient?.intensity).toBeCloseTo(Math.PI * 0.18);
    expect(sun.intensity).toBeCloseTo(Math.PI * 0.22);
    expect(sun.intensity).toBeGreaterThan(0);
    expect(sun.intensity).toBeLessThan(Math.PI * 0.38);
    expect(sun.castShadow).toBe(true);
    expect(sun.shadow.radius).toBe(12);
    expect(sun.position.x).toBeCloseTo(ground.position.x + direction[0] * SUN_DISTANCE);
    expect(sun.position.y).toBeCloseTo(direction[1] * SUN_DISTANCE);
    expect(sun.position.z).toBeCloseTo(ground.position.z + direction[2] * SUN_DISTANCE);
  });

  it("drops the shadow in fog and leaves clear on the daytime intensity", () => {
    const scene = new THREE.Scene();
    const model = {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set<string>(),
      highlightedIds: new Set<string>(),
      selectedId: null,
      sun: { elevation: 45, azimuth: 180 },
    };
    buildYard(scene, { ...model, weather: "fog" });
    const fogSun = scene.children.find((child) => child instanceof THREE.DirectionalLight);
    expect(fogSun?.castShadow).toBe(false);
    expect(fogSun?.intensity).toBeCloseTo(Math.PI * 0.38 * 0.4);
    buildYard(scene, model);
    const clearSun = scene.children.find((child) => child instanceof THREE.DirectionalLight);
    expect(clearSun?.castShadow).toBe(true);
    expect(clearSun?.intensity).toBeCloseTo(Math.PI * 0.38);
  });

  it("adds the ground and every block with shared boxes and a soft sun shadow", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map([["tank-main", 0.5]]),
      activeIds: new Set(["zone-garden", "pump-house"]),
      highlightedIds: new Set(),
      selectedId: null,
    });
    expect(scene.getObjectByName("ground")).toBeDefined();
    expect(scene.getObjectByName("block:tank-main")).toBeDefined();
    expect(scene.getObjectByName("block:zone-garden")).toBeDefined();
    expect(scene.getObjectByName("block:pump-house")).toBeDefined();
    const lights = scene.children.filter((child) => child instanceof THREE.Light);
    expect(lights).toHaveLength(3);
    const ambient = lights.find((light) => light instanceof THREE.AmbientLight);
    const sun = lights.find((light) => light instanceof THREE.DirectionalLight);
    const fill = lights.find((light) => light instanceof THREE.HemisphereLight);
    const grade = daylight(null);
    expect(ambient?.intensity).toBeCloseTo(Math.PI * 0.22);
    expect(fill?.intensity).toBeCloseTo(grade.fillIntensity);
    expect(fill?.castShadow).toBe(false);
    if (fill instanceof THREE.HemisphereLight) {
      expect(fill.color.equals(new THREE.Color(grade.fillSky))).toBe(true);
      expect(fill.groundColor.equals(new THREE.Color(grade.fillGround))).toBe(true);
    }
    expect(sun?.castShadow).toBe(true);
    expect(sun?.position.y).toBe(28);
    if (sun instanceof THREE.DirectionalLight) {
      expect(sun.shadow.autoUpdate).toBe(false);
      expect(sun.shadow.needsUpdate).toBe(true);
    }
    expect(scene.background).toBeNull();
    const ground = scene.getObjectByName("ground");
    const groundMaterial = ground instanceof THREE.Mesh ? ground.material : null;
    expect(groundMaterial instanceof THREE.MeshLambertMaterial && groundMaterial.color.getHexString()).toBe(
      groundColour("infographic").slice(1),
    );
    expect(ground instanceof THREE.Mesh && ground.receiveShadow).toBe(true);
    const bodies: THREE.Mesh[] = [];
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name === "body") {
        bodies.push(object);
      }
      expect(object.userData.url).toBeUndefined();
    });
    expect(bodies).toHaveLength(3);
    expect(new Set(bodies.map((mesh) => mesh.geometry)).size).toBe(1);
    expect(bodies.every((mesh) => mesh.material instanceof THREE.MeshLambertMaterial)).toBe(true);
    expect(bodies.every((mesh) => mesh.castShadow === true && mesh.receiveShadow === true)).toBe(true);
    const zone = bodies.find((mesh) => mesh.userData.objectId === "zone-garden");
    const material = zone?.material;
    if (!(material instanceof THREE.MeshLambertMaterial)) {
      throw new Error("zone material");
    }
    expect(material.color.getHexString()).toBe(COLOURS.royal.slice(1));
    const tank = scene.getObjectByName("block:tank-main");
    expect(tank?.children.some((child) => child.name === "fill")).toBe(false);
  });

  it("opens one tank, draws its water, and fades every other block", () => {
    const scene = new THREE.Scene();
    const tank = blocks().find((block) => block.id === "tank-main");
    if (tank === undefined) {
      throw new Error("tank");
    }
    buildYard(scene, {
      blocks: [...blocks(), { ...tank, id: "tank-other", position: [12, 0, 0] }],
      fillById: new Map([
        ["tank-main", 0.5],
        ["tank-other", 0.8],
      ]),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      openId: "tank-main",
    });
    const open = scene.getObjectByName("block:tank-main");
    const other = scene.getObjectByName("block:tank-other");
    const zone = scene.getObjectByName("block:zone-garden");
    const ground = scene.getObjectByName("ground");
    const openBody = open?.children.find((child) => child.name === "body");
    const openFill = open?.children.find((child) => child.name === "fill");
    const otherBody = other?.children.find((child) => child.name === "body");
    const zoneBody = zone?.children.find((child) => child.name === "body");
    if (
      !(openBody instanceof THREE.Mesh) ||
      !(openFill instanceof THREE.Mesh) ||
      !(otherBody instanceof THREE.Mesh) ||
      !(zoneBody instanceof THREE.Mesh) ||
      !(ground instanceof THREE.Mesh)
    ) {
      throw new Error("open tank");
    }
    expect(other?.children.some((child) => child.name === "fill")).toBe(false);
    expect(hasUpwardCap(openBody.geometry)).toBe(false);
    expect(hasUpwardCap(otherBody.geometry)).toBe(true);
    expect(openFill.scale.y).toBeCloseTo(1.26, 5);
    const openMaterial = openBody.material;
    const otherMaterial = otherBody.material;
    const zoneMaterial = zoneBody.material;
    const groundMaterial = ground.material;
    if (
      !(openMaterial instanceof THREE.MeshLambertMaterial) ||
      !(otherMaterial instanceof THREE.MeshLambertMaterial) ||
      !(zoneMaterial instanceof THREE.MeshLambertMaterial) ||
      !(groundMaterial instanceof THREE.MeshLambertMaterial)
    ) {
      throw new Error("materials");
    }
    expect(openMaterial.opacity).toBe(1);
    expect(openMaterial.transparent).toBe(false);
    expect(otherMaterial.opacity).toBeCloseTo(0.28);
    expect(otherMaterial.transparent).toBe(true);
    expect(zoneMaterial.opacity).toBeCloseTo(0.28);
    expect(groundMaterial.opacity).toBe(1);
    expect(groundMaterial.transparent).toBe(false);
  });

  it("fades the yard around a zone and leaves every tank closed", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map([["tank-main", 0.5]]),
      activeIds: new Set(["zone-garden"]),
      highlightedIds: new Set(),
      selectedId: null,
      focusId: "zone-garden",
    });
    const zone = scene.getObjectByName("block:zone-garden");
    const tank = scene.getObjectByName("block:tank-main");
    const pump = scene.getObjectByName("block:pump-house");
    const zoneBody = zone?.children.find((child) => child.name === "body");
    const tankBody = tank?.children.find((child) => child.name === "body");
    const pumpBody = pump?.children.find((child) => child.name === "body");
    if (!(zoneBody instanceof THREE.Mesh) || !(tankBody instanceof THREE.Mesh) || !(pumpBody instanceof THREE.Mesh)) {
      throw new Error("bodies");
    }
    expect(tank?.children.some((child) => child.name === "fill")).toBe(false);
    expect(hasUpwardCap(tankBody.geometry)).toBe(true);
    const zoneMaterial = zoneBody.material;
    const tankMaterial = tankBody.material;
    const pumpMaterial = pumpBody.material;
    if (
      !(zoneMaterial instanceof THREE.MeshLambertMaterial) ||
      !(tankMaterial instanceof THREE.MeshLambertMaterial) ||
      !(pumpMaterial instanceof THREE.MeshLambertMaterial)
    ) {
      throw new Error("materials");
    }
    expect(zoneMaterial.opacity).toBe(1);
    expect(zoneMaterial.transparent).toBe(false);
    expect(zoneMaterial.color.getHexString()).toBe(COLOURS.royal.slice(1));
    expect(tankMaterial.opacity).toBeCloseTo(0.28);
    expect(pumpMaterial.opacity).toBeCloseTo(0.28);
  });

  it("draws no fill at fraction 0 and pulses a pump without replacing its material", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map([["tank-main", 0]]),
      activeIds: new Set(["pump-house"]),
      highlightedIds: new Set(["zone-garden"]),
      selectedId: null,
    });
    const tank = scene.getObjectByName("block:tank-main");
    expect(tank?.children.some((child) => child.name === "fill")).toBe(false);
    let pumpMaterial: THREE.Material | undefined;
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.userData.objectId === "pump-house") {
        pumpMaterial = object.material as THREE.Material;
      }
    });
    pulsePumps(scene, 0);
    const first = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.emissiveIntensity : 0;
    const resting = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.color.getHexString() : "";
    pulsePumps(scene, Math.PI / 8);
    const second = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.emissiveIntensity : 0;
    const peaked = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.color.getHexString() : "";
    const emissive = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.emissive.getHexString() : "";
    expect(first).not.toBe(second);
    expect(channelGap(peaked, "2f5bff")).toBeLessThan(channelGap(resting, "2f5bff"));
    expect(emissive).toBe(peaked);
    pulsePumps(scene, 0);
    const again = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.color.getHexString() : "";
    expect(again).toBe(resting);
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.userData.objectId === "pump-house") {
        expect(object.material).toBe(pumpMaterial);
      }
    });
    let highlighted = "";
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.userData.objectId === "zone-garden") {
        const material = object.material;
        if (material instanceof THREE.MeshLambertMaterial) {
          highlighted = material.color.getHexString();
        }
      }
    });
    expect(highlighted).toBe("ff8d8d");
  });

  it("paints an idle block the plain face, not its stored token", () => {
    const scene = new THREE.Scene();
    const green = blocks().find((block) => block.id === "zone-garden");
    if (green === undefined) {
      throw new Error("zone");
    }
    buildYard(scene, {
      blocks: [{ ...green, id: "idle" }],
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
    });
    let painted = "";
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.userData.objectId === "idle") {
        const material = object.material;
        if (material instanceof THREE.MeshLambertMaterial) {
          painted = material.color.getHexString();
        }
      }
    });
    expect(painted).toBe(blockColour("infographic").slice(1));
    expect(painted).not.toBe(COLOURS.green.slice(1));
  });

  it("keeps an open zone royal and paints a stored royal block the plain face", () => {
    const scene = new THREE.Scene();
    const green = blocks().find((block) => block.id === "zone-garden");
    if (green === undefined) {
      throw new Error("zone");
    }
    buildYard(scene, {
      blocks: [
        { ...green, id: "open" },
        { ...green, id: "stored-royal", colour: "royal", position: [10, 0, 0] },
      ],
      fillById: new Map(),
      activeIds: new Set(["open"]),
      highlightedIds: new Set(),
      selectedId: null,
      style: "pale",
    });
    const painted = new Map<string, string>();
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name === "body" && typeof object.userData.objectId === "string") {
        const material = object.material;
        if (material instanceof THREE.MeshLambertMaterial) {
          painted.set(object.userData.objectId, material.color.getHexString());
        }
      }
    });
    expect(painted.get("open")).toBe(COLOURS.royal.slice(1));
    expect(painted.get("stored-royal")).toBe(blockColour("pale").slice(1));
    expect(scene.background).toBeNull();
  });

  it("draws only the selected block at half opacity", () => {
    const scene = new THREE.Scene();
    const green = blocks().find((block) => block.id === "zone-garden");
    if (green === undefined) {
      throw new Error("zone");
    }
    buildYard(scene, {
      blocks: [
        { ...green, id: "picked" },
        { ...green, id: "other", position: [10, 0, 0] },
      ],
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: "picked",
    });
    const materials = new Map<string, THREE.MeshLambertMaterial>();
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name === "body") {
        const material = object.material;
        if (material instanceof THREE.MeshLambertMaterial && typeof object.userData.objectId === "string") {
          materials.set(object.userData.objectId, material);
        }
      }
    });
    const picked = materials.get("picked");
    const other = materials.get("other");
    if (picked === undefined || other === undefined) {
      throw new Error("bodies");
    }
    expect(picked.transparent).toBe(true);
    expect(picked.opacity).toBeCloseTo(0.5);
    expect(picked.depthWrite).toBe(false);
    expect(picked.color.getHexString()).toBe(blockColour("infographic").slice(1));
    expect(other.color.getHexString()).toBe(picked.color.getHexString());
    expect(other.opacity).toBe(1);
    expect(other.transparent).toBe(false);
    expect(other).not.toBe(picked);
  });

  it("shares a box for a flat rectangle and draws a fence as its own thin mesh", () => {
    const scene = new THREE.Scene();
    const green = blocks().find((block) => block.id === "zone-garden");
    if (green === undefined) {
      throw new Error("zone");
    }
    buildYard(scene, {
      blocks: [
        { ...green, id: "plain" },
        { ...green, id: "other", position: [8, 0, 0] },
        {
          ...green,
          id: "fence",
          position: [12, 0, 0],
          profile: { kind: "fence", flute: "trapezoid" },
        },
      ],
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: "fence",
    });
    const bodies = new Map<string, THREE.Mesh>();
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name === "body" && typeof object.userData.objectId === "string") {
        bodies.set(object.userData.objectId, object);
      }
    });
    const plain = bodies.get("plain");
    const other = bodies.get("other");
    const fence = bodies.get("fence");
    if (plain === undefined || other === undefined || fence === undefined) {
      throw new Error("bodies");
    }
    expect(plain.geometry).toBe(other.geometry);
    expect(plain.geometry.type).toBe("BoxGeometry");
    expect(fence.geometry).not.toBe(plain.geometry);
    fence.geometry.computeBoundingBox();
    const bounds = fence.geometry.boundingBox;
    if (bounds === null) {
      throw new Error("bounds");
    }
    expect(bounds.max.z - bounds.min.z).toBeGreaterThan(0.15);
    expect(bounds.max.z - bounds.min.z).toBeLessThan(0.5);
    expect(fence.scale.x).toBe(1);
    const group = scene.getObjectByName("block:fence");
    const hit = group?.getObjectByName("hit");
    expect(hit).toBeInstanceOf(THREE.Mesh);
    if (hit instanceof THREE.Mesh) {
      expect(hit.scale.z).toBe(green.size[2]);
      const material = hit.material;
      expect(material instanceof THREE.Material && material.opacity).toBe(0);
    }
    const faded = fence.material;
    expect(faded instanceof THREE.MeshLambertMaterial && faded.opacity).toBeCloseTo(0.5);
  });

  it("draws a pump shape as its own mesh with a full-size hit box", () => {
    const scene = new THREE.Scene();
    const pump = blocks().find((block) => block.id === "pump-house");
    if (pump === undefined) {
      throw new Error("pump");
    }
    buildYard(scene, {
      blocks: [{ ...pump, shape: "pump" }],
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
    });
    const group = scene.getObjectByName("block:pump-house");
    const body = group?.children.find((child) => child.name === "body");
    const hit = group?.getObjectByName("hit");
    expect(body instanceof THREE.Mesh && body.geometry.type).toBe("BufferGeometry");
    expect(body instanceof THREE.Mesh && body.scale.toArray()).toEqual([1, 1, 1]);
    expect(hit).toBeInstanceOf(THREE.Mesh);
    if (hit instanceof THREE.Mesh) {
      expect(hit.scale.toArray()).toEqual([pump.size[0], pump.size[1], pump.size[2]]);
      const material = hit.material;
      expect(material instanceof THREE.Material && material.opacity).toBe(0);
    }
  });

  it("draws a garden bed and a pot as their own meshes with a full-size hit box", () => {
    const scene = new THREE.Scene();
    const zone = blocks().find((block) => block.id === "zone-garden");
    if (zone === undefined) {
      throw new Error("zone");
    }
    buildYard(scene, {
      blocks: [
        { ...zone, id: "bed", shape: "garden-bed" },
        { ...zone, id: "pot", shape: "pot", position: [8, 0, 0] },
        { ...zone, id: "pots", shape: "thin-pots", potsAcross: 4, potRows: 3, position: [12, 0, 0] },
      ],
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
    });
    for (const id of ["bed", "pot", "pots"]) {
      const group = scene.getObjectByName(`block:${id}`);
      const body = group?.children.find((child) => child.name === "body");
      const hit = group?.getObjectByName("hit");
      expect(body instanceof THREE.Mesh && body.geometry.type).toBe("BufferGeometry");
      expect(body instanceof THREE.Mesh && body.scale.toArray()).toEqual([1, 1, 1]);
      expect(hit).toBeInstanceOf(THREE.Mesh);
      if (hit instanceof THREE.Mesh) {
        expect(hit.scale.toArray()).toEqual([zone.size[0], zone.size[1], zone.size[2]]);
        const material = hit.material;
        expect(material instanceof THREE.Material && material.opacity).toBe(0);
      }
    }
  });

  it("paints a tree with the block colour, and keeps a full-size hit box", () => {
    const scene = new THREE.Scene();
    const zone = blocks().find((block) => block.id === "zone-garden");
    if (zone === undefined) {
      throw new Error("zone");
    }
    buildYard(scene, {
      blocks: [
        { ...zone, id: "oak", type: "plant", shape: "tree", growth: "full" },
        { ...zone, id: "vine", shape: "trellis", growth: "mid", position: [8, 0, 0] },
        { ...zone, id: "rail", shape: "trellis", growth: "full", position: [16, 0, 0] },
        { ...zone, id: "bush", shape: "shrub", growth: "small", position: [12, 0, 0] },
        { ...zone, id: "hedge", shape: "shrub", growth: "full", position: [20, 0, 0] },
      ],
      fillById: new Map(),
      activeIds: new Set(["vine"]),
      highlightedIds: new Set(["bush"]),
      selectedId: "oak",
    });
    for (const id of ["oak", "vine", "rail", "bush", "hedge"]) {
      const group = scene.getObjectByName(`block:${id}`);
      const body = group?.children.find((child) => child.name === "body");
      const hit = group?.getObjectByName("hit");
      expect(body instanceof THREE.Mesh && body.scale.toArray()).toEqual([1, 1, 1]);
      expect(hit instanceof THREE.Mesh && hit.scale.toArray()).toEqual([zone.size[0], zone.size[1], zone.size[2]]);
      if (body instanceof THREE.Mesh && body.geometry instanceof THREE.BufferGeometry) {
        expect(body.geometry.groups).toHaveLength(2);
      }
    }
    const oak = scene.getObjectByName("block:oak")?.children.find((child) => child.name === "body");
    const vine = scene.getObjectByName("block:vine")?.children.find((child) => child.name === "body");
    const rail = scene.getObjectByName("block:rail")?.children.find((child) => child.name === "body");
    const bush = scene.getObjectByName("block:bush")?.children.find((child) => child.name === "body");
    const hedge = scene.getObjectByName("block:hedge")?.children.find((child) => child.name === "body");
    const oakMaterials = oak instanceof THREE.Mesh ? oak.material : null;
    const vineMaterials = vine instanceof THREE.Mesh ? vine.material : null;
    const railMaterials = rail instanceof THREE.Mesh ? rail.material : null;
    const bushMaterials = bush instanceof THREE.Mesh ? bush.material : null;
    const hedgeMaterials = hedge instanceof THREE.Mesh ? hedge.material : null;
    if (
      !Array.isArray(oakMaterials) ||
      !Array.isArray(vineMaterials) ||
      !Array.isArray(railMaterials) ||
      !Array.isArray(bushMaterials) ||
      !Array.isArray(hedgeMaterials)
    ) {
      throw new Error("plant materials");
    }
    const oakWood = oakMaterials[0];
    const oakLeaf = oakMaterials[1];
    const vineWood = vineMaterials[0];
    const vineLeaf = vineMaterials[1];
    const railWood = railMaterials[0];
    const railLeaf = railMaterials[1];
    const bushWood = bushMaterials[0];
    const bushLeaf = bushMaterials[1];
    const hedgeWood = hedgeMaterials[0];
    const hedgeLeaf = hedgeMaterials[1];
    if (
      !(oakWood instanceof THREE.MeshLambertMaterial) ||
      !(oakLeaf instanceof THREE.MeshLambertMaterial) ||
      !(vineWood instanceof THREE.MeshLambertMaterial) ||
      !(vineLeaf instanceof THREE.MeshLambertMaterial) ||
      !(railWood instanceof THREE.MeshLambertMaterial) ||
      !(railLeaf instanceof THREE.MeshLambertMaterial) ||
      !(bushWood instanceof THREE.MeshLambertMaterial) ||
      !(bushLeaf instanceof THREE.MeshLambertMaterial) ||
      !(hedgeWood instanceof THREE.MeshLambertMaterial) ||
      !(hedgeLeaf instanceof THREE.MeshLambertMaterial)
    ) {
      throw new Error("lambert");
    }
    expect(oakWood.color.getHexString()).toBe(blockColour("infographic").slice(1));
    expect(oakLeaf.color.getHexString()).toBe(blockColour("infographic").slice(1));
    expect(oakWood.opacity).toBeCloseTo(0.5);
    expect(oakLeaf.opacity).toBeCloseTo(0.5);
    expect(oakWood.depthWrite).toBe(true);
    expect(oakLeaf.depthWrite).toBe(true);
    expect(vineWood.color.getHexString()).toBe(COLOURS.royal.slice(1));
    expect(vineLeaf.color.getHexString()).toBe(COLOURS.royal.slice(1));
    expect(vineWood.opacity).toBe(1);
    expect(vineLeaf.opacity).toBe(1);
    expect(railWood.color.getHexString()).toBe(blockColour("infographic").slice(1));
    expect(railLeaf.color.getHexString()).toBe(blockColour("infographic").slice(1));
    expect(bushWood.color.getHexString()).toBe(HIGHLIGHT_COLOUR.slice(1));
    expect(bushLeaf.color.getHexString()).toBe(HIGHLIGHT_COLOUR.slice(1));
    expect(hedgeWood.color.getHexString()).toBe(blockColour("infographic").slice(1));
    expect(hedgeLeaf.color.getHexString()).toBe(blockColour("infographic").slice(1));
  });

  it("writes depth on a selected finished body so the shape stays visible", () => {
    const zone = blocks().find((block) => block.id === "zone-garden");
    if (zone === undefined) {
      throw new Error("zone");
    }
    for (const shape of ["garden-bed", "pot", "thin-pots", "pump"] as const) {
      const scene = new THREE.Scene();
      buildYard(scene, {
        blocks: [{ ...zone, id: "picked", shape }],
        fillById: new Map(),
        activeIds: new Set(),
        highlightedIds: new Set(),
        selectedId: "picked",
      });
      const body = scene.getObjectByName("block:picked")?.children.find((child) => child.name === "body");
      const material = body instanceof THREE.Mesh ? body.material : null;
      expect(material instanceof THREE.MeshLambertMaterial && material.opacity).toBeCloseTo(0.5);
      expect(material instanceof THREE.MeshLambertMaterial && material.depthWrite).toBe(true);
    }
  });

  it("fills a round tank with a cylinder", () => {
    const scene = new THREE.Scene();
    const tank = blocks().find((block) => block.id === "tank-main");
    if (tank === undefined) {
      throw new Error("tank");
    }
    buildYard(scene, {
      blocks: [{ ...tank, shape: "cylinder" }],
      fillById: new Map([["tank-main", 0.5]]),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      openId: "tank-main",
    });
    const group = scene.getObjectByName("block:tank-main");
    const body = group?.children.find((child) => child.name === "body");
    const fill = group?.children.find((child) => child.name === "fill");
    expect(body instanceof THREE.Mesh && body.geometry instanceof THREE.CylinderGeometry).toBe(true);
    expect(body instanceof THREE.Mesh && body.geometry instanceof THREE.CylinderGeometry && body.geometry.parameters.openEnded).toBe(true);
    expect(fill instanceof THREE.Mesh && fill.geometry instanceof THREE.CylinderGeometry).toBe(true);
    expect(fill instanceof THREE.Mesh && fill.geometry instanceof THREE.CylinderGeometry && fill.geometry.parameters.openEnded).toBe(false);
  });

  it("draws a pulsing line and leaves a grey line still", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      focusId: "zone-garden",
      links: [
        {
          samples: [
            { x: 0, z: 0 },
            { x: 3, z: 0 },
          ],
          tone: "blue",
          pulse: true,
        },
        {
          samples: [
            { x: 0, z: 2 },
            { x: 3, z: 2 },
          ],
          tone: "yellow",
          pulse: true,
        },
        {
          samples: [
            { x: 0, z: 4 },
            { x: 3, z: 4 },
          ],
          tone: "grey",
          pulse: false,
        },
      ],
    });
    const meshes = scene.children.filter((child) => child.name === "link");
    expect(meshes).toHaveLength(3);
    const materials = meshes.map((mesh) => {
      if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshBasicMaterial)) {
        throw new Error("link");
      }
      expect(mesh.material.opacity).toBe(1);
      expect(mesh.castShadow).toBe(false);
      return mesh.material;
    });
    const blue = materials.find((material) => material.userData.peak === "#2f5bff");
    const yellow = materials.find((material) => material.userData.peak === "#e6b325");
    const grey = materials.find((material) => material.name === "link");
    if (blue === undefined || yellow === undefined || grey === undefined) {
      throw new Error("tones");
    }
    expect(blue.color.getHexString()).toBe("1c3fad");
    expect(yellow.color.getHexString()).toBe("8a5a08");
    expect(grey.color.getHexString()).toBe("8b93a1");
    const tank = scene.getObjectByName("block:tank-main")?.children.find((child) => child.name === "body");
    const tankMaterial = tank instanceof THREE.Mesh ? tank.material : null;
    expect(tankMaterial instanceof THREE.MeshLambertMaterial && tankMaterial.opacity).toBeCloseTo(0.28);
    pulseLinks(scene, Math.PI / 8);
    expect(blue.color.getHexString()).toBe("2f5bff");
    expect(yellow.color.getHexString()).toBe("e6b325");
    expect(grey.color.getHexString()).toBe("8b93a1");
  });

  it("redraws the shadow after the building shell is replaced", () => {
    const scene = new THREE.Scene();
    const idle = {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set<string>(),
      highlightedIds: new Set<string>(),
      selectedId: null,
    };
    buildYard(scene, idle);
    const sun = scene.children.find((child) => child instanceof THREE.DirectionalLight);
    if (!(sun instanceof THREE.DirectionalLight)) {
      throw new Error("sun");
    }
    sun.shadow.needsUpdate = false;
    updateBuildingViews(scene, { ...idle, towardCamera: [-1, 1, -1] });
    expect(sun.shadow.needsUpdate).toBe(true);
  });

  it("wakes the canvas for a flight, a drag, or a pulse", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
    });
    expect(sceneHasPulse(scene)).toBe(false);
    expect(frameContinues(false, false, false)).toBe(false);
    expect(frameContinues(true, false, false)).toBe(true);
    expect(frameContinues(false, true, false)).toBe(true);
    expect(frameContinues(false, false, true)).toBe(true);
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(["pump-house"]),
      highlightedIds: new Set(),
      selectedId: null,
    });
    expect(sceneHasPulse(scene)).toBe(true);
  });

  it("draws a building as its own shell", () => {
    const scene = new THREE.Scene();
    const house = blocksFromLayout({
      revision: 1,
      objects: [
        {
          id: "house",
          type: "building",
          name: "House",
          position: { x: -8, y: 0, z: -8 },
          size: { x: 6, y: 4, z: 6 },
          facing: 0,
          colour: "slate",
          roof: { kind: "shed", rise: 2 },
        },
      ],
    });
    buildYard(scene, {
      blocks: house,
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
    });
    const group = scene.getObjectByName("building:house");
    expect(group).toBeDefined();
    const solid = group?.children.find((child) => child.name === "solid");
    expect(solid).toBeInstanceOf(THREE.Mesh);
  });
});

/**
 * Report whether a mesh has a face on its highest Y, pointing up.
 *
 * @param geometry - Body geometry in local space.
 * @returns True when a top cap is present.
 */
function hasUpwardCap(geometry: THREE.BufferGeometry): boolean {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  let maxY = Number.NEGATIVE_INFINITY;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    maxY = Math.max(maxY, position.getY(vertex));
  }
  const capped = (a: number, b: number, c: number): boolean => {
    const ay = position.getY(a);
    const by = position.getY(b);
    const cy = position.getY(c);
    const edge = (from: number, to: number): [number, number, number] => [
      position.getX(to) - position.getX(from),
      position.getY(to) - position.getY(from),
      position.getZ(to) - position.getZ(from),
    ];
    const u = edge(a, b);
    const v = edge(a, c);
    const ny = u[2] * v[0] - u[0] * v[2];
    const high = ay > maxY - 1e-3 && by > maxY - 1e-3 && cy > maxY - 1e-3;
    return high && ny > 0.5;
  };
  if (index === null) {
    for (let vertex = 0; vertex + 2 < position.count; vertex += 3) {
      if (capped(vertex, vertex + 1, vertex + 2)) {
        return true;
      }
    }
    return false;
  }
  for (let vertex = 0; vertex + 2 < index.count; vertex += 3) {
    if (capped(index.getX(vertex), index.getX(vertex + 1), index.getX(vertex + 2))) {
      return true;
    }
  }
  return false;
}
