import type { SkyBand } from "./daylight";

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
 * @param style - Infographic or pale.
 * @returns `#rrggbb`.
 */
export function groundColour(style: YardStyle): string {
  return style === "pale" ? "#e7eef2" : "#fbfcfe";
}

/**
 * CSS background for the field behind the yard.
 *
 * The strings are the mockup gradients for that style and sun band.
 *
 * @param style - Infographic or pale.
 * @param band - Sunrise, day, sunset, or night.
 * @returns A CSS `background` value.
 */
export function skyBackground(style: YardStyle, band: SkyBand): string {
  return SKY[style][band];
}
