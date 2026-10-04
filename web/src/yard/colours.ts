import type { ColourToken } from "./types";

/**
 * Palette tokens painted like the light isometric city.
 *
 * Almost every block is cool off-white. Orange, blue, and coral are the
 * few saturated notes: a pump, an open zone, and a controller selection.
 */
export const COLOURS: Record<ColourToken, string> = {
  slate: "#f6f7f9",
  royal: "#4f7cff",
  green: "#f4f5f6",
  blue: "#f5f6f8",
  amber: "#f5b06a",
  soil: "#f7f5f3",
};

/** Water drawn inside a tank. */
export const FILL_COLOUR = "#9eb6e8";

/** Recolour used when a controller selection points at an object. */
export const HIGHLIGHT_COLOUR = "#ff8d8d";

/** Ground plane. A cool light gray, just under the off-white blocks. */
export const GROUND_COLOUR = "#eef1f4";
