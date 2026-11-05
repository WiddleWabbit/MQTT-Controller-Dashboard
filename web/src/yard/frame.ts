/** One vector in the yard frame. Y is up. */
type Vec3 = readonly [number, number, number];

/** How far the directional light sits from the yard centre. */
export const SUN_DISTANCE = 40;

/** Default scene north. Facing 0 looks this way. */
const DEFAULT_NORTH: Vec3 = [0, 0, -1];

/**
 * Rotate a ground vector clockwise about +Y.
 *
 * Clockwise seen from above is a right-handed turn by the negative angle.
 * North `(0, 0, -1)` turned 90 degrees is east `(1, 0, 0)`.
 *
 * @param vector - World vector.
 * @param degrees - Clockwise degrees.
 * @returns The rotated vector. Length is unchanged.
 */
function yawClockwise(vector: Vec3, degrees: number): Vec3 {
  const turn = (degrees * Math.PI) / 180;
  const sin = Math.sin(turn);
  const cos = Math.cos(turn);
  return [vector[0] * cos - vector[2] * sin, vector[1], vector[0] * sin + vector[2] * cos];
}

/**
 * World north for a stored yard heading.
 *
 * @param north - Degrees clockwise from -Z.
 * @returns A unit vector on the ground.
 */
export function northVector(north: number): Vec3 {
  return yawClockwise(DEFAULT_NORTH, north);
}

/**
 * World east, one clockwise quarter turn from `northVector`.
 *
 * @param north - Degrees clockwise from -Z.
 * @returns A unit vector on the ground.
 */
export function eastVector(north: number): Vec3 {
  return yawClockwise(northVector(north), 90);
}

/**
 * Direction from the yard centre toward the sun.
 *
 * Azimuth is degrees clockwise from the stored north. Elevation is
 * degrees above the horizon. The same north vector drives the compass.
 *
 * @param north - Stored heading, degrees clockwise from -Z.
 * @param azimuth - Degrees clockwise from that north.
 * @param elevation - Degrees above the horizon. Negative is below it.
 * @returns A unit vector. Y is up.
 */
export function sunDirection(north: number, azimuth: number, elevation: number): Vec3 {
  const towardNorth = northVector(north);
  const towardEast = eastVector(north);
  const bearing = (azimuth * Math.PI) / 180;
  const northScale = Math.cos(bearing);
  const eastScale = Math.sin(bearing);
  const horizontal: Vec3 = [
    towardNorth[0] * northScale + towardEast[0] * eastScale,
    0,
    towardNorth[2] * northScale + towardEast[2] * eastScale,
  ];
  const lift = (elevation * Math.PI) / 180;
  const along = Math.cos(lift);
  return [horizontal[0] * along, Math.sin(lift), horizontal[2] * along];
}

/**
 * Turn the stored heading one step clockwise.
 *
 * @param north - Current heading. 315 becomes 0.
 * @returns The next eighth turn, in 0..315.
 */
export function rotateNorth(north: number): number {
  return (north + 45) % 360;
}

/**
 * Screen axes for a camera looking back along `back`.
 *
 * `back` points from the look-at point to the camera. Right is `up × back`.
 * Screen up is `back × right`. This is the basis `lookAt` builds when the
 * camera's up is world +Y.
 *
 * @param back - Direction from the target to the camera. Length is ignored.
 * @returns Unit screen-right and screen-up.
 */
export function screenAxes(back: Vec3): { right: Vec3; up: Vec3 } {
  const unit = normalize(back);
  const worldUp: Vec3 = [0, 1, 0];
  const right = normalize(cross(worldUp, unit));
  return { right, up: cross(unit, right) };
}

/** Direction from the yard to the home camera. Length is ignored. */
export const HOME_VIEW_BACK: Vec3 = [1, 1, 1];

/**
 * Unit offset from the look-at point toward the camera.
 *
 * Length is dropped. A zero offset is the home diagonal, which is the
 * direction the yard uses before the view has been moved.
 *
 * @param toward - Offset from the look-at point to the camera.
 * @returns A unit direction.
 */
export function cameraBack(toward: Vec3): Vec3 {
  if (Math.hypot(toward[0], toward[1], toward[2]) < 1e-9) {
    return normalize(HOME_VIEW_BACK);
  }
  return normalize(toward);
}

/**
 * Identity of {@link cameraBack} for the compass and the sky.
 *
 * A zoom along one diagonal keeps this key. An orbit changes it.
 *
 * @param toward - Offset from the look-at point to the camera.
 * @returns Three decimals of the unit direction.
 */
export function cameraBackKey(toward: Vec3): string {
  const unit = cameraBack(toward);
  return `${unit[0].toFixed(3)},${unit[1].toFixed(3)},${unit[2].toFixed(3)}`;
}

/**
 * Screen axes of the home camera.
 *
 * The camera sits along +X +Y +Z and looks back at the yard, with up +Y.
 *
 * @returns Unit screen-right and screen-up in world coordinates.
 */
export function homeScreenAxes(): { right: Vec3; up: Vec3 } {
  return screenAxes(HOME_VIEW_BACK);
}

/**
 * Clockwise degrees to rotate an up-pointing needle so it matches world north.
 *
 * `back` points from the look-at point to the camera. Omitted, it is the
 * home diagonal, which is where the needle sits before the view is moved.
 *
 * @param north - Degrees clockwise from -Z.
 * @param back - Direction from the target to the camera.
 * @returns Degrees clockwise from screen up. 0 is up the screen.
 */
export function compassNeedleDegrees(
  north: number,
  back: readonly [number, number, number] = HOME_VIEW_BACK,
): number {
  const axes = screenAxes(back);
  const heading = northVector(north);
  const right = dot(heading, axes.right);
  const up = dot(heading, axes.up);
  const degrees = (Math.atan2(right, up) * 180) / Math.PI;
  return degrees < 0 ? degrees + 360 : degrees;
}

/**
 * Clockwise degrees from screen up to the sun's place on the ground.
 *
 * Elevation is ignored, so the result is where the warm sky should sit.
 * `back` points from the look-at point to the camera, as `screenAxes` expects.
 *
 * @param north - Stored heading, degrees clockwise from -Z.
 * @param azimuth - Degrees clockwise from that north.
 * @param back - Direction from the target to the camera.
 * @returns Degrees clockwise from screen up, in 0 up to 360.
 */
export function sunScreenDegrees(
  north: number,
  azimuth: number,
  back: readonly [number, number, number],
): number {
  const horizontal = sunDirection(north, azimuth, 0);
  const axes = screenAxes(back);
  const right = dot(horizontal, axes.right);
  const up = dot(horizontal, axes.up);
  const degrees = (Math.atan2(right, up) * 180) / Math.PI;
  return degrees < 0 ? degrees + 360 : degrees;
}

/**
 * Cross product.
 *
 * @param a - Left vector.
 * @param b - Right vector.
 * @returns `a × b`.
 */
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * Divide by the vector's length.
 *
 * @param vector - Non-zero vector.
 * @returns A unit vector.
 */
function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

/**
 * Dot product.
 *
 * @param a - First vector.
 * @param b - Second vector.
 * @returns The scalar product.
 */
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
