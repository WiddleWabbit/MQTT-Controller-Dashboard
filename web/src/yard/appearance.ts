import { skyBand, type SkyBand, type SunSample } from "./daylight";
import { sunScreenDegrees } from "./frame";

/** Drawn yard styles. The choice is stored in the browser, not on the site. */
export type YardStyle = "infographic" | "pale";

const SKY: Record<YardStyle, Record<SkyBand, string>> = {
  infographic: {
    sunrise: "linear-gradient(to bottom right, #1d6fbe 0%, #3c98d4 42%, #f09a58 78%, #ffc27a 100%)",
    sun: "linear-gradient(180deg, #1aa4e2 0%, #2d84d2 48%, #5564c6 100%)",
    sunset: "linear-gradient(to bottom right, #ff8648 0%, #e15e68 24%, #3158aa 62%, #243e86 100%)",
    night: "linear-gradient(180deg, #0d568c 0%, #0e3d6c 55%, #173058 100%)",
  },
  pale: {
    sunrise: "linear-gradient(to bottom right, #d5e0e6 0%, #e8d6c6 58%, #f0c49a 100%)",
    sun: "#d5d8dc",
    sunset: "linear-gradient(to bottom right, #f0b088 0%, #e6c8b8 42%, #d8d6de 100%)",
    night: "#c5d0de",
  },
};

/**
 * Read a stored style name.
 *
 * Anything other than `pale` is infographic, including a missing value.
 *
 * @param value - Stored text, or null.
 * @returns The style to draw.
 */
export function parseYardStyle(value: string | null): YardStyle {
  return value === "pale" ? "pale" : "infographic";
}

/**
 * Face colour for every block.
 *
 * Stored tokens are not painted. Infographic is white. Pale is the pale
 * mockup's light face.
 *
 * @param style - Infographic or pale.
 * @returns `#rrggbb`.
 */
export function blockColour(style: YardStyle): string {
  return style === "pale" ? "#e4edf2" : "#ffffff";
}

/**
 * Ground colour for a style.
 *
 * A step under the block face, so a flat top still reads when the shadow
 * is soft. Pale keeps the same ratio under its block colour.
 *
 * @param style - Infographic or pale.
 * @returns `#rrggbb`.
 */
export function groundColour(style: YardStyle): string {
  return style === "pale" ? "#cbd9e3" : "#e3e9ef";
}

/**
 * CSS background for the field behind the yard.
 *
 * Without a sun angle, sunrise and sunset keep the mockup diagonal.
 * With one, the warm end sits in that screen direction. Day and night
 * ignore the angle.
 *
 * @param style - Infographic or pale.
 * @param band - Sunrise, day, sunset, or night.
 * @param sunDegrees - Clockwise degrees from screen up toward the sun, or null.
 * @returns A CSS `background` value.
 */
export function skyBackground(style: YardStyle, band: SkyBand, sunDegrees?: number | null): string {
  const painted = SKY[style][band];
  if (sunDegrees == null || band === "sun" || band === "night") {
    return painted;
  }
  const travel = band === "sunrise" ? sunDegrees : sunDegrees + 180;
  return painted.replace("to bottom right", `${formatDegrees(travel)}deg`);
}

/**
 * Field background for one view of the yard.
 *
 * Sunrise and sunset follow the sun on this camera. Day, night, and a
 * missing sun keep the fixed sky.
 *
 * @param style - Infographic or pale.
 * @param sun - Elevation and azimuth, or null when coordinates are missing.
 * @param north - Stored heading, degrees clockwise from -Z.
 * @param back - Direction from the target to the camera.
 * @returns A CSS `background` value.
 */
export function fieldBackground(
  style: YardStyle,
  sun: SunSample | null,
  north: number,
  back: readonly [number, number, number],
): string {
  const band = skyBand(sun);
  if (sun === null || band === "sun" || band === "night") {
    return skyBackground(style, band);
  }
  return skyBackground(style, band, sunScreenDegrees(north, sun.azimuth, back));
}

/**
 * CSS gradient angle in 0 up to 360, with one decimal when needed.
 *
 * @param degrees - Any angle. 360 wraps to 0.
 * @returns The number text, without a unit.
 */
function formatDegrees(degrees: number): string {
  const wrapped = ((degrees % 360) + 360) % 360;
  const rounded = Math.round(wrapped * 10) / 10;
  const shown = rounded >= 360 ? 0 : rounded;
  return Number.isInteger(shown) ? String(shown) : shown.toFixed(1);
}
