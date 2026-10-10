import { describe, expect, it } from "vitest";
import { FENCE_PITCH, FENCE_RIB, SHEET_THICKNESS, gridOffset, sectionSamples } from "./profile";

function peakGap(offsets: { x: number; offset: number }[], height: number, period: number): number {
  const peaks: number[] = [];
  for (let index = 1; index < offsets.length - 1; index += 1) {
    const point = offsets[index];
    if (point === undefined) {
      continue;
    }
    const before = offsets[index - 1]?.offset ?? 0;
    const after = offsets[index + 1]?.offset ?? 0;
    const previous = peaks[peaks.length - 1];
    if (
      point.offset >= height * 0.95 &&
      point.offset >= before &&
      point.offset >= after &&
      (previous === undefined || point.x - previous > period * 0.5)
    ) {
      peaks.push(point.x);
    }
  }
  const first = peaks[0];
  const second = peaks[1];
  if (first === undefined || second === undefined) {
    return 0;
  }
  return second - first;
}

function maxStep(offsets: { offset: number }[]): number {
  let step = 0;
  for (let index = 1; index < offsets.length; index += 1) {
    step = Math.max(step, Math.abs((offsets[index]?.offset ?? 0) - (offsets[index - 1]?.offset ?? 0)));
  }
  return step;
}

function maxBend(offsets: { offset: number }[]): number {
  let bend = 0;
  for (let index = 1; index < offsets.length - 1; index += 1) {
    const here = offsets[index]?.offset ?? 0;
    const bendHere = Math.abs((offsets[index + 1]?.offset ?? 0) - 2 * here + (offsets[index - 1]?.offset ?? 0));
    bend = Math.max(bend, bendHere);
  }
  return bend;
}

describe("sectionSamples", () => {
  it("repeats a trapezoid fence rib and keeps a square flank steep", () => {
    const trapezoid = sectionSamples({ kind: "fence", flute: "trapezoid" }, FENCE_PITCH * 2);
    const height = Math.max(...trapezoid.map((point) => point.offset));
    expect(height).toBeCloseTo(FENCE_RIB, 5);
    expect(peakGap(trapezoid, FENCE_RIB, FENCE_PITCH)).toBeCloseTo(FENCE_PITCH, 1);
    const crest = trapezoid.filter((point) => point.x < FENCE_PITCH && point.offset > FENCE_RIB * 0.99);
    expect(crest.length).toBeGreaterThan(2);

    const square = sectionSamples({ kind: "fence", flute: "square" }, FENCE_PITCH);
    const saw = sectionSamples({ kind: "fence", flute: "sawtooth" }, FENCE_PITCH);
    expect(maxStep(square)).toBeGreaterThan(maxStep(trapezoid.filter((point) => point.x <= FENCE_PITCH)));
    const sawCrest = saw.filter((point) => point.offset > FENCE_RIB * 0.99);
    expect(sawCrest.length).toBe(1);
    expect(maxBend(saw)).toBeGreaterThan(FENCE_RIB * 0.2);
    expect(SHEET_THICKNESS).toBeLessThan(FENCE_RIB / 4);
  });

  it("cuts a flat face and leaves land between the grooves", () => {
    const grooves = sectionSamples(
      { kind: "grooves", form: "rectangle", depth: 0.08, width: 0.1, spacing: 0.4 },
      0.8,
    );
    expect(grooves.some((point) => point.offset === 0)).toBe(true);
    expect(grooves.some((point) => Math.abs(point.offset - 0.08) < 1e-6)).toBe(true);
    const trapezoid = sectionSamples(
      { kind: "grooves", form: "trapezoid", depth: 0.08, width: 0.16, spacing: 0.4 },
      0.4,
    );
    expect(trapezoid.some((point) => point.offset > 0.01 && point.offset < 0.07)).toBe(true);
  });

  it("indents a cross where either axis is in a cut", () => {
    const profile = {
      kind: "cross" as const,
      form: "rectangle" as const,
      depth: 0.08,
      width: 0.1,
      spacing: 0.4,
    };
    expect(gridOffset(profile, 0, 0)).toBe(0);
    expect(gridOffset(profile, 0.2, 0)).toBeCloseTo(0.08);
    expect(gridOffset(profile, 0, 0.2)).toBeCloseTo(0.08);
    expect(gridOffset(profile, 0.2, 0.2)).toBeCloseTo(0.08);
  });
});
