import type { ColourToken } from "./types";

/**
 * Palette tokens.
 *
 * Each token is a different light colour, so a choice in the editor is
 * visible on the block. Royal stays the saturated blue. An open zone
 * still switches to royal, and a controller selection still switches to coral.
 */
export const COLOURS: Record<ColourToken, string> = {
  slate: "#9aa3b2",
  royal: "#4f7cff",
  green: "#6fbf7a",
  blue: "#6aaee6",
  amber: "#f5b06a",
  soil: "#d7b48a",
};

/** Water drawn inside a tank. */
export const FILL_COLOUR = "#9eb6e8";

/** Recolour used when a controller selection points at an object. */
export const HIGHLIGHT_COLOUR = "#ff8d8d";

/** Ground plane. A cool light gray under the blocks. */
export const GROUND_COLOUR = "#eef1f4";

/** Selection line, a controller line, and a device that is off and not wanted. */
export const LINK_GREY = "#8b93a1";

/** Rest colour of a line whose device is on and wanted. */
export const LINK_BLUE_DEEP = "#1c3fad";

/** Bright end of a line whose device is on and wanted. */
export const LINK_BLUE = "#2f5bff";

/** Flat colour when a device is wanted and has not reported on. Also the rest of a stuck-on pulse. */
export const LINK_YELLOW_DEEP = "#8a5a08";

/** Bright end of a line whose device is on and should be off. */
export const LINK_YELLOW = "#e6b325";

/**
 * Blend two hex colours.
 *
 * @param from - Start colour, `#rrggbb`.
 * @param to - End colour, `#rrggbb`.
 * @param t - Blend, 0 at `from` and 1 at `to`.
 * @returns The blended `#rrggbb` colour.
 */
export function mixHex(from: string, to: string, t: number): string {
  const channels = [0, 1, 2].map((index) => {
    const start = Number.parseInt(from.slice(1 + index * 2, 3 + index * 2), 16);
    const end = Number.parseInt(to.slice(1 + index * 2, 3 + index * 2), 16);
    return Math.round(start + (end - start) * t)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}
