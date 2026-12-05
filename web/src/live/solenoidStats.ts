import { durationText, hoursText } from "./pumpStats";
import type { PumpStats, SolenoidPhase, SolenoidStats } from "./types";

/** One labelled reading inside a solenoid sample group. */
export interface SolenoidStatRow {
  label: string;
  value: string;
}

/** This hold, or lifetime readings that have been seen. */
export interface SolenoidStatGroup {
  title: string;
  rows: SolenoidStatRow[];
}

/**
 * Tell a solenoid sample from a pump sample.
 *
 * A solenoid cycle carries `phase`. A solenoid totals row carries `holds`.
 * A sample with neither part is treated as a pump sample.
 *
 * @param stats - Latest sample on a channel.
 * @returns True when the sample belongs to a solenoid output.
 */
export function isSolenoidStats(stats: PumpStats | SolenoidStats): stats is SolenoidStats {
  if (stats.cycle !== undefined && "phase" in stats.cycle) {
    return true;
  }
  if (stats.totals !== undefined && "holds" in stats.totals) {
    return true;
  }
  return false;
}

/**
 * Milliamps with grouping, as on the zone card.
 *
 * @param milliamps - Current in milliamps.
 * @returns Text such as `120 mA` or `1,200 mA`.
 */
export function milliampsText(milliamps: number): string {
  return `${milliamps.toLocaleString("en-AU")} mA`;
}

/**
 * Live beside On.
 *
 * The chip needs a fresh cycle whose phase is `live`, and a zone payload
 * that is still `on`. A stale sample leaves the command word alone.
 *
 * @param payload - Reported solenoid word.
 * @param stats - Latest sample, when one is stored.
 * @returns `Live`, or null.
 */
export function solenoidLiveLabel(
  payload: string | undefined,
  stats: SolenoidStats | undefined,
): "Live" | null {
  if (payload !== "on" || stats === undefined || stats.stale || stats.cycle?.phase !== "live") {
    return null;
  }
  return "Live";
}

/**
 * One sentence under the fault-reason chip.
 *
 * Shown only while the payload is `fault`. Dropout, short, and
 * undercurrent also need a stored cycle. A stale cycle still explains
 * those faults. No-power and power-lost name the hold rail and do not
 * need a cycle. A decimal reason has no sentence.
 *
 * @param payload - Reported solenoid word.
 * @param reason - Firmware reason word, or null.
 * @param stats - Latest sample, when one is stored.
 * @returns The sentence, or null when this fault has nothing to add.
 */
export function solenoidFaultSentence(
  payload: string | undefined,
  reason: string | null | undefined,
  stats: SolenoidStats | undefined,
): string | null {
  if (payload !== "fault" || reason == null) {
    return null;
  }
  if (reason === "no-power") {
    return "The hold rail did not become good.";
  }
  if (reason === "power-lost") {
    return "The hold rail was good, then dropped.";
  }
  if (stats?.cycle === undefined) {
    return null;
  }
  if (reason === "dropout") {
    return "The plunger fell.";
  }
  if (reason === "short") {
    return `Drop peak ${milliampsText(stats.cycle.average_drop_milliamps)}.`;
  }
  if (reason === "undercurrent") {
    return `Average hold ${milliampsText(stats.cycle.average_hold_milliamps)}.`;
  }
  return null;
}

/**
 * Readings for the parts that have arrived.
 *
 * Quiet minimum, quiet maximum, and the drop peak stay off this list.
 * The fault sentence still reads the drop peak.
 *
 * @param stats - Latest sample.
 * @returns This hold and lifetime, omitting a part that is absent.
 */
export function solenoidStatGroups(stats: SolenoidStats): SolenoidStatGroup[] {
  const groups: SolenoidStatGroup[] = [];
  if (stats.cycle !== undefined) {
    groups.push({
      title: "This hold",
      rows: [
        { label: "Phase", value: phaseText(stats.cycle.phase) },
        { label: "Hold current", value: milliampsText(stats.cycle.average_hold_milliamps) },
        { label: "Ripple", value: milliampsText(stats.cycle.average_ripple_milliamps) },
        { label: "Falls", value: String(stats.cycle.falls) },
        { label: "Seconds", value: durationText(stats.cycle.seconds) },
      ],
    });
  }
  if (stats.totals !== undefined) {
    groups.push({
      title: "Lifetime",
      rows: [
        { label: "Holds", value: String(stats.totals.holds) },
        { label: "Time held", value: hoursText(stats.totals.seconds) },
        { label: "Falls", value: String(stats.totals.falls) },
        { label: "Average hold", value: milliampsText(stats.totals.average_hold_milliamps) },
        { label: "Average drop", value: milliampsText(stats.totals.average_drop_milliamps) },
      ],
    });
  }
  return groups;
}

/**
 * End of a phone zone row.
 *
 * Fault stays Fault. A fresh live cycle changes an `on` zone to Live
 * with the hold current. Disconnected and unavailable keep their words.
 * A missing channel is an em dash.
 *
 * @param payload - Reported solenoid word, or null when the zone has no channel.
 * @param stats - Latest sample, when one is stored.
 * @returns `Fault`, `Live` with the hold current, `On`, `Off`, `Disconnected`, `Unavailable`, or an em dash.
 */
export function phoneZoneEnd(payload: string | null, stats: SolenoidStats | undefined): string {
  if (payload === null) {
    return "—";
  }
  if (payload === "fault") {
    return "Fault";
  }
  if (payload === "disconnected") {
    return "Disconnected";
  }
  if (payload === "unavailable") {
    return "Unavailable";
  }
  if (
    payload === "on" &&
    stats !== undefined &&
    !stats.stale &&
    stats.cycle?.phase === "live"
  ) {
    return `Live · ${milliampsText(stats.cycle.average_hold_milliamps)}`;
  }
  if (payload === "on") {
    return "On";
  }
  return "Off";
}

/**
 * The cycle phase as a short word.
 *
 * @param phase - `none`, `live`, or `closed`.
 * @returns `None`, `Live`, or `Closed`.
 */
function phaseText(phase: SolenoidPhase): string {
  if (phase === "live") {
    return "Live";
  }
  if (phase === "closed") {
    return "Closed";
  }
  return "None";
}
