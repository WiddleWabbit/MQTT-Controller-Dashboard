import { describe, expect, it } from "vitest";
import {
  assignHardware,
  blocksFromLayout,
  editModeAvailable,
  frontPose,
  groundSize,
  highlightedObjectIds,
  homePose,
  lerpPose,
} from "./poses";
import type { Facing, YardLayout } from "./types";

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
      facing: 90,
      colour: "green",
    },
  ],
};

describe("blocksFromLayout", () => {
  it("has no asset urls", () => {
    const blocks = blocksFromLayout(layout);
    expect(Object.keys(blocks[0] ?? {})).toEqual([
      "id",
      "type",
      "name",
      "position",
      "size",
      "facing",
      "colour",
      "shape",
      "profile",
    ]);
    expect(blocks[0]?.shape).toBe("box");
    expect(blocks[0]?.profile).toEqual({ kind: "flat" });
    expect(JSON.stringify(blocks)).not.toContain("http");
    expect(blocks[1]?.position).toEqual([6, 0, 0]);
  });
});

describe("homePose", () => {
  it("pitches to asin(1 / sqrt(3))", () => {
    const pose = homePose(blocksFromLayout(layout));
    const offset = pose.position.map((value, index) => value - pose.target[index]) as [
      number,
      number,
      number,
    ];
    const length = Math.hypot(offset[0], offset[1], offset[2]);
    const pitch = Math.asin(offset[1] / length) * (180 / Math.PI);
    const expected = Math.asin(1 / Math.sqrt(3)) * (180 / Math.PI);
    expect(Math.abs(pitch - expected)).toBeLessThan(0.01);
    expect(pose.up).toEqual([0, 1, 0]);
  });

  it("frames an empty yard on a 32 by 32 ground", () => {
    expect(groundSize([])).toEqual({ width: 32, depth: 32, centerX: 0, centerZ: 0 });
    const pose = homePose([]);
    expect(pose.target).toEqual([0, 0, 0]);
  });
});

describe("frontPose", () => {
  it("sits on the facing normal for all four facings", () => {
    const facings: Facing[] = [0, 90, 180, 270];
    const expected: Record<Facing, [number, number, number]> = {
      0: [0, 0, -1],
      90: [-1, 0, 0],
      180: [0, 0, 1],
      270: [1, 0, 0],
    };
    for (const facing of facings) {
      const block = blocksFromLayout(layout)[0];
      if (block === undefined) {
        throw new Error("missing block");
      }
      const pose = frontPose({ ...block, facing });
      const offset = pose.position.map((value, index) => value - pose.target[index]) as [
        number,
        number,
        number,
      ];
      const length = Math.hypot(offset[0], offset[1], offset[2]);
      const normal = expected[facing];
      expect(offset[0] / length).toBeCloseTo(normal[0], 5);
      expect(offset[1] / length).toBeCloseTo(normal[1], 5);
      expect(offset[2] / length).toBeCloseTo(normal[2], 5);
      expect(pose.up).toEqual([0, 1, 0]);
      expect(pose.frame[0]).toBeCloseTo((4 / 2) * 1.4, 5);
      expect(pose.frame[1]).toBeCloseTo((3 / 2) * 1.4, 5);
    }
  });
});

describe("lerpPose", () => {
  it("returns the endpoints", () => {
    const a = homePose([]);
    const b = frontPose(blocksFromLayout(layout)[0] ?? homeBox());
    expect(lerpPose(a, b, 0)).toBe(a);
    expect(lerpPose(a, b, 1)).toBe(b);
    const mid = lerpPose(a, b, 0.5);
    expect(mid.position[0]).not.toBe(a.position[0]);
  });
});

describe("editModeAvailable", () => {
  it("is hidden when the viewport is narrow or the operator is signed out", () => {
    expect(editModeAvailable(768, true)).toBe(false);
    expect(editModeAvailable(769, false)).toBe(false);
    expect(editModeAvailable(769, true)).toBe(true);
  });
});

describe("highlightedObjectIds", () => {
  it("highlights every object bound to the selected controller prefix", () => {
    const ids = highlightedObjectIds("controller-board", layout.objects.concat({
      id: "controller-board",
      type: "controller",
      name: "Controller",
      position: { x: 0, y: 0, z: 0 },
      size: { x: 1, y: 1, z: 1 },
      facing: 0,
      colour: "slate",
    }), [
      {
        object_id: "controller-board",
        prefix: "watering",
        slot: null,
        channel: null,
        kind: "controller",
      },
      {
        object_id: "zone-garden",
        prefix: "watering",
        slot: 1,
        channel: 1,
        kind: "solenoid",
      },
      {
        object_id: "tank-main",
        prefix: "shed",
        slot: 1,
        channel: 1,
        kind: "sensor",
      },
    ]);
    expect(ids).toEqual(["zone-garden", "controller-board"]);
  });
});

describe("assignHardware", () => {
  it("replaces the object on a channel and releases its previous link", () => {
    const first = assignHardware([], "zone-garden", {
      prefix: "watering",
      slot: 1,
      channel: 1,
      kind: "solenoid",
    });
    const moved = assignHardware(first, "zone-garden", {
      prefix: "watering",
      slot: 1,
      channel: 2,
      kind: "solenoid",
    });
    expect(moved).toEqual([
      {
        object_id: "zone-garden",
        prefix: "watering",
        slot: 1,
        channel: 2,
        kind: "solenoid",
      },
    ]);
    expect(assignHardware(moved, "", {
      prefix: "watering",
      slot: 1,
      channel: 2,
      kind: "solenoid",
    })).toEqual([]);
  });
});

function homeBox() {
  return blocksFromLayout(layout)[0] ?? {
    id: "x",
    type: "zone" as const,
    name: "x",
    position: [0, 0, 0] as [number, number, number],
    size: [1, 1, 1] as [number, number, number],
    facing: 0 as const,
    colour: "green" as const,
  };
}
