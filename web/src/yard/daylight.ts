/** Colours and intensities for the yard's two lights. */
export interface Daylight {
  ambientColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
  /** False once the sun is too low for a useful contact shadow. */
  castShadow: boolean;
}

const DAY_AMBIENT = "#f3f6fa";
const NIGHT_AMBIENT = "#c5ceda";
const DAY_AMBIENT_INTENSITY = Math.PI * 0.62;
const NIGHT_AMBIENT_INTENSITY = Math.PI * 0.45;
const SUN_COLOR = "#ffffff";
const DAY_SUN_INTENSITY = Math.PI * 0.85;
const SHADOW_ELEVATION = 8;
const TWILIGHT = -6;

const DAY: Daylight = {
  ambientColor: DAY_AMBIENT,
  ambientIntensity: DAY_AMBIENT_INTENSITY,
  sunColor: SUN_COLOR,
  sunIntensity: DAY_SUN_INTENSITY,
  castShadow: true,
};

const NIGHT: Daylight = {
  ambientColor: NIGHT_AMBIENT,
  ambientIntensity: NIGHT_AMBIENT_INTENSITY,
  sunColor: SUN_COLOR,
  sunIntensity: 0,
  castShadow: false,
};

/**
 * Describe the yard lights for a solar elevation.
 *
 * At and above the horizon the colours stay the daytime pair. The shadow
 * stays on at 8 degrees and above, and when the elevation is unknown.
 * From the horizon down to -6 degrees the sun fades out and the ambient
 * light cools. Below that the directional light is off and the ambient
 * light stays a dim cool gray.
 *
 * @param elevation - Degrees above the horizon, or null when unknown.
 * @returns The ambient and directional colours, intensities, and whether the sun casts a shadow.
 */
export function daylight(elevation: number | null): Daylight {
  if (elevation === null) {
    return DAY;
  }
  if (elevation >= 0) {
    return elevation >= SHADOW_ELEVATION ? DAY : { ...DAY, castShadow: false };
  }
  if (elevation <= TWILIGHT) {
    return NIGHT;
  }
  const t = (elevation - TWILIGHT) / (0 - TWILIGHT);
  return {
    ambientColor: mixColor(NIGHT_AMBIENT, DAY_AMBIENT, t),
    ambientIntensity: NIGHT_AMBIENT_INTENSITY + (DAY_AMBIENT_INTENSITY - NIGHT_AMBIENT_INTENSITY) * t,
    sunColor: SUN_COLOR,
    sunIntensity: DAY_SUN_INTENSITY * t,
    castShadow: false,
  };
}

/**
 * Blend two hex colours.
 *
 * @param from - Start colour, `#rrggbb`.
 * @param to - End colour, `#rrggbb`.
 * @param t - Blend, 0 at `from` and 1 at `to`.
 * @returns The blended `#rrggbb` colour.
 */
function mixColor(from: string, to: string, t: number): string {
  const channels = [0, 1, 2].map((index) => {
    const start = Number.parseInt(from.slice(1 + index * 2, 3 + index * 2), 16);
    const end = Number.parseInt(to.slice(1 + index * 2, 3 + index * 2), 16);
    return Math.round(start + (end - start) * t)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}
