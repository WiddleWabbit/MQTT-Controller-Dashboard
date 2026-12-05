import { phonePumpEnd, phonePumpLine } from "../live/pumpStats";
import { isSolenoidStats, phoneZoneEnd } from "../live/solenoidStats";
import type { PumpStats, ReportedChannel } from "../live/types";
import { nextRun, onNowRuns, type LaterRun, type OnNowRun } from "../schedules/agenda";
import { minuteInTimeZone, weekdayInTimeZone } from "../schedules/board";
import { WEEKDAY_LABELS, clockFromMinute, type ScheduleRow } from "../schedules/form";
import type { BindingItem, SceneObject } from "../yard/types";
import { orderedOfType } from "../yard/walk";

/** One tank row. Percent follows the tank page. */
export interface PhoneTank {
  id: string;
  name: string;
  litres: number | null;
  capacity: number | null;
  percent: number | null;
}

/** One pump row. */
export interface PhonePump {
  id: string;
  name: string;
  on: boolean;
  /** Source tank names, in name order. Empty when the pump lists none. */
  sources: string;
  /** Row end. Fault, Held, and Running come from the live sample. */
  end: string;
}

/** One zone row. */
export interface PhoneZone {
  id: string;
  name: string;
  on: boolean;
  /** Fault, Live with the hold current, On, Off, Disconnected, Unavailable, or an em dash. */
  end: string;
}

/** The Rows home. */
export interface PhoneHomeModel {
  clockLabel: string;
  onNow: OnNowRun[];
  later: LaterRun | null;
  pumpsOn: { id: string; name: string; line: string }[];
  tanks: PhoneTank[];
  pumps: PhonePump[];
  zones: PhoneZone[];
}

/** What the Rows home needs from the yard and the live snapshot. */
export interface PhoneHomeInput {
  objects: readonly SceneObject[];
  bindings: readonly BindingItem[];
  reported: readonly ReportedChannel[];
  levels: readonly { object_id: string; litres: number | null }[];
  schedules: readonly ScheduleRow[];
  now: Date;
  timeZone: string;
}

/**
 * Percent full, using the tank page's rounding.
 *
 * @param litres - Live litres, or null when there is no reading.
 * @param capacity - Stored capacity. Missing or not positive leaves the percent unset.
 * @returns The nearest percent, or null.
 */
function tankPercent(litres: number | null, capacity: number | null | undefined): number | null {
  if (litres === null || capacity === null || capacity === undefined || capacity <= 0) {
    return null;
  }
  return Math.round((litres / capacity) * 100);
}

/**
 * Reported channel for a linked tank, zone, or pump.
 *
 * A pump matches its slot. A zone or a tank also matches the channel.
 * This is the same match the object page uses.
 *
 * @param object - Yard block.
 * @param binding - Its link, when it has one.
 * @param reported - Live channels.
 * @returns The channel, or undefined when nothing matches.
 */
function reportedChannel(
  object: SceneObject,
  binding: BindingItem | undefined,
  reported: readonly ReportedChannel[],
): ReportedChannel | undefined {
  if (binding === undefined || binding.slot === null) {
    return undefined;
  }
  if (object.type !== "zone" && object.type !== "pump" && object.type !== "tank") {
    return undefined;
  }
  const kind = object.type === "zone" ? "solenoid" : object.type === "pump" ? "pump" : "sensor";
  return reported.find((item) => {
    if (item.prefix !== binding.prefix || item.slot !== binding.slot || item.kind !== kind) {
      return false;
    }
    if (kind === "pump") {
      return true;
    }
    return item.channel === binding.channel;
  });
}

/**
 * Pump sample on a channel, when the row is a pump.
 *
 * @param row - Live channel, or undefined.
 * @returns The pump sample, or undefined for a solenoid sample or a missing row.
 */
function pumpSample(row: ReportedChannel | undefined): PumpStats | undefined {
  if (row?.stats === undefined || isSolenoidStats(row.stats)) {
    return undefined;
  }
  return row.stats;
}

/**
 * Build the Rows home from the yard and the schedules.
 *
 * Tanks, pumps, and zones stay in name order. A tank percent uses the
 * tank page's rounding. On now and Later come from the schedule clock.
 *
 * @param input - Layout, links, live rows, and the site clock.
 * @returns The home model. Clock text is empty when the time zone cannot be read.
 */
export function phoneHome(input: PhoneHomeInput): PhoneHomeModel {
  const weekday = weekdayInTimeZone(input.now, input.timeZone);
  const minute = minuteInTimeZone(input.now, input.timeZone);
  const tanks = orderedOfType([...input.objects], "tank");
  const pumps = orderedOfType([...input.objects], "pump");
  const zones = orderedOfType([...input.objects], "zone");
  const bindingFor = (id: string) => input.bindings.find((item) => item.object_id === id);
  const pumpRows = pumps.map((object) => {
    const row = reportedChannel(object, bindingFor(object.id), input.reported);
    const payload = row?.payload ?? null;
    const names = tanks
      .filter((tank) => (object.source_tank_ids ?? []).includes(tank.id))
      .map((tank) => tank.name);
    return {
      id: object.id,
      name: object.name,
      on: payload === "on",
      sources: names.join(", "),
      end: phonePumpEnd(payload, pumpSample(row)),
      line: phonePumpLine(object.name, payload, pumpSample(row)),
    };
  });
  return {
    clockLabel: weekday === null || minute === null ? "" : `${WEEKDAY_LABELS[weekday]} ${clockFromMinute(minute)}`,
    onNow: onNowRuns(input.schedules, input.now, input.timeZone),
    later: nextRun(input.schedules, input.now, input.timeZone),
    pumpsOn: pumpRows.filter((pump) => pump.on).map((pump) => ({ id: pump.id, name: pump.name, line: pump.line })),
    tanks: tanks.map((object) => {
      const level = input.levels.find((item) => item.object_id === object.id);
      const litres = level?.litres ?? null;
      const capacity = object.capacity_litres ?? null;
      return { id: object.id, name: object.name, litres, capacity, percent: tankPercent(litres, capacity) };
    }),
    pumps: pumpRows.map((pump) => ({
      id: pump.id,
      name: pump.name,
      on: pump.on,
      sources: pump.sources,
      end: pump.end,
    })),
    zones: zones.map((object) => {
      const row = reportedChannel(object, bindingFor(object.id), input.reported);
      const payload = row?.payload ?? null;
      const stats = row?.stats !== undefined && isSolenoidStats(row.stats) ? row.stats : undefined;
      return { id: object.id, name: object.name, on: payload === "on", end: phoneZoneEnd(payload, stats) };
    }),
  };
}
