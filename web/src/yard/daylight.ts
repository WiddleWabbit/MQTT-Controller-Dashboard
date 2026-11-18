/** Where the directional light should point when it is not the sun itself. */
export interface LightAim {
  elevation: number;
  azimuth: number;
}

import { mixHex } from "./colours";

/** Colours and intensities for the yard's three lights. */
export interface Daylight {
  ambientColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
  /** Hemisphere sky. Warms through sunrise and sunset, and casts no shadow. */
  fillSky: string;
  /** Hemisphere bounce from the ground. */
  fillGround: string;
  /** Hemisphere strength, in the same π units as the other lights. */
  fillIntensity: number;
  /** False once the sun is too low for a useful contact shadow. */
  castShadow: boolean;
  /** Softness of the contact shadow. Larger is a softer edge. */
  shadowRadius: number;
  /**
   * Directional aim that replaces the sun. Null follows `sun`.
   * The moon uses this once the sun is fully down.
   */
  aim: LightAim | null;
}

/** Weather grades the yard knows. */
export type WeatherName = "clear" | "cloud" | "rain" | "storm" | "fog";

/** Fallback grade when the snapshot has no weather. */
export const LIVE_WEATHER: WeatherName = "clear";

/**
 * Use a snapshot grade, or clear when the snapshot has none.
 *
 * @param grade - Grade from the live snapshot, or null when weather is hidden.
 * @returns A grade the yard can draw.
 */
export function yardWeather(grade: string | null | undefined): WeatherName {
  if (grade === "clear" || grade === "cloud" || grade === "rain" || grade === "storm" || grade === "fog") {
    return grade;
  }
  return "clear";
}

/** Solar position the grade reads. Azimuth is clockwise from north. */
export interface SunSample {
  elevation: number;
  azimuth: number;
}

const DAY_AMBIENT = "#f6f3ec";
const DAY_SUN = "#fff6e8";
const MOON_AMBIENT = "#c5ceda";
const MOON_SUN = "#d5e4f5";
const DAY_AMBIENT_INTENSITY = Math.PI * 0.22;
const MOON_AMBIENT_INTENSITY = Math.PI * 0.18;
const DAY_SUN_INTENSITY = Math.PI * 0.38;
const MOON_SUN_INTENSITY = Math.PI * 0.22;
/** Overhead fill. Upward faces stay light when the sun is on the horizon. */
const DAY_FILL_SKY = "#f7f3ea";
const DAY_FILL_GROUND = "#e6d9cc";
const MOON_FILL_SKY = "#e7eef6";
const MOON_FILL_GROUND = "#c5d0dc";
const FILL_INTENSITY = Math.PI * 0.48;
const DAY_SHADOW_RADIUS = 3;
const MOON_SHADOW_RADIUS = 12;
/** Below this the sun is fully down and the moon grade takes over. */
const NIGHT_ELEVATION = -8;
/**
 * Below this the shadow light is lifted to this elevation.
 * A light on the horizon skims the ground and the shadow disappears.
 */
const LOW_SUN_ELEVATION = 8;
/** How far the ambient drops through the middle of sunrise and sunset. */
const HORIZON_AMBIENT_DIP = Math.PI * 0.08;
/** Extra directional light at the warmest part of sunrise and sunset. */
const HORIZON_SUN_LIFT = Math.PI * 0.2;
/** Eastern sunrise holds until the sun is this far up. */
const SUNRISE_ELEVATION = 18;
/** Western sunset has already finished once the sun is this far up. */
const SUNSET_ELEVATION = 15;
const MOON_ELEVATION_MIN = 8;
const MOON_ELEVATION_MAX = 55;
const SUNRISE_SUN = "#ffb15a";
const SUNSET_SUN = "#ff8f6a";
const SUNRISE_AMBIENT = "#ffe0c2";
const SUNSET_AMBIENT = "#ffd0b8";
const SUNRISE_FILL_SKY = "#ffd59a";
const SUNRISE_FILL_GROUND = "#f2c48e";
const SUNSET_FILL_SKY = "#ffc2a4";
const SUNSET_FILL_GROUND = "#eab39a";

const DAY: Daylight = {
  ambientColor: DAY_AMBIENT,
  ambientIntensity: DAY_AMBIENT_INTENSITY,
  sunColor: DAY_SUN,
  sunIntensity: DAY_SUN_INTENSITY,
  fillSky: DAY_FILL_SKY,
  fillGround: DAY_FILL_GROUND,
  fillIntensity: FILL_INTENSITY,
  castShadow: true,
  shadowRadius: DAY_SHADOW_RADIUS,
  aim: null,
};

/**
 * Describe the yard lights for a sun position.
 *
 * Unknown coordinates and a high sun share the daytime pair. An eastern
 * sun, `sin(azimuth) >= 0`, blends from the moon at -8° to day at 18°.
 * A western sun reaches day at 15°, so sunrise lasts longer than sunset.
 * Due south is the eastern side, which keeps a winter noon out of the
 * sunset grade. The blend is continuous in colour and intensity. Through
 * that blend the ambient dips and the directional light runs stronger than
 * the high sun, so vertical faces separate. The hemisphere keeps upward
 * faces light, and its colour warms with the sunrise and sunset. {@link skyWash}
 * is that same blend for the field. Below 8° the light is aimed at 8°
 * and the shadow stays on. At and below -8° a dim cool light aims opposite
 * the sun. That moon is a stand-in, not a lunar ephemeris.
 *
 * @param sun - Elevation and azimuth, or null when the site has no coordinates.
 * @returns Ambient, hemisphere, and directional colours, intensities, shadow, and an optional aim.
 */
export function daylight(sun: SunSample | null): Daylight {
  const wash = skyWash(sun);
  if (sun === null || wash.band === null) {
    return wash.t === 0 && sun !== null ? moonLight(sun) : DAY;
  }
  const moon = moonLight(sun);
  const { t, warmth } = wash;
  const eastern = wash.band === "sunrise";
  const ambientShare = t * t * t;
  return {
    ambientColor: mixHex(
      mixHex(moon.ambientColor, DAY.ambientColor, t),
      eastern ? SUNRISE_AMBIENT : SUNSET_AMBIENT,
      warmth,
    ),
    ambientIntensity:
      moon.ambientIntensity +
      (DAY.ambientIntensity - moon.ambientIntensity) * ambientShare -
      HORIZON_AMBIENT_DIP * warmth,
    sunColor: mixHex(mixHex(moon.sunColor, DAY.sunColor, t), eastern ? SUNRISE_SUN : SUNSET_SUN, warmth),
    sunIntensity:
      moon.sunIntensity + (DAY.sunIntensity - moon.sunIntensity) * t + HORIZON_SUN_LIFT * warmth * warmth,
    fillSky: mixHex(
      mixHex(moon.fillSky, DAY.fillSky, t),
      eastern ? SUNRISE_FILL_SKY : SUNSET_FILL_SKY,
      warmth,
    ),
    fillGround: mixHex(
      mixHex(moon.fillGround, DAY.fillGround, t),
      eastern ? SUNRISE_FILL_GROUND : SUNSET_FILL_GROUND,
      warmth,
    ),
    fillIntensity: FILL_INTENSITY,
    castShadow: true,
    shadowRadius: moon.shadowRadius + (DAY.shadowRadius - moon.shadowRadius) * t,
    aim: sun.elevation < LOW_SUN_ELEVATION ? { elevation: LOW_SUN_ELEVATION, azimuth: sun.azimuth } : null,
  };
}

/**
 * Apply a weather grade on top of a time-of-day grade.
 *
 * Clear returns the grade unchanged. The other names darken or soften it.
 * A snapshot with no weather passes {@link LIVE_WEATHER}.
 *
 * @param grade - Time-of-day light.
 * @param weather - Clear, cloud, rain, storm, or fog.
 * @returns The graded light.
 */
export function applyWeather(grade: Daylight, weather: WeatherName): Daylight {
  if (weather === "clear") {
    return grade;
  }
  if (weather === "cloud") {
    return {
      ...grade,
      sunIntensity: grade.sunIntensity * 0.72,
      ambientIntensity: Math.min(grade.ambientIntensity * 1.15, Math.PI * 0.95),
      shadowRadius: grade.shadowRadius + 4,
    };
  }
  if (weather === "rain") {
    return {
      ...grade,
      sunIntensity: grade.sunIntensity * 0.55,
      ambientColor: mixHex(grade.ambientColor, "#b7c6d6", 0.45),
      ambientIntensity: grade.ambientIntensity * 0.85,
      shadowRadius: grade.shadowRadius + 6,
    };
  }
  if (weather === "storm") {
    return {
      ...grade,
      sunIntensity: grade.sunIntensity * 0.35,
      ambientColor: mixHex(grade.ambientColor, "#8ea0b4", 0.55),
      ambientIntensity: grade.ambientIntensity * 0.55,
      shadowRadius: grade.shadowRadius + 8,
    };
  }
  return {
    ...grade,
    sunIntensity: grade.sunIntensity * 0.4,
    ambientColor: mixHex(grade.ambientColor, "#e7eef3", 0.6),
    ambientIntensity: Math.PI * 0.25,
    shadowRadius: Math.max(grade.shadowRadius, 10),
    castShadow: false,
  };
}

/**
 * Dim cool light opposite the sun.
 *
 * @param sun - Sun position. Its elevation is at or below the night line.
 * @returns The moon grade. Aim elevation is clamped so the light stays above the yard.
 */
function moonLight(sun: SunSample): Daylight {
  const elevation = Math.min(MOON_ELEVATION_MAX, Math.max(MOON_ELEVATION_MIN, -sun.elevation));
  const azimuth = (((sun.azimuth + 180) % 360) + 360) % 360;
  return {
    ambientColor: MOON_AMBIENT,
    ambientIntensity: MOON_AMBIENT_INTENSITY,
    sunColor: MOON_SUN,
    sunIntensity: MOON_SUN_INTENSITY,
    fillSky: MOON_FILL_SKY,
    fillGround: MOON_FILL_GROUND,
    fillIntensity: FILL_INTENSITY,
    castShadow: true,
    shadowRadius: MOON_SHADOW_RADIUS,
    aim: { elevation, azimuth },
  };
}

/**
 * Elevation at which this azimuth is already full day.
 *
 * East uses sine of azimuth so a southern-hemisphere morning, which travels
 * from east toward north, stays in sunrise. Sine zero, including due south,
 * is the eastern side.
 *
 * @param azimuth - Degrees clockwise from north.
 * @returns 18 on the eastern half, 15 on the western half.
 */
function dayElevation(azimuth: number): number {
  return isEastern(azimuth) ? SUNRISE_ELEVATION : SUNSET_ELEVATION;
}

/**
 * Whether the sun is in the eastern half of the sky.
 *
 * @param azimuth - Degrees clockwise from north.
 * @returns True when the east component is zero or positive.
 */
function isEastern(azimuth: number): boolean {
  return Math.sin((azimuth * Math.PI) / 180) >= 0;
}

/** Which mockup sky to show. */
export type SkyBand = "sunrise" | "sun" | "sunset" | "night";

/** How far the field has moved from night to day, and how strong the warm plate is. */
export interface SkyWash {
  /** 0 on the night plate, 1 on the day plate. */
  t: number;
  /** 0 at both ends of the window, 1 at the middle. */
  warmth: number;
  /** Warm plate to lay on. Null on the day and night plates. */
  band: "sunrise" | "sunset" | null;
}

/**
 * Strength of the sunrise or sunset plate for a sun position.
 *
 * Unknown coordinates and a high sun are the day plate. At and below -8°
 * the sky is the night plate. Between those, `t` runs from night to the
 * day line, 18° in the east and 15° in the west, and `warmth` is
 * `sin(t * π)`. Due south is the eastern side. The warmest sky is 5° in
 * the east and 3.5° in the west.
 *
 * @param sun - Elevation and azimuth, or null when coordinates are missing.
 * @returns The night-to-day blend, the warm strength, and which plate to lay on.
 */
export function skyWash(sun: SunSample | null): SkyWash {
  if (sun === null || sun.elevation >= dayElevation(sun.azimuth)) {
    return { t: 1, warmth: 0, band: null };
  }
  if (sun.elevation <= NIGHT_ELEVATION) {
    return { t: 0, warmth: 0, band: null };
  }
  const top = dayElevation(sun.azimuth);
  const t = (sun.elevation - NIGHT_ELEVATION) / (top - NIGHT_ELEVATION);
  return {
    t,
    warmth: Math.sin(t * Math.PI),
    band: isEastern(sun.azimuth) ? "sunrise" : "sunset",
  };
}

/**
 * Pick the sky band for a sun position.
 *
 * Unknown coordinates and a high sun are day. The eastern half stays in
 * sunrise until 18°, and the western half until 15°. At and below -8° the
 * sky is night. The field paints with {@link skyWash}; this is the discrete label.
 *
 * @param sun - Elevation and azimuth, or null when coordinates are missing.
 * @returns The band the field is in.
 */
export function skyBand(sun: SunSample | null): SkyBand {
  const wash = skyWash(sun);
  if (wash.band === null) {
    return wash.t === 0 ? "night" : "sun";
  }
  return wash.band;
}


