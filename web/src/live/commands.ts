import type { DesiredBit } from "./types";

/** Zone command states the status page sends. */
export type ZoneState = "on" | "off" | "reset" | "schedule";

/** Pump command states the status page sends. */
export type PumpState = "on" | "off" | "reset" | "schedule";

/** Sensor command states the tank page sends. `read` is the read route. */
export type SensorState = "on" | "off" | "reset" | "read";

/** Words the tank page shows for a sensor report. */
export interface SensorStatusWord {
  word: "On (Connected)" | "Off" | "Fault" | "On (Disconnected)" | "Unavailable";
  tone: "on" | "fault" | "plain";
}

/**
 * Build the JSON body for a zone command.
 *
 * The body has no pump field. A zone command must not ask the server to start a pump.
 *
 * @param state - `on`, `off`, `reset`, or `schedule`.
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
 * Build the JSON body for a sensor command or a one-shot read.
 *
 * The read route ignores the body. The page still sends `state` so every
 * command uses the same shape.
 *
 * @param state - `on`, `off`, `reset`, or `read`.
 * @returns The request body.
 */
export function sensorCommandBody(state: SensorState): { state: SensorState } {
  return { state };
}

/**
 * Build the JSON body for zeroing a tank.
 *
 * The route ignores the body and stores the current unclamped litres.
 *
 * @returns `{state: "zero"}`.
 */
export function tankZeroBody(): { state: "zero" } {
  return { state: "zero" };
}

/**
 * Map a sensor report to the tank page's status word.
 *
 * `connected` with a raw count is On (Connected). An open jack is
 * On (Disconnected). Off, Fault, and Unavailable keep those words.
 * Anything else has no chip.
 *
 * @param payload - Latest sensor payload.
 * @returns The word and its tone, or null.
 */
export function sensorStatusWord(payload: string): SensorStatusWord | null {
  const head = payload.trim().split(" ")[0] ?? "";
  if (head === "connected") {
    return { word: "On (Connected)", tone: "on" };
  }
  if (head === "off") {
    return { word: "Off", tone: "plain" };
  }
  if (head === "fault") {
    return { word: "Fault", tone: "fault" };
  }
  if (head === "disconnected") {
    return { word: "On (Disconnected)", tone: "plain" };
  }
  if (head === "unavailable") {
    return { word: "Unavailable", tone: "plain" };
  }
  return null;
}

/**
 * Map a firmware fault reason to the chip beside Fault.
 *
 * `none` and a missing reason have no chip. A hyphenated word is shown
 * with a space. A reason byte is shown as digits.
 *
 * @param reason - Word from the live snapshot, or null.
 * @returns The chip text, or null when there is nothing to show.
 */
export function faultReasonLabel(reason: string | null | undefined): string | null {
  if (reason == null || reason === "" || reason === "none") {
    return null;
  }
  if (reason === "slow-start") {
    return "Slow start";
  }
  if (reason === "stuck-on") {
    return "Stuck on";
  }
  if (reason === "overcurrent") {
    return "Overcurrent";
  }
  if (reason === "undercurrent") {
    return "Undercurrent";
  }
  if (reason === "dropout") {
    return "Dropout";
  }
  if (reason === "short") {
    return "Short";
  }
  if (reason === "no-power") {
    return "No power";
  }
  if (reason === "power-lost") {
    return "Power lost";
  }
  if (/^\d+$/.test(reason)) {
    const value = Number(reason);
    if (value >= 0 && value <= 255) {
      return String(value);
    }
  }
  return null;
}

/**
 * Sentence for a command that was stored and not published.
 *
 * @param path - Request path.
 * @returns The notice. A sensor path names the module. Any other path
 *   names the solenoid output count.
 */
export function pendingNotice(path: string): string {
  if (path.startsWith("/api/sensors/")) {
    return "Stored. The sensor module is not online, so nothing was published.";
  }
  return "Stored. The output count is not confirmed, so nothing was published.";
}

/**
 * Turn an error code into a short sentence.
 *
 * @param error - `error` field from the API.
 * @returns Text for the notice line.
 */
export function commandNotice(error: string): string {
  if (error === "pump_fault") {
    return "The pump is faulted. Reset it before turning it on.";
  }
  if (error === "solenoid_fault") {
    return "The zone is faulted. Reset it before turning it on.";
  }
  if (error === "sensor_fault") {
    return "The sensor is faulted. Reset it before turning it on.";
  }
  if (error === "not_fault") {
    return "Reset is only available while it reports a fault.";
  }
  if (error === "no_level") {
    return "Zero needs a calibrated reading.";
  }
  return "The command was not accepted.";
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
 * @param kind - `solenoid`, `pump`, or `sensor`.
 * @param channel - Solenoid or sensor index, or null for a pump.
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
 * Whether Reset is offered for a pump or sensor payload.
 *
 * @param payload - Latest pump or sensor payload.
 * @returns True only when the controller reports `fault`.
 */
export function resetAvailable(payload: string): boolean {
  return payload === "fault";
}
