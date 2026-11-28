import type { PumpStats } from "./types";

/** One labelled reading inside a pump sample group. */
export interface PumpStatRow {
  label: string;
  value: string;
}

/** Now, last cycle, or lifetime readings that have been seen. */
export interface PumpStatGroup {
  title: string;
  rows: PumpStatRow[];
}

/**
 * Volts from millivolts, to one decimal.
 *
 * @param millivolts - Supply in millivolts.
 * @returns Text such as `12.0 V`.
 */
export function voltsText(millivolts: number): string {
  return `${(millivolts / 1000).toFixed(1)} V`;
}

/**
 * Amps from milliamps, to one decimal.
 *
 * @param milliamps - Load in milliamps.
 * @returns Text such as `4.0 A`.
 */
export function ampsText(milliamps: number): string {
  return `${(milliamps / 1000).toFixed(1)} A`;
}

/**
 * A short duration. Under a minute this stays in seconds.
 *
 * @param seconds - Whole seconds.
 * @returns Seconds, or minutes with leftover seconds when the minute is not exact.
 */
export function durationText(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  const leftover = seconds % 60;
  if (leftover === 0) {
    return `${minutes} min`;
  }
  return `${minutes} min ${leftover} s`;
}

/**
 * Lifetime conducting time in hours.
 *
 * @param seconds - Conducting seconds.
 * @returns Hours, plus leftover minutes when the hour is not exact.
 */
export function hoursText(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (minutes === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${minutes} min`;
}

/**
 * A firmware millisecond field.
 *
 * @param milliseconds - Soft-start or power-good time.
 * @returns Milliseconds under 1000, otherwise seconds. A fractional second keeps one decimal.
 */
export function millisecondsText(milliseconds: number): string {
  if (milliseconds < 1000) {
    return `${milliseconds} ms`;
  }
  const seconds = milliseconds / 1000;
  if (Number.isInteger(seconds)) {
    return `${seconds} s`;
  }
  return `${seconds.toFixed(1)} s`;
}

/**
 * Held or Running beside On.
 *
 * The chip needs a fresh now sample whose phase is held or running, and a
 * pump payload that is still `on`. A stale sample leaves the command word alone.
 *
 * @param payload - Reported pump word.
 * @param stats - Latest sample, when one is stored.
 * @returns `Held`, `Running`, or null.
 */
export function phaseLabel(payload: string | undefined, stats: PumpStats | undefined): "Held" | "Running" | null {
  const phase = freshOnPhase(payload ?? null, stats);
  if (phase === "held") {
    return "Held";
  }
  if (phase === "running") {
    return "Running";
  }
  return null;
}

/**
 * One sentence under the fault-reason chip.
 *
 * Shown only while the payload is `fault` and the part that explains that
 * reason is present. A stale sample still explains the fault. A decimal
 * reason has no sentence.
 *
 * @param payload - Reported pump word.
 * @param reason - Firmware reason word, or null.
 * @param stats - Latest sample, when one is stored.
 * @returns The sentence, or null when this fault has nothing to add.
 */
export function faultSentence(
  payload: string | undefined,
  reason: string | null | undefined,
  stats: PumpStats | undefined,
): string | null {
  if (payload !== "fault" || stats === undefined || reason == null) {
    return null;
  }
  if (reason === "slow-start" && stats.cycle !== undefined) {
    const soft = millisecondsText(stats.cycle.soft_start_ms);
    const power = millisecondsText(stats.cycle.power_good_ms);
    return `Soft start ${soft}, power good ${power}.`;
  }
  if (reason === "overcurrent" && stats.cycle !== undefined) {
    return `Peak current ${ampsText(stats.cycle.peak_milliamps)}.`;
  }
  if (reason === "undercurrent" && stats.cycle !== undefined) {
    return `Average current ${ampsText(stats.cycle.average_milliamps)}.`;
  }
  if (reason === "stuck-on") {
    if (stats.now !== undefined) {
      return `Still drawing ${ampsText(stats.now.milliamps)}.`;
    }
    if (stats.cycle !== undefined) {
      return `Still drawing ${ampsText(stats.cycle.peak_milliamps)}.`;
    }
  }
  return null;
}

/**
 * Readings for the parts that have arrived.
 *
 * Flags, minimum voltage, and average voltage stay off this list.
 *
 * @param stats - Latest sample.
 * @returns Now, last cycle, and lifetime, omitting a part that is absent.
 */
export function pumpStatGroups(stats: PumpStats): PumpStatGroup[] {
  const groups: PumpStatGroup[] = [];
  if (stats.now !== undefined) {
    groups.push({
      title: "Now",
      rows: [
        { label: "Supply", value: voltsText(stats.now.millivolts) },
        { label: "Current", value: ampsText(stats.now.milliamps) },
        { label: "This run", value: durationText(stats.now.run_seconds) },
      ],
    });
  }
  if (stats.cycle !== undefined) {
    groups.push({
      title: "Last cycle",
      rows: [
        { label: "Peak current", value: ampsText(stats.cycle.peak_milliamps) },
        { label: "Average current", value: ampsText(stats.cycle.average_milliamps) },
        { label: "Soft start", value: millisecondsText(stats.cycle.soft_start_ms) },
        { label: "Power good", value: millisecondsText(stats.cycle.power_good_ms) },
        { label: "Run", value: durationText(stats.cycle.run_seconds) },
      ],
    });
  }
  if (stats.totals !== undefined) {
    groups.push({
      title: "Lifetime",
      rows: [
        { label: "Starts", value: String(stats.totals.cycles) },
        { label: "Run time", value: hoursText(stats.totals.seconds) },
        { label: "Failed starts", value: String(stats.totals.failed_starts) },
        { label: "Last run", value: durationText(stats.totals.last_run_seconds) },
        { label: "Highest current", value: ampsText(stats.totals.peak_milliamps) },
        { label: "Highest voltage", value: voltsText(stats.totals.peak_millivolts) },
      ],
    });
  }
  return groups;
}

/**
 * End of a phone pump row.
 *
 * Fault stays Fault. A fresh held or running sample changes an `on` pump.
 * Anything else stays On or Off, including a stale sample.
 *
 * @param payload - Reported pump word, or null when the pump has no channel.
 * @param stats - Latest sample, when one is stored.
 * @returns `Fault`, `Running` with the current, `Held`, `On`, or `Off`.
 */
export function phonePumpEnd(payload: string | null, stats: PumpStats | undefined): string {
  if (payload === "fault") {
    return "Fault";
  }
  const phase = freshOnPhase(payload, stats);
  if (phase === "running" && stats?.now !== undefined) {
    return `Running · ${ampsText(stats.now.milliamps)}`;
  }
  if (phase === "held") {
    return "Held";
  }
  if (payload === "on") {
    return "On";
  }
  return "Off";
}

/**
 * The line above the phone rows for a pump that is on.
 *
 * @param name - Pump name.
 * @param payload - Reported pump word. Callers pass a pump whose payload is `on`.
 * @param stats - Latest sample, when one is stored.
 * @returns Running with the current, held, or on.
 */
export function phonePumpLine(name: string, payload: string | null, stats: PumpStats | undefined): string {
  const phase = freshOnPhase(payload, stats);
  if (phase === "running" && stats?.now !== undefined) {
    return `${name} is running · ${ampsText(stats.now.milliamps)}`;
  }
  if (phase === "held") {
    return `${name} is held`;
  }
  return `${name} is on`;
}

/**
 * Held or running from a fresh now sample while the pump payload is `on`.
 *
 * @param payload - Reported pump word, or null.
 * @param stats - Latest sample, when one is stored.
 * @returns The phase, or null when the sample must not change On.
 */
function freshOnPhase(payload: string | null, stats: PumpStats | undefined): "held" | "running" | null {
  if (payload !== "on" || stats === undefined || stats.stale || stats.now === undefined) {
    return null;
  }
  if (stats.now.phase === "held" || stats.now.phase === "running") {
    return stats.now.phase;
  }
  return null;
}
