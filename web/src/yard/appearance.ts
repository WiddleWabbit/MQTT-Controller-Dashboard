import { mixHex } from "./colours";
import { skyWash, type SkyBand, type SunSample } from "./daylight";
import { sunScreenDegrees } from "./frame";

/** Drawn yard styles. The choice is stored in the browser, not on the site. */
export type YardStyle = "infographic" | "pale";

/** One colour stop on a sky plate. `at` is a percentage along the gradient. */
interface SkyStop {
  at: number;
  color: string;
}

/** A mockup sky. A null angle is a flat colour. */
interface SkyPlate {
  angle: string | null;
  stops: SkyStop[];
}

/**
 * Build a sky plate from stop pairs.
 *
 * @param angle - CSS gradient angle, or null for a flat colour.
 * @param stops - Percentage and `#rrggbb` pairs, along the gradient.
 * @returns The plate.
 */
function plate(angle: string | null, stops: readonly (readonly [number, string])[]): SkyPlate {
  return {
    angle,
    stops: stops.map(([at, color]) => ({ at, color })),
  };
}

const PLATES: Record<YardStyle, Record<SkyBand, SkyPlate>> = {
  infographic: {
    sunrise: plate("to bottom right", [
      [0, "#1d6fbe"],
      [42, "#3c98d4"],
      [78, "#f09a58"],
      [100, "#ffc27a"],
    ]),
    sun: plate("180deg", [
      [0, "#1aa4e2"],
      [48, "#2d84d2"],
      [100, "#5564c6"],
    ]),
    sunset: plate("to bottom right", [
      [0, "#ff8648"],
      [24, "#e15e68"],
      [62, "#3158aa"],
      [100, "#243e86"],
    ]),
    night: plate("180deg", [
      [0, "#0d568c"],
      [55, "#0e3d6c"],
      [100, "#173058"],
    ]),
  },
  pale: {
    sunrise: plate("to bottom right", [
      [0, "#d5e0e6"],
      [58, "#e8d6c6"],
      [100, "#f0c49a"],
    ]),
    sun: plate(null, [[0, "#d5d8dc"]]),
    sunset: plate("to bottom right", [
      [0, "#f0b088"],
      [42, "#e6c8b8"],
      [100, "#d8d6de"],
    ]),
    night: plate(null, [[0, "#c5d0de"]]),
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
 * CSS background for one mockup sky.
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
  const painted = PLATES[style][band];
  if (sunDegrees == null || band === "sun" || band === "night" || painted.angle === null) {
    return plateCss(painted);
  }
  return plateCss(painted, warmAngle(band, sunDegrees));
}

/**
 * Field background for one view of the yard.
 *
 * The night plate blends into the day plate across the same window as the
 * lights. The sunrise or sunset plate is laid over that blend, with each
 * stop's alpha set from the wash. At the middle of the window the warm
 * plate is opaque, so the field is that mockup. Day, night, and a missing
 * sun keep the fixed sky. The warm end follows the sun on this camera.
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
  const wash = skyWash(sun);
  const base = mixBase(PLATES[style].night, PLATES[style].sun, wash.t);
  const alpha = Math.round(Math.min(1, Math.max(0, wash.warmth)) * 255);
  if (wash.band === null || alpha === 0 || sun === null) {
    return base;
  }
  const warm = plateCss(
    PLATES[style][wash.band],
    warmAngle(wash.band, sunScreenDegrees(north, sun.azimuth, back)),
    alpha,
  );
  return alpha >= 255 ? warm : `${warm}, ${base}`;
}

/**
 * CSS for one plate.
 *
 * An alpha below 255 is written on each stop. 255 leaves the mockup colours.
 *
 * @param painted - Sky plate.
 * @param angle - Gradient angle that replaces the plate's own. Ignored for a flat colour.
 * @param alpha - Stop alpha, 0 to 255.
 * @returns A CSS `background` value.
 */
function plateCss(painted: SkyPlate, angle?: string | null, alpha = 255): string {
  if (painted.angle === null) {
    return painted.stops[0].color;
  }
  const stops = painted.stops.map((stop) => `${hexAlpha(stop.color, alpha)} ${stop.at}%`).join(", ");
  return `linear-gradient(${angle ?? painted.angle}, ${stops})`;
}

/**
 * Append a two-digit alpha to a `#rrggbb` colour.
 *
 * 255 leaves the colour unchanged so a full plate matches the mockup.
 *
 * @param hex - `#rrggbb`.
 * @param alpha - 0 to 255.
 * @returns `#rrggbb` or `#rrggbbaa`.
 */
function hexAlpha(hex: string, alpha: number): string {
  if (alpha >= 255) {
    return hex;
  }
  return `${hex}${alpha.toString(16).padStart(2, "0")}`;
}

/**
 * Angle that puts the warm end of a plate toward the sun.
 *
 * Sunrise aims the last stop at the sun. Sunset stores the warm end first,
 * so its travel is the opposite angle.
 *
 * @param band - Sunrise or sunset.
 * @param sunDegrees - Clockwise degrees from screen up toward the sun.
 * @returns A CSS gradient angle.
 */
function warmAngle(band: "sunrise" | "sunset", sunDegrees: number): string {
  const travel = band === "sunrise" ? sunDegrees : sunDegrees + 180;
  return `${formatDegrees(travel)}deg`;
}

/**
 * Night sky mixed toward the day sky.
 *
 * The endpoints are the mockup plates. Between them, both gradients are
 * sampled at every stop and mixed. Two flat colours mix as one colour.
 *
 * @param from - Night plate.
 * @param to - Day plate.
 * @param t - 0 at night and 1 at day.
 * @returns A CSS `background` value.
 */
function mixBase(from: SkyPlate, to: SkyPlate, t: number): string {
  if (t <= 0) {
    return plateCss(from);
  }
  if (t >= 1) {
    return plateCss(to);
  }
  if (from.angle === null || to.angle === null) {
    return mixHex(from.stops[0].color, to.stops[0].color, t);
  }
  const positions = [...new Set([...from.stops, ...to.stops].map((stop) => stop.at))].sort(
    (left, right) => left - right,
  );
  const stops = positions
    .map((at) => `${mixHex(sampleStop(from.stops, at), sampleStop(to.stops, at), t)} ${at}%`)
    .join(", ");
  return `linear-gradient(${to.angle}, ${stops})`;
}

/**
 * Colour of a gradient at one percentage.
 *
 * @param stops - Stops in order along the gradient.
 * @param at - Percentage, 0 to 100.
 * @returns The sampled `#rrggbb` colour.
 */
function sampleStop(stops: readonly SkyStop[], at: number): string {
  if (at <= stops[0].at) {
    return stops[0].color;
  }
  for (let index = 1; index < stops.length; index += 1) {
    const next = stops[index];
    const previous = stops[index - 1];
    if (at <= next.at) {
      const span = next.at - previous.at;
      const local = span === 0 ? 0 : (at - previous.at) / span;
      return mixHex(previous.color, next.color, local);
    }
  }
  return stops[stops.length - 1].color;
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
