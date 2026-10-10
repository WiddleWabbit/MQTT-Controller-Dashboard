/** One fixed description of the yard's two lights. */
export interface Daylight {
  ambientColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
}

const DAYLIGHT: Daylight = {
  ambientColor: "#f3f6fa",
  ambientIntensity: Math.PI * 0.62,
  sunColor: "#ffffff",
  sunIntensity: Math.PI * 0.85,
};

/**
 * Describe the yard lights for a solar elevation.
 *
 * Null is the v1 sun stub. A number is ignored, so the yard stays in
 * daylight and this function does not evaluate a sun equation.
 *
 * @param elevation - Degrees above the horizon, or null when unknown.
 * @returns The ambient and directional colours and intensities.
 */
export function daylight(elevation: number | null): Daylight {
  void elevation;
  return DAYLIGHT;
}
