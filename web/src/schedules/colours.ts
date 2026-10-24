/** Saturated schedule colours. Yard layout tokens are a separate palette. */
export const SCHEDULE_COLOURS = {
  royal: "#2f5bff",
  green: "#178a4c",
  amber: "#c47a24",
  violet: "#7c6cf0",
  teal: "#0e7490",
} as const;

/** Palette tokens, in swatch order. */
export const SCHEDULE_COLOUR_TOKENS = ["royal", "green", "amber", "violet", "teal"] as const;

/** One stored schedule colour. */
export type ScheduleColour = (typeof SCHEDULE_COLOUR_TOKENS)[number];

/**
 * Keep a known schedule colour.
 *
 * @param token - Value from the form or the wire.
 * @returns The token, or `royal` when it is not in the palette.
 */
export function scheduleColour(token: string): ScheduleColour {
  const found = SCHEDULE_COLOUR_TOKENS.find((item) => item === token);
  return found ?? "royal";
}

/**
 * CSS colour for a schedule token.
 *
 * @param token - Stored colour. An unknown value paints royal.
 * @returns A `#rrggbb` colour.
 */
export function scheduleColourHex(token: string): string {
  return SCHEDULE_COLOURS[scheduleColour(token)];
}
