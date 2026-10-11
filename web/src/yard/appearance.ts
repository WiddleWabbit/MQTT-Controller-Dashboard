import { COLOURS, mixHex } from "./colours";
import type { ColourToken } from "./types";

/** Drawn yard styles. The choice is stored in the browser, not on the site. */
export type YardStyle = "infographic" | "pale";

const INFOGRAPHIC_WASH = "#f7f9fb";
const PALE_WASH = "#d7e4ee";
const INFOGRAPHIC_MIX = 0.62;
const PALE_MIX = 0.5;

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
 * Pull a stored block colour toward the style wash.
 *
 * The six tokens stay apart. Open-zone royal and the coral highlight are
 * not passed through here.
 *
 * @param hex - Stored `#rrggbb` colour.
 * @param style - Infographic or pale.
 * @returns The graded `#rrggbb` colour.
 */
export function gradeColour(hex: string, style: YardStyle): string {
  if (style === "pale") {
    return mixHex(hex, PALE_WASH, PALE_MIX);
  }
  return mixHex(hex, INFOGRAPHIC_WASH, INFOGRAPHIC_MIX);
}

/**
 * Ground colour for a style.
 *
 * @param style - Infographic or pale.
 * @returns `#rrggbb`.
 */
export function groundColour(style: YardStyle): string {
  return style === "pale" ? "#d4dfe6" : "#e7eef8";
}

/**
 * Sky colour behind the yard.
 *
 * @param style - Infographic or pale.
 * @returns `#rrggbb`.
 */
export function skyColour(style: YardStyle): string {
  return style === "pale" ? "#d5dce3" : "#7eb6ea";
}

/**
 * Graded forms of the six tokens.
 *
 * @param style - Infographic or pale.
 * @returns One hex colour per token, in token order.
 */
export function gradedTokens(style: YardStyle): string[] {
  return (Object.keys(COLOURS) as ColourToken[]).map((token) => gradeColour(COLOURS[token], style));
}
