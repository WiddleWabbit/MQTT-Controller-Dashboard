import type { FenceFlute, GrooveForm, SurfaceProfile } from "./types";

/** Wall of a fence sheet, in yard units. Thin on purpose. */
export const SHEET_THICKNESS = 0.02;

/** Crest-to-valley height of a fence flute. Deep enough to read as a rib. */
export const FENCE_RIB = 0.22;

/** Centre-to-centre distance of one fence flute. */
export const FENCE_PITCH = 0.5;

/** One point on a cross-section, measured across the block width. */
export interface SectionSample {
  x: number;
  /** Outward or inward offset. A fence crest is positive. A groove cut is positive and inward. */
  offset: number;
}

/**
 * Offset of a profile at one position across the width.
 *
 * A fence returns 0 in a valley and the rib height on a crest.
 * Grooves and cross return 0 on the flat land and the cut depth inside a cut.
 * A flat profile returns 0.
 *
 * @param profile - Surface treatment.
 * @param x - Distance across the width, in yard units.
 * @returns The offset at that position.
 */
export function profileOffset(profile: SurfaceProfile, x: number): number {
  if (profile.kind === "flat") {
    return 0;
  }
  if (profile.kind === "fence") {
    return fenceOffset(profile.flute, wrap(x, FENCE_PITCH));
  }
  return grooveOffset(profile, wrap(x, profile.spacing));
}

/**
 * Inward cut where a cross pattern meets.
 *
 * A channel on either axis cuts. The deeper of the two wins, so a
 * crossing is the same depth as one channel.
 *
 * @param profile - Cross treatment.
 * @param u - Distance along the first axis, in yard units.
 * @param v - Distance along the second axis, in yard units.
 * @returns The inward offset.
 */
export function gridOffset(
  profile: Extract<SurfaceProfile, { kind: "cross" }>,
  u: number,
  v: number,
): number {
  return Math.max(profileOffset(profile, u), profileOffset(profile, v));
}

/**
 * Sample a profile across a width.
 *
 * @param profile - Surface treatment.
 * @param width - Distance to sample, in yard units.
 * @returns Points from 0 to `width`, including both ends.
 */
export function sectionSamples(profile: SurfaceProfile, width: number): SectionSample[] {
  const pitch =
    profile.kind === "grooves" || profile.kind === "cross"
      ? profile.spacing
      : profile.kind === "fence"
        ? FENCE_PITCH
        : Math.max(width, 0.01);
  const count = Math.max(2, Math.ceil(width / (pitch / 16)));
  const samples: SectionSample[] = [];
  for (let index = 0; index <= count; index += 1) {
    const x = (width * index) / count;
    samples.push({ x, offset: profileOffset(profile, x) });
  }
  return samples;
}

/**
 * Clamp a groove or a cross so the cut stays on the face.
 *
 * @param kind - Grooves run one way. Cross cuts both axes.
 * @param form - Rectangle or trapezoid cut.
 * @param depth - Requested depth.
 * @param width - Requested cut width.
 * @param spacing - Requested centre-to-centre spacing.
 * @returns A profile whose spacing is wider than its cut.
 */
export function grooveProfile(
  kind: "grooves" | "cross",
  form: GrooveForm,
  depth: number,
  width: number,
  spacing: number,
): SurfaceProfile {
  const clampedDepth = clamp(depth, 0.01, 0.5);
  const clampedWidth = clamp(width, 0.02, 2);
  const clampedSpacing = clamp(Math.max(spacing, clampedWidth + 0.02), 0.04, 4);
  return {
    kind,
    form,
    depth: clampedDepth,
    width: clampedWidth,
    spacing: clampedSpacing,
  };
}

/**
 * Whether the profile replaces the solid with a thin sheet.
 *
 * @param profile - Surface treatment.
 * @returns True for a fence.
 */
export function isSheet(profile: SurfaceProfile): boolean {
  return profile.kind === "fence";
}

function fenceOffset(flute: FenceFlute, u: number): number {
  const pitch = FENCE_PITCH;
  if (flute === "sawtooth") {
    const half = pitch / 2;
    return u <= half ? (u / half) * FENCE_RIB : ((pitch - u) / half) * FENCE_RIB;
  }
  if (flute === "square") {
    const valley = 0.4 * pitch;
    const flank = 0.1 * pitch;
    const crest = 0.4 * pitch;
    if (u < valley) {
      return 0;
    }
    if (u < valley + flank) {
      return ((u - valley) / flank) * FENCE_RIB;
    }
    if (u < valley + flank + crest) {
      return FENCE_RIB;
    }
    return ((pitch - u) / flank) * FENCE_RIB;
  }
  const valley = 0.4 * pitch;
  const flank = 0.12 * pitch;
  const crest = 0.36 * pitch;
  if (u < valley) {
    return 0;
  }
  if (u < valley + flank) {
    return ((u - valley) / flank) * FENCE_RIB;
  }
  if (u < valley + flank + crest) {
    return FENCE_RIB;
  }
  return ((pitch - u) / flank) * FENCE_RIB;
}

function grooveOffset(
  profile: { form: GrooveForm; depth: number; width: number; spacing: number },
  u: number,
): number {
  const start = (profile.spacing - profile.width) / 2;
  const end = start + profile.width;
  if (u <= start || u >= end) {
    return 0;
  }
  if (profile.form === "rectangle") {
    return profile.depth;
  }
  const flank = profile.width * 0.25;
  const into = u - start;
  if (into < flank) {
    return (into / flank) * profile.depth;
  }
  if (into > profile.width - flank) {
    return ((end - u) / flank) * profile.depth;
  }
  return profile.depth;
}

function wrap(value: number, period: number): number {
  if (period <= 0) {
    return 0;
  }
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

function clamp(value: number, low: number, high: number): number {
  if (!Number.isFinite(value)) {
    return low;
  }
  return Math.min(high, Math.max(low, value));
}
