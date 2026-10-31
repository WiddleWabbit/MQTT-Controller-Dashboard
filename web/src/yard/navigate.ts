import { screenAxes } from "./frame";
import type { CameraPose } from "./types";

/** Lowest camera elevation, in radians. About 8 degrees above the ground. */
export const MIN_CAMERA_ELEVATION = (8 * Math.PI) / 180;

/** Highest camera elevation, in radians. About 80 degrees. */
export const MAX_CAMERA_ELEVATION = (80 * Math.PI) / 180;

/** Orbit speed. A 200 pixel drag is about one radian. */
const ORBIT_RADIANS_PER_PIXEL = 0.005;

type Vec3 = [number, number, number];

/** Pan and orbit held on top of the framed home pose. */
export interface ViewNudge {
  /** Radians clockwise from above, around world up. */
  yaw: number;
  /** Radians added to the home elevation. Positive raises the camera. */
  pitch: number;
  /** World shift of the look-at point. */
  pan: Vec3;
}

/**
 * A nudge that leaves the home pose where it is.
 *
 * @returns Zero yaw, zero pitch, and no pan.
 */
export function emptyNudge(): ViewNudge {
  return { yaw: 0, pitch: 0, pan: [0, 0, 0] };
}

/**
 * Block the camera flies to.
 *
 * A zoomed-out object page still draws that block. This only decides the
 * pose. Null is the home overview, so pan and orbit stay available.
 *
 * @param focusId - Block the page is showing. Null is the yard.
 * @param closeUp - False keeps the camera on the overview.
 * @returns The block to frame, or null for the home pose.
 */
export function framedBlock(focusId: string | null, closeUp: boolean): string | null {
  if (!closeUp) {
    return null;
  }
  return focusId;
}

/**
 * Whether the camera can be panned and orbited.
 *
 * Edit yard uses the same gestures as the overview. A close-up keeps the
 * camera it already has. A zoomed-out object page passes a null framed
 * block, so the overview controls stay on.
 *
 * @param editing - True while Edit yard is open.
 * @param focusId - Block the camera is flying to. Null is the overview.
 * @returns True on the overview and while editing.
 */
export function navigationAllowed(editing: boolean, focusId: string | null): boolean {
  return editing || focusId === null;
}

/** Overview nudge, plus a separate nudge used only while editing. */
export interface CameraNavigation {
  /** Pan, yaw, and pitch on the live home pose. */
  overview: ViewNudge;
  /** Pan, yaw, and pitch on the pose frozen when editing started. */
  edit: ViewNudge;
  /** Pose frozen when editing started. Null while the overview is showing. */
  locked: CameraPose | null;
}

/**
 * Navigation that has not been dragged.
 *
 * @returns An empty overview nudge, an empty edit nudge, and no frozen pose.
 */
export function emptyNavigation(): CameraNavigation {
  return { overview: emptyNudge(), edit: emptyNudge(), locked: null };
}

/**
 * Choose the pose for this frame.
 *
 * The first edit frame freezes the current overview pose and starts a new
 * edit nudge. Later edit frames apply that nudge and ignore a changed home
 * pose, so moving a block does not reframe the camera. Leaving edit drops
 * both nudges and the frozen pose, and the yard overview is the framed home
 * pose again. A framed block clears the overview nudge.
 *
 * @param navigation - Nudges and the frozen edit pose.
 * @param editing - True while Edit yard is open.
 * @param home - Framed home pose for the current layout.
 * @param framed - Close-up pose, or null on the overview.
 * @returns The navigation to keep and the pose to show.
 */
export function settleNavigation(
  navigation: CameraNavigation,
  editing: boolean,
  home: CameraPose,
  framed: CameraPose | null,
): { navigation: CameraNavigation; pose: CameraPose } {
  if (editing) {
    if (navigation.locked === null) {
      const locked = applyNudge(home, navigation.overview);
      return {
        navigation: { overview: navigation.overview, edit: emptyNudge(), locked },
        pose: locked,
      };
    }
    return { navigation, pose: applyNudge(navigation.locked, navigation.edit) };
  }
  if (framed !== null) {
    return { navigation: emptyNavigation(), pose: framed };
  }
  if (navigation.locked !== null) {
    return { navigation: emptyNavigation(), pose: home };
  }
  return { navigation, pose: applyNudge(home, navigation.overview) };
}

/**
 * Pan the nudge that belongs to the mode now showing.
 *
 * Editing changes only the edit nudge. The overview changes only its own.
 *
 * @param navigation - Nudges so far.
 * @param editing - True while Edit yard is open.
 * @param pose - Pose whose screen axes the drag uses.
 * @param dxPx - Pointer movement right, in pixels.
 * @param dyPx - Pointer movement down, in pixels.
 * @param frustumHeight - World height of the orthographic view.
 * @param viewHeightPx - Canvas height in pixels.
 * @returns The navigation with that mode's pan added.
 */
export function panNavigation(
  navigation: CameraNavigation,
  editing: boolean,
  pose: CameraPose,
  dxPx: number,
  dyPx: number,
  frustumHeight: number,
  viewHeightPx: number,
): CameraNavigation {
  const pan = panByPixels(editing ? navigation.edit : navigation.overview, pose, dxPx, dyPx, frustumHeight, viewHeightPx);
  if (editing) {
    return { overview: navigation.overview, edit: pan, locked: navigation.locked };
  }
  return { overview: pan, edit: navigation.edit, locked: navigation.locked };
}

/**
 * Orbit the nudge that belongs to the mode now showing.
 *
 * Pitch while editing is measured from the frozen pose. On the overview it
 * is measured from the home pose.
 *
 * @param navigation - Nudges so far.
 * @param editing - True while Edit yard is open.
 * @param base - Home pose. Ignored while a frozen edit pose is held.
 * @param dxPx - Pointer movement right, in pixels.
 * @param dyPx - Pointer movement down, in pixels.
 * @returns The navigation with that mode's yaw and pitch added.
 */
export function orbitNavigation(
  navigation: CameraNavigation,
  editing: boolean,
  base: CameraPose,
  dxPx: number,
  dyPx: number,
): CameraNavigation {
  if (editing && navigation.locked !== null) {
    return {
      overview: navigation.overview,
      edit: orbitByPixels(navigation.edit, navigation.locked, dxPx, dyPx),
      locked: navigation.locked,
    };
  }
  return {
    overview: orbitByPixels(navigation.overview, base, dxPx, dyPx),
    edit: navigation.edit,
    locked: navigation.locked,
  };
}

/**
 * Shift the look-at point so the yard follows the pointer.
 *
 * Pixel X grows to the right, the same way as the camera. Pixel Y grows
 * downward, against the camera, so only the horizontal drag is negated.
 * That keeps an up-and-down drag, the receding ground axis, from running
 * backwards.
 *
 * @param nudge - Nudge so far.
 * @param pose - Pose whose screen axes the drag uses.
 * @param dxPx - Pointer movement right, in pixels.
 * @param dyPx - Pointer movement down, in pixels.
 * @param frustumHeight - World height of the orthographic view.
 * @param viewHeightPx - Canvas height in pixels.
 * @returns The nudge with the pan added.
 */
export function panByPixels(
  nudge: ViewNudge,
  pose: CameraPose,
  dxPx: number,
  dyPx: number,
  frustumHeight: number,
  viewHeightPx: number,
): ViewNudge {
  const scale = frustumHeight / Math.max(viewHeightPx, 1);
  const axes = screenAxes(subtract(pose.position, pose.target));
  const alongRight = -dxPx * scale;
  const alongUp = dyPx * scale;
  return {
    yaw: nudge.yaw,
    pitch: nudge.pitch,
    pan: [
      nudge.pan[0] + axes.right[0] * alongRight + axes.up[0] * alongUp,
      nudge.pan[1] + axes.right[1] * alongRight + axes.up[1] * alongUp,
      nudge.pan[2] + axes.right[2] * alongRight + axes.up[2] * alongUp,
    ],
  };
}

/**
 * Yaw and pitch from a right-button drag.
 *
 * Dragging right turns the camera clockwise seen from above. Dragging up
 * raises it. Pitch stays between the elevation limits.
 *
 * @param nudge - Nudge so far.
 * @param base - Home pose the angles are measured from.
 * @param dxPx - Pointer movement right, in pixels.
 * @param dyPx - Pointer movement down, in pixels.
 * @returns The nudge with yaw and pitch added.
 */
export function orbitByPixels(nudge: ViewNudge, base: CameraPose, dxPx: number, dyPx: number): ViewNudge {
  const yaw = nudge.yaw + dxPx * ORBIT_RADIANS_PER_PIXEL;
  const raw = nudge.pitch - dyPx * ORBIT_RADIANS_PER_PIXEL;
  const baseElevation = elevation(subtract(base.position, base.target));
  const limited = clamp(baseElevation + raw, MIN_CAMERA_ELEVATION, MAX_CAMERA_ELEVATION);
  return { yaw, pitch: limited - baseElevation, pan: nudge.pan };
}

/**
 * Place the home pose after a pan and an orbit.
 *
 * Distance, framing, and up stay with the home pose. An empty nudge
 * returns that pose unchanged.
 *
 * @param base - Framed home pose.
 * @param nudge - Pan, yaw, and pitch to apply.
 * @returns The nudged pose.
 */
export function applyNudge(base: CameraPose, nudge: ViewNudge): CameraPose {
  if (nudge.yaw === 0 && nudge.pitch === 0 && nudge.pan[0] === 0 && nudge.pan[1] === 0 && nudge.pan[2] === 0) {
    return base;
  }
  const turned = orbitOffset(subtract(base.position, base.target), nudge.yaw, nudge.pitch);
  const target: Vec3 = [
    base.target[0] + nudge.pan[0],
    base.target[1] + nudge.pan[1],
    base.target[2] + nudge.pan[2],
  ];
  return {
    position: [target[0] + turned[0], target[1] + turned[1], target[2] + turned[2]],
    target,
    up: [0, 1, 0],
    zoom: base.zoom,
    frame: base.frame,
  };
}

/**
 * Rotate the camera offset around up, then raise or lower it.
 *
 * @param offset - Vector from the target to the camera.
 * @param yaw - Radians clockwise from above.
 * @param pitch - Radians added to the elevation.
 * @returns The rotated offset, at the same length.
 */
function orbitOffset(offset: Vec3, yaw: number, pitch: number): Vec3 {
  const yawed = rotateY(offset, yaw);
  if (pitch === 0) {
    return yawed;
  }
  const baseElevation = elevation(yawed);
  const limited = clamp(baseElevation + pitch, MIN_CAMERA_ELEVATION, MAX_CAMERA_ELEVATION);
  const delta = limited - baseElevation;
  if (Math.abs(delta) < 1e-8) {
    return yawed;
  }
  return rotateAround(yawed, screenAxes(yawed).right, -delta);
}

/**
 * Turn a vector clockwise about +Y when seen from above.
 *
 * A positive quarter turn sends `(1, y, 1)` to `(1, y, -1)`.
 *
 * @param vector - World vector.
 * @param radians - Clockwise angle.
 * @returns The rotated vector. Length is unchanged.
 */
function rotateY(vector: Vec3, radians: number): Vec3 {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [vector[0] * cos + vector[2] * sin, vector[1], -vector[0] * sin + vector[2] * cos];
}

/**
 * Rotate a vector about a unit axis.
 *
 * A negative angle about screen-right raises the camera.
 *
 * @param vector - Vector to rotate.
 * @param axis - Unit axis.
 * @param radians - Right-handed angle.
 * @returns The rotated vector.
 */
function rotateAround(vector: Vec3, axis: readonly number[], radians: number): Vec3 {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const crossed: Vec3 = [
    axis[1] * vector[2] - axis[2] * vector[1],
    axis[2] * vector[0] - axis[0] * vector[2],
    axis[0] * vector[1] - axis[1] * vector[0],
  ];
  const along = axis[0] * vector[0] + axis[1] * vector[1] + axis[2] * vector[2];
  const scale = 1 - cos;
  return [
    vector[0] * cos + crossed[0] * sin + axis[0] * along * scale,
    vector[1] * cos + crossed[1] * sin + axis[1] * along * scale,
    vector[2] * cos + crossed[2] * sin + axis[2] * along * scale,
  ];
}

/**
 * Elevation of a camera offset above the ground plane.
 *
 * @param offset - Vector from the target to the camera.
 * @returns Radians in -π/2..π/2. A flat offset is 0.
 */
function elevation(offset: Vec3): number {
  const length = Math.hypot(offset[0], offset[1], offset[2]);
  if (length === 0) {
    return 0;
  }
  return Math.asin(clamp(offset[1] / length, -1, 1));
}

/**
 * Subtract two vectors.
 *
 * @param a - Minuend.
 * @param b - Subtrahend.
 * @returns `a - b`.
 */
function subtract(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/**
 * Keep a number inside a range.
 *
 * @param value - Candidate.
 * @param low - Smallest allowed value.
 * @param high - Largest allowed value.
 * @returns The clamped number.
 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}
