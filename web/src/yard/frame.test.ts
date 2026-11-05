import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  cameraBack,
  cameraBackKey,
  compassNeedleDegrees,
  homeScreenAxes,
  northVector,
  rotateNorth,
  sunDirection,
  sunScreenDegrees,
} from "./frame";

describe("yard north", () => {
  it("treats 0 as -Z and a clockwise quarter turn as +X", () => {
    expectVec(northVector(0), [0, 0, -1]);
    expectVec(northVector(90), [1, 0, 0]);
    expectVec(northVector(180), [0, 0, 1]);
    expectVec(northVector(270), [-1, 0, 0]);
  });

  it("steps the stored heading 45 degrees clockwise", () => {
    expect(rotateNorth(0)).toBe(45);
    expect(rotateNorth(315)).toBe(0);
  });

  it("puts the sun on that north, then east, then straight up", () => {
    expectVec(sunDirection(0, 0, 0), [0, 0, -1]);
    expectVec(sunDirection(0, 90, 0), [1, 0, 0]);
    expectVec(sunDirection(0, 0, 90), [0, 1, 0]);
    const raised = sunDirection(0, 0, 45);
    expect(raised[0]).toBeCloseTo(0);
    expect(raised[1]).toBeCloseTo(Math.sin(Math.PI / 4));
    expect(raised[2]).toBeCloseTo(-Math.cos(Math.PI / 4));
  });
});

describe("cameraBack", () => {
  it("drops the length, and a zero offset is the home diagonal", () => {
    const home = cameraBack([1, 1, 1]);
    const zoomed = cameraBack([6, 6, 6]);
    expect(zoomed[0]).toBeCloseTo(home[0]);
    expect(zoomed[1]).toBeCloseTo(home[1]);
    expect(zoomed[2]).toBeCloseTo(home[2]);
    const missing = cameraBack([0, 0, 0]);
    expect(missing[0]).toBeCloseTo(home[0]);
    expect(missing[1]).toBeCloseTo(home[1]);
    expect(missing[2]).toBeCloseTo(home[2]);
    expect(cameraBackKey([1, 1, 1])).toBe(cameraBackKey([9, 9, 9]));
    expect(cameraBackKey([1, 1, 1])).not.toBe(cameraBackKey([1, 1, -1]));
  });
});

describe("home camera compass", () => {
  it("uses the screen axes Three.js builds for the home camera", () => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    camera.position.set(10, 10, 10);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const axes = homeScreenAxes();
    expect(axes.right[0]).toBeCloseTo(right.x);
    expect(axes.right[1]).toBeCloseTo(right.y);
    expect(axes.right[2]).toBeCloseTo(right.z);
    expect(axes.up[0]).toBeCloseTo(up.x);
    expect(axes.up[1]).toBeCloseTo(up.y);
    expect(axes.up[2]).toBeCloseTo(up.z);
  });

  it("leans the default north 60 degrees clockwise of screen up", () => {
    expect(compassNeedleDegrees(0)).toBeCloseTo(60);
  });

  it("follows a camera that has yawed a quarter turn", () => {
    expect(compassNeedleDegrees(0, [1, 1, -1])).toBeCloseTo(120);
  });
});

describe("sun on the home view", () => {
  const home = [1, 1, 1] as const;

  it("puts a due-north sun on the same screen direction as the compass", () => {
    expect(sunScreenDegrees(0, 0, home)).toBeCloseTo(60);
    expect(sunScreenDegrees(90, 0, home)).toBeCloseTo(120);
  });

  it("turns the opposite azimuth half a turn on the screen", () => {
    const toward = sunScreenDegrees(0, 90, home);
    const away = sunScreenDegrees(0, 270, home);
    expect((away - toward + 360) % 360).toBeCloseTo(180);
  });
});

/**
 * Compare a vector without treating a tiny negative zero as a different sign.
 *
 * @param actual - Vector from the frame helper.
 * @param expected - The basis the helper must match.
 */
function expectVec(actual: readonly number[], expected: readonly number[]): void {
  expect(actual[0]).toBeCloseTo(expected[0]);
  expect(actual[1]).toBeCloseTo(expected[1]);
  expect(actual[2]).toBeCloseTo(expected[2]);
}
