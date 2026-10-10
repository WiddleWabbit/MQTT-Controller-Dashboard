import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { COLOURS } from "./colours";
import { blocksFromLayout } from "./poses";
import { buildYard, pulsePumps } from "./scene";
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

describe("buildYard", () => {
  it("puts an easterly sun on +X and turns the shadow off below 8 degrees", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      north: 0,
      sun: { elevation: 0, azimuth: 90 },
    });
    const sun = scene.children.find((child) => child instanceof THREE.DirectionalLight);
    const ground = scene.getObjectByName("ground");
    if (!(sun instanceof THREE.DirectionalLight) || !(ground instanceof THREE.Mesh)) {
      throw new Error("sun");
    }
    expect(sun.position.x).toBeCloseTo(ground.position.x + 40);
    expect(sun.position.y).toBeCloseTo(0);
    expect(sun.position.z).toBeCloseTo(ground.position.z);
    expect(sun.castShadow).toBe(false);
    expect(sun.intensity).toBeCloseTo(Math.PI * 0.85);
  });

  it("drops the directional light at night", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map(),
      activeIds: new Set(),
      highlightedIds: new Set(),
      selectedId: null,
      north: 0,
      sun: { elevation: -90, azimuth: 0 },
    });
    const lights = scene.children.filter((child) => child instanceof THREE.Light);
    const ambient = lights.find((light) => light instanceof THREE.AmbientLight);
    const sun = lights.find((light) => light instanceof THREE.DirectionalLight);
    expect(ambient?.intensity).toBeCloseTo(Math.PI * 0.45);
    expect(sun?.intensity).toBe(0);
    expect(sun?.castShadow).toBe(false);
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
    expect(lights).toHaveLength(2);
    const ambient = lights.find((light) => light instanceof THREE.AmbientLight);
    const sun = lights.find((light) => light instanceof THREE.DirectionalLight);
    expect(ambient?.intensity).toBeCloseTo(Math.PI * 0.62);
    expect(sun?.castShadow).toBe(true);
    expect(sun?.position.y).toBe(28);
    const ground = scene.getObjectByName("ground");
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
    expect(tank?.children.some((child) => child.name === "fill")).toBe(true);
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
    pulsePumps(scene, Math.PI / 8);
    const second = pumpMaterial instanceof THREE.MeshLambertMaterial ? pumpMaterial.emissiveIntensity : 0;
    expect(first).not.toBe(second);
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

  it("paints an idle block with its own token", () => {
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
    expect(painted).toBe(COLOURS.green.slice(1));
    expect(new Set(Object.values(COLOURS)).size).toBe(6);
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
    expect(picked.color.getHexString()).toBe(COLOURS.green.slice(1));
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
    });
    const group = scene.getObjectByName("block:tank-main");
    const body = group?.children.find((child) => child.name === "body");
    const fill = group?.children.find((child) => child.name === "fill");
    expect(body instanceof THREE.Mesh && body.geometry.type).toBe("CylinderGeometry");
    expect(fill instanceof THREE.Mesh && fill.geometry.type).toBe("CylinderGeometry");
  });
});
