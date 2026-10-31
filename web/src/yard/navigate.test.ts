import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { screenAxes } from "./frame";
import {
  MAX_CAMERA_ELEVATION,
  MIN_CAMERA_ELEVATION,
  applyNudge,
  emptyNudge,
  framedBlock,
  navigationAllowed,
  orbitByPixels,
  panByPixels,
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
  it("is on for the overview and off while editing or visiting a block", () => {
    expect(navigationAllowed(false, null)).toBe(true);
    expect(navigationAllowed(true, null)).toBe(false);
    expect(navigationAllowed(false, "tank-1")).toBe(false);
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
