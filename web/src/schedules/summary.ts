import type { SceneObject } from "../yard/types";
import { WEEKDAY_LABELS, anchorOf, clockFromMinute, sunOffsetLabel } from "./form";

/**
 * Join weekday numbers as names. Unknown numbers are skipped.
 *
 * @param days - Weekday numbers, Monday = 0.
 * @returns A comma-separated list, or "no days".
 */
export function dayNames(days: readonly number[]): string {
  const labels = days.filter((day) => day >= 0 && day < WEEKDAY_LABELS.length).map((day) => WEEKDAY_LABELS[day]);
  return labels.length === 0 ? "no days" : labels.join(", ");
}

/**
 * Name the objects a schedule stores, falling back to the id.
 *
 * @param ids - Object ids.
 * @param objects - Yard objects.
 * @returns A comma-separated list.
 */
export function objectNames(ids: readonly string[], objects: readonly SceneObject[]): string {
  if (ids.length === 0) {
    return "none";
  }
  return ids.map((id) => objects.find((object) => object.id === id)?.name ?? id).join(", ");
}

/**
 * Show a duration in minutes when it divides evenly.
 *
 * @param durationSeconds - Stored duration.
 * @returns A short label.
 */
export function durationLabel(durationSeconds: number): string {
  if (durationSeconds % 60 === 0) {
    return `${durationSeconds / 60} min`;
  }
  return `${durationSeconds} s`;
}

/**
 * The days, clock, and duration sentence shared by the page and the bar.
 *
 * @param days - Weekday numbers, Monday = 0.
 * @param startMinute - Minutes from midnight. Used for a clock schedule.
 * @param durationSeconds - Stored duration.
 * @param anchor - `clock`, `sunrise`, or `sunset`. Omitted is a clock time.
 * @param sunOffsetMinutes - Signed minutes added to the sun event.
 * @returns For example `Monday, Wednesday at 06:00 for 15 min`.
 */
export function scheduleWhen(
  days: readonly number[],
  startMinute: number,
  durationSeconds: number,
  anchor?: string,
  sunOffsetMinutes?: number,
): string {
  const length = durationLabel(durationSeconds);
  const chosen = anchorOf(anchor);
  if (chosen === "sunrise" || chosen === "sunset") {
    return `${dayNames(days)} ${sunOffsetLabel(chosen, sunOffsetMinutes ?? 0)} for ${length}`;
  }
  return `${dayNames(days)} at ${clockFromMinute(startMinute)} for ${length}`;
}
