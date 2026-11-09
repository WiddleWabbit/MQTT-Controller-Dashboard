import { describe, expect, it } from "vitest";
import {
  assignHardware,
  blocksFromLayout,
  cardShift,
  editModeAvailable,
  frontPose,
  groundSize,
  highlightedObjectIds,
  homePose,
  lerpPose,
  poseContains,
  shiftAside,
  focusPose,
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

  it("copies a thin-pot grid onto the block the scene draws", () => {
    const blocks = blocksFromLayout({
      revision: 1,
      objects: [
        {
          id: "pots",
          type: "zone",
          name: "Pots",
          position: { x: 0, y: 0, z: 0 },
          size: { x: 4, y: 2, z: 1 },
          facing: 0,
          colour: "green",
          shape: "thin-pots",
          pots_across: 8,
          pot_rows: 5,
        },
      ],
    });
    expect(blocks[0]?.potsAcross).toBe(8);
    expect(blocks[0]?.potRows).toBe(5);
  });

  it("copies plant growth and treats a missing stage as full", () => {
    const blocks = blocksFromLayout({
      revision: 1,
      objects: [
        {
          id: "vine",
          type: "zone",
          name: "Vine",
          position: { x: 0, y: 0, z: 0 },
          size: { x: 2, y: 3, z: 1 },
          facing: 0,
          colour: "green",
          shape: "trellis",
          growth: "small",
        },
        {
          id: "oak",
          type: "plant",
          name: "Oak",
          position: { x: 4, y: 0, z: 0 },
          size: { x: 2, y: 4, z: 2 },
          facing: 0,
          colour: "green",
          shape: "tree",
        },
        {
          id: "hedge",
          type: "zone",
          name: "Hedge",
          position: { x: 8, y: 0, z: 0 },
          size: { x: 4, y: 3, z: 1 },
          facing: 0,
          colour: "green",
          shape: "trellis",
          uprights: 11,
        },
      ],
    });
    expect(blocks[0]?.growth).toBe("small");
    expect(blocks[0]?.uprights).toBe(8);
    expect(blocks[1]?.growth).toBe("full");
    expect(blocks[1]).not.toHaveProperty("uprights");
    expect(blocks[2]?.uprights).toBe(11);
    expect(blocks[0]).not.toHaveProperty("potsAcross");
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

  it("leaves a building out of the frame unless it extends the yard", () => {
    const tank = blocksFromLayout(layout)[0];
    if (tank === undefined) {
      throw new Error("missing tank");
    }
    const building = {
      id: "house",
      type: "building" as const,
      name: "House",
      position: [40, 0, 0] as [number, number, number],
      size: [10, 20, 8] as [number, number, number],
      facing: 0 as const,
      colour: "slate" as const,
      roof: { kind: "gable" as const, rise: 4 },
      extendsYard: false,
    };
    const alone = homePose([tank]);
    expect(groundSize([tank, building])).toEqual(groundSize([tank]));
    expect(homePose([tank, building])).toEqual(alone);
    const extended = { ...building, extendsYard: true };
    expect(groundSize([tank, extended]).centerX).toBeGreaterThan(groundSize([tank]).centerX);
    expect(homePose([tank, extended]).frame[1]).toBeGreaterThan(alone.frame[1]);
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

describe("focusPose", () => {
  it("keeps the home diagonal and frames a ring of ground around the block", () => {
    const block = blocksFromLayout(layout)[0];
    if (block === undefined) {
      throw new Error("missing block");
    }
    const pose = focusPose(block);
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
    const [px, py, pz] = block.position;
    const [sx, , sz] = block.size;
    expect(poseContains(pose, [px + sx + 1, py, pz + sz / 2])).toBe(true);
    expect(poseContains(pose, [px + sx / 2, py, pz - 1])).toBe(true);
    expect(poseContains(pose, [px + 40, py, pz])).toBe(false);
    expect(frontPose(block).position[1]).toBeCloseTo(frontPose(block).target[1], 5);
  });

  it("slides the subject into the open area beside a side card, and above a bottom card", () => {
    const block = blocksFromLayout(layout)[0];
    if (block === undefined) {
      throw new Error("missing block");
    }
    const pose = focusPose(block);
    expect(cardShift(1400, 800)).toEqual({ rightPx: 270, upPx: 0 });
    const wide = shiftAside(pose, 1400, 800);
    expect(viewAxis(wide, pose.target, "right")).toBeGreaterThan(0);
    expect(cardShift(600, 900)).toEqual({ rightPx: 0, upPx: 195 });
    const narrow = shiftAside(pose, 600, 900);
    expect(viewAxis(narrow, pose.target, "up")).toBeGreaterThan(0);
    expect(shiftAside(pose, 0, 0)).toBe(pose);
  });

  it("keeps ground beside a short zone inside the frame", () => {
    const zone = blocksFromLayout(layout).find((block) => block.id === "zone-garden");
    if (zone === undefined) {
      throw new Error("zone");
    }
    expect(poseContains(focusPose(zone), [9, 0, 1])).toBe(true);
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

/**
 * Signed distance of a world point from the pose target, on one camera axis.
 *
 * @param pose - Camera pose.
 * @param point - World point.
 * @param axis - Right or up in view space.
 * @returns The projection. Positive right is screen-right. Positive up is screen-up.
 */
function viewAxis(
  pose: { position: [number, number, number]; target: [number, number, number] },
  point: [number, number, number],
  axis: "right" | "up",
): number {
  const backward = pose.position.map((value, index) => value - pose.target[index]) as [
    number,
    number,
    number,
  ];
  const length = Math.hypot(backward[0], backward[1], backward[2]);
  const back: [number, number, number] = [backward[0] / length, backward[1] / length, backward[2] / length];
  const right: [number, number, number] = [back[2], 0, -back[0]];
  const rightLength = Math.hypot(right[0], right[1], right[2]);
  const unitRight: [number, number, number] = [right[0] / rightLength, right[1] / rightLength, right[2] / rightLength];
  const up: [number, number, number] = [
    back[1] * unitRight[2] - back[2] * unitRight[1],
    back[2] * unitRight[0] - back[0] * unitRight[2],
    back[0] * unitRight[1] - back[1] * unitRight[0],
  ];
  const basis = axis === "right" ? unitRight : up;
  return (point[0] - pose.target[0]) * basis[0] + (point[1] - pose.target[1]) * basis[1] + (point[2] - pose.target[2]) * basis[2];
}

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
