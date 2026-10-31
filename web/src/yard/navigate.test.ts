import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { screenAxes } from "./frame";
import {
  MAX_CAMERA_ELEVATION,
  MIN_CAMERA_ELEVATION,
  applyNudge,
  emptyNavigation,
  emptyNudge,
  framedBlock,
  navigationAllowed,
  orbitByPixels,
  orbitNavigation,
  panByPixels,
  panNavigation,
  settleNavigation,
} from "./navigate";
import { homePose } from "./poses";
import type { CameraPose } from "./types";

const HOME_OFFSET: CameraPose = {
  position: [1, 1, 1],
  target: [0, 0, 0],
  up: [0, 1, 0],
  zoom: 1,
  frame: [4, 2],
};

describe("applyNudge", () => {
  it("leaves the home pose alone until the operator drags", () => {
    const base = homePose([]);
    expect(applyNudge(base, emptyNudge())).toBe(base);
  });

  it("drags the yard with the pointer and keeps the offset and the frame", () => {
    const base = homePose([]);
    const axes = screenAxes(subtract(base.position, base.target));
    const right = panByPixels(emptyNudge(), base, 10, 0, 100, 100);
    const movedRight = applyNudge(base, right);
    const rightShift = screenShift(subtract(movedRight.target, base.target), axes);
    expect(rightShift.right).toBeCloseTo(10);
    expect(rightShift.up).toBeCloseTo(0);
    const kept = subtract(movedRight.position, movedRight.target);
    const original = subtract(base.position, base.target);
    expect(kept[0]).toBeCloseTo(original[0]);
    expect(kept[1]).toBeCloseTo(original[1]);
    expect(kept[2]).toBeCloseTo(original[2]);
    expect(movedRight.frame).toEqual(base.frame);

    const down = panByPixels(emptyNudge(), base, 0, 10, 100, 100);
    const movedDown = applyNudge(base, down);
    const downShift = screenShift(subtract(movedDown.target, base.target), axes);
    expect(downShift.up).toBeCloseTo(-10);
    expect(downShift.right).toBeCloseTo(0);
  });

  it("yaws a quarter turn clockwise from above", () => {
    const turned = applyNudge(HOME_OFFSET, { yaw: Math.PI / 2, pitch: 0, pan: [0, 0, 0] });
    expect(turned.position[0]).toBeCloseTo(1);
    expect(turned.position[1]).toBeCloseTo(1);
    expect(turned.position[2]).toBeCloseTo(-1);
    expect(turned.up).toEqual([0, 1, 0]);
    expect(turned.target).toEqual(HOME_OFFSET.target);
  });

  it("raises the camera when the pointer moves up and stays inside the pitch clamp", () => {
    const base = homePose([]);
    const raised = applyNudge(base, orbitByPixels(emptyNudge(), base, 0, -40));
    expect(raised.position[1]).toBeGreaterThan(base.position[1]);
    expect(raised.up).toEqual([0, 1, 0]);

    const high = applyNudge(base, orbitByPixels(emptyNudge(), base, 0, -1e6));
    const low = applyNudge(base, orbitByPixels(emptyNudge(), base, 0, 1e6));
    expect(elevation(subtract(high.position, high.target))).toBeCloseTo(MAX_CAMERA_ELEVATION);
    expect(elevation(subtract(low.position, low.target))).toBeCloseTo(MIN_CAMERA_ELEVATION);
  });

  it("follows the pointer on a camera that has already yawed", () => {
    const yawedNudge = { yaw: Math.PI / 2, pitch: 0, pan: [0, 0, 0] as [number, number, number] };
    const yawed = applyNudge(HOME_OFFSET, yawedNudge);
    const axes = screenAxes(subtract(yawed.position, yawed.target));
    const across = applyNudge(HOME_OFFSET, panByPixels(yawedNudge, yawed, 10, 0, 100, 100));
    const acrossShift = screenShift(subtract(across.target, yawed.target), axes);
    expect(acrossShift.right).toBeCloseTo(10);
    expect(acrossShift.up).toBeCloseTo(0);
    const down = applyNudge(HOME_OFFSET, panByPixels(yawedNudge, yawed, 0, 10, 100, 100));
    const downShift = screenShift(subtract(down.target, yawed.target), axes);
    expect(downShift.up).toBeCloseTo(-10);
    expect(downShift.right).toBeCloseTo(0);
  });
});

describe("yawed screen axes", () => {
  it("matches the basis lookAt builds", () => {
    const pose = applyNudge(HOME_OFFSET, { yaw: Math.PI / 2, pitch: 0, pan: [0, 0, 0] });
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    camera.up.set(0, 1, 0);
    camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const axes = screenAxes(subtract(pose.position, pose.target));
    expect(axes.right[0]).toBeCloseTo(right.x);
    expect(axes.right[1]).toBeCloseTo(right.y);
    expect(axes.right[2]).toBeCloseTo(right.z);
    expect(axes.up[0]).toBeCloseTo(up.x);
    expect(axes.up[1]).toBeCloseTo(up.y);
    expect(axes.up[2]).toBeCloseTo(up.z);
  });
});

describe("framedBlock", () => {
  it("keeps the camera on the overview while a page is zoomed out", () => {
    expect(framedBlock("tank-1", true)).toBe("tank-1");
    expect(framedBlock("tank-1", false)).toBeNull();
    expect(framedBlock(null, false)).toBeNull();
    expect(navigationAllowed(false, framedBlock("tank-1", false))).toBe(true);
    expect(navigationAllowed(false, framedBlock("tank-1", true))).toBe(false);
  });
});

describe("navigationAllowed", () => {
  it("is on for the overview and while editing, and off on a framed block", () => {
    expect(navigationAllowed(false, null)).toBe(true);
    expect(navigationAllowed(true, null)).toBe(true);
    expect(navigationAllowed(true, "tank-1")).toBe(true);
    expect(navigationAllowed(false, "tank-1")).toBe(false);
  });
});

describe("edit navigation", () => {
  const home = homePose([]);
  const yawed = { yaw: Math.PI / 2, pitch: 0, pan: [0, 0, 0] as [number, number, number] };

  it("starts an edit on the current overview pose", () => {
    const overview = { ...emptyNavigation(), overview: yawed };
    const entered = settleNavigation(overview, true, home, null);
    const expected = applyNudge(home, yawed);
    expect(entered.navigation.edit).toEqual(emptyNudge());
    expect(entered.navigation.locked).not.toBeNull();
    expect(entered.pose.position[0]).toBeCloseTo(expected.position[0]);
    expect(entered.pose.position[1]).toBeCloseTo(expected.position[1]);
    expect(entered.pose.position[2]).toBeCloseTo(expected.position[2]);

    const again = settleNavigation(entered.navigation, true, home, null);
    expect(again.navigation.locked).toBe(entered.navigation.locked);
    expect(again.pose.position[2]).toBeCloseTo(entered.pose.position[2]);
  });

  it("pans and orbits during edit without changing the overview nudge", () => {
    const entered = settleNavigation(
      { ...emptyNavigation(), overview: yawed },
      true,
      home,
      null,
    );
    const panned = panNavigation(entered.navigation, true, entered.pose, 10, 0, 100, 100);
    expect(panned.overview).toEqual(yawed);
    expect(panned.edit.pan).not.toEqual([0, 0, 0]);
    const shifted = settleNavigation(panned, true, home, null);
    expect(shifted.pose.target[0]).not.toBeCloseTo(entered.pose.target[0]);

    const orbited = orbitNavigation(entered.navigation, true, home, 30, -40);
    expect(orbited.overview).toEqual(yawed);
    expect(orbited.edit.yaw).not.toBe(0);
    expect(orbited.edit.pitch).not.toBe(0);
    const raised = settleNavigation(orbited, true, home, null);
    expect(raised.pose.position[1]).toBeGreaterThan(entered.pose.position[1]);

    const high = settleNavigation(orbitNavigation(entered.navigation, true, home, 0, -1e6), true, home, null);
    const low = settleNavigation(orbitNavigation(entered.navigation, true, home, 0, 1e6), true, home, null);
    expect(elevation(subtract(high.pose.position, high.pose.target))).toBeCloseTo(MAX_CAMERA_ELEVATION);
    expect(elevation(subtract(low.pose.position, low.pose.target))).toBeCloseTo(MIN_CAMERA_ELEVATION);
  });

  it("returns to the default home pose and then pans from there", () => {
    const entered = settleNavigation(
      { ...emptyNavigation(), overview: yawed },
      true,
      home,
      null,
    );
    const moved = settleNavigation(
      orbitNavigation(panNavigation(entered.navigation, true, entered.pose, 20, 0, 100, 100), true, home, 40, 0),
      true,
      home,
      null,
    );
    const wider = { ...home, zoom: home.zoom / 2, frame: [home.frame[0] * 2, home.frame[1] * 2] as [number, number] };
    const held = settleNavigation(moved.navigation, true, wider, null);
    expect(held.navigation.locked).toBe(moved.navigation.locked);
    expect(held.pose.zoom).toBeCloseTo(moved.pose.zoom);

    const left = settleNavigation(moved.navigation, false, wider, null);
    expect(left.navigation.locked).toBeNull();
    expect(left.navigation.overview).toEqual(emptyNudge());
    expect(left.navigation.edit).toEqual(emptyNudge());
    expect(left.pose).toBe(wider);

    const panned = panNavigation(left.navigation, false, left.pose, 10, 0, 100, 100);
    expect(panned.edit).toEqual(emptyNudge());
    const shown = settleNavigation(panned, false, wider, null);
    expect(shown.pose.target[0]).not.toBeCloseTo(wider.target[0]);
    expect(shown.pose.zoom).toBeCloseTo(wider.zoom);
  });

  it("clears the overview nudge when a block is framed", () => {
    const panned = panNavigation(emptyNavigation(), false, home, 10, 0, 100, 100);
    const framed = { ...home, position: [4, 2, 0] as [number, number, number] };
    const closed = settleNavigation(panned, false, home, framed);
    expect(closed.pose).toBe(framed);
    expect(closed.navigation.overview).toEqual(emptyNudge());
    expect(closed.navigation.locked).toBeNull();
  });
});

function subtract(a: readonly number[], b: readonly number[]): [number, number, number] {
  return [(a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0)];
}

function dot(a: readonly number[], b: readonly number[]): number {
  return (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
}

/** Where a fixed yard point moves on screen when the look-at point shifts. */
function screenShift(
  targetDelta: readonly number[],
  axes: { right: readonly number[]; up: readonly number[] },
): { right: number; up: number } {
  return { right: -dot(targetDelta, axes.right), up: -dot(targetDelta, axes.up) };
}

function elevation(offset: readonly number[]): number {
  const length = Math.hypot(offset[0] ?? 0, offset[1] ?? 0, offset[2] ?? 0);
  return Math.asin((offset[1] ?? 0) / length);
}
