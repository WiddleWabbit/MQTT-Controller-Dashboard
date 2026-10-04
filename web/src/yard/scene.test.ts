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
  it("adds the ground and every block with shared boxes and a soft sun shadow", () => {
    const scene = new THREE.Scene();
    buildYard(scene, {
      blocks: blocks(),
      fillById: new Map([["tank-main", 0.5]]),
      activeIds: new Set(["zone-garden", "pump-house"]),
      highlightedIds: new Set(),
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
});
