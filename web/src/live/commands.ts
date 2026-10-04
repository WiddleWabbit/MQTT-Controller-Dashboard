import type { DesiredBit } from "./types";

/** Zone command states the status page sends. */
export type ZoneState = "on" | "off" | "schedule";

/** Pump command states the status page sends. */
export type PumpState = "on" | "off" | "reset" | "schedule";

/**
 * Build the JSON body for a zone command.
 *
 * The body has no pump field. A zone command must not ask the server to start a pump.
 *
 * @param state - `on`, `off`, or `schedule`.
 * @returns The request body.
 */
export function zoneCommandBody(state: ZoneState): { state: ZoneState } {
  return { state };
}

/**
 * Build the JSON body for a pump command.
 *
 * @param state - `on`, `off`, `reset`, or `schedule`.
 * @returns The request body.
 */
export function pumpCommandBody(state: PumpState): { state: PumpState } {
  return { state };
}

/**
 * Identify a solenoid channel before yard objects exist.
 *
 * @param prefix - Controller topic prefix.
 * @param slot - Motherboard slot.
 * @param channel - Solenoid index.
 * @returns `prefix:slot:channel`.
 */
export function zoneId(prefix: string, slot: number, channel: number): string {
  return `${prefix}:${slot}:${channel}`;
}

/**
 * Identify a pump slot before yard objects exist.
 *
 * @param prefix - Controller topic prefix.
 * @param slot - Motherboard slot.
 * @returns `prefix:slot`.
 */
export function pumpId(prefix: string, slot: number): string {
  return `${prefix}:${slot}`;
}

/**
 * Find the desired row for one reported channel.
 *
 * @param desired - Desired rows from the snapshot.
 * @param prefix - Controller topic prefix.
 * @param slot - Motherboard slot.
 * @param kind - `solenoid` or `pump`.
 * @param channel - Solenoid index, or null for a pump.
 * @returns The matching row, or undefined.
 */
export function desiredFor(
  desired: DesiredBit[],
  prefix: string,
  slot: number,
  kind: DesiredBit["kind"],
  channel: number | null,
): DesiredBit | undefined {
  return desired.find(
    (row) =>
      row.prefix === prefix &&
      row.slot === slot &&
      row.kind === kind &&
      row.channel === channel,
  );
}

/**
 * Whether Reset is offered for a pump payload.
 *
 * @param payload - Latest pump payload.
 * @returns True only when the controller reports `fault`.
 */
export function resetAvailable(payload: string): boolean {
  return payload === "fault";
}
