import type { ScheduleColour } from "./colours";

/** Weekday labels. Index 0 is Monday, matching the schedule wire format. */
export const WEEKDAY_LABELS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** One schedule as `GET /api/schedules` returns it. */
export interface ScheduleRow {
  id: string;
  name: string;
  enabled: boolean;
  days: number[];
  start_minute: number;
  duration_seconds: number;
  zone_ids: string[];
  pump_id: string;
  /** Palette token. An unknown value paints as royal. */
  colour: string;
  phase: string;
  next_edge: string | null;
}

/** Site timezone, coordinates, and command settings. Both coordinates are null, or both are set. */
export interface SiteSettings {
  timezone: string;
  latitude: number | null;
  longitude: number | null;
  /** How often a pump command is sent again, in seconds. */
  pump_repeat_seconds: number;
  /** False sends a pump off once and then leaves that pump quiet. */
  pump_repeat_off: boolean;
  /** How often a solenoid mask is sent again, in seconds. */
  solenoid_repeat_seconds: number;
  /** False sends an all-off mask once and then leaves that module quiet. */
  solenoid_repeat_off: boolean;
  /** Seconds before a manual override clears. Null keeps it until it is released. */
  override_seconds: number | null;
  /** When true, the yard uses the current forecast hour. */
  weather_shown: boolean;
  /** When true, the forecast is fetched on the interval. */
  weather_fetch: boolean;
  /** Hours between accepted forecasts. 6, 12, or 24. */
  weather_interval_hours: number;
  /** Millimetres the current hour needs before the yard draws rain or storm. */
  weather_rain_mm: number;
  /** Whole years of readings and runs to keep, from 1 to 20. */
  history_years: number;
  /** Whole weeks of MQTT messages to keep, from 1 to 52. */
  mqtt_retention_weeks: number;
  /** When the forecast was last accepted. Null until the first reading. */
  weather_fetched_at?: string | null;
  /** When the last forecast attempt failed. Null after a reading is accepted. */
  weather_failed_at?: string | null;
  /** Short reason for that attempt. Null when the last attempt succeeded. */
  weather_failure?: string | null;
}

/** Household defaults until bootstrap returns the stored site. */
export const DEFAULT_SITE: SiteSettings = {
  timezone: "UTC",
  latitude: null,
  longitude: null,
  pump_repeat_seconds: 60,
  pump_repeat_off: true,
  solenoid_repeat_seconds: 60,
  solenoid_repeat_off: true,
  override_seconds: 7200,
  weather_shown: true,
  weather_fetch: true,
  weather_interval_hours: 6,
  weather_rain_mm: 0.5,
  history_years: 5,
  mqtt_retention_weeks: 2,
  weather_fetched_at: null,
  weather_failed_at: null,
  weather_failure: null,
};

/** Body sent to `POST /api/schedules` and `PUT /api/schedules/{id}`. */
export interface ScheduleRequest {
  name: string;
  enabled: boolean;
  days: number[];
  start_minute: number;
  duration_seconds: number;
  zone_ids: string[];
  pump_id: string;
  colour: ScheduleColour;
}

/**
 * Build a schedule write from the form.
 *
 * `days` is seven booleans, Monday first. Checked boxes become weekday
 * numbers. Duration is minutes on the form and seconds on the wire.
 *
 * @param input - Form values.
 * @param input.name - Schedule name.
 * @param input.enabled - Whether the schedule may run.
 * @param input.days - Seven booleans, Monday at index 0.
 * @param input.startMinute - Local start, minutes after midnight.
 * @param input.durationMinutes - Length of the run, 1 to 240.
 * @param input.zoneIds - Zone object ids.
 * @param input.pumpId - Pump object id.
 * @param input.colour - Palette token chosen in the form.
 * @returns The JSON body. `days` uses Monday = 0.
 */
export function scheduleRequest(input: {
  name: string;
  enabled: boolean;
  days: readonly boolean[];
  startMinute: number;
  durationMinutes: number;
  zoneIds: readonly string[];
  pumpId: string;
  colour: ScheduleColour;
}): ScheduleRequest {
  const days: number[] = [];
  const count = Math.min(input.days.length, WEEKDAY_LABELS.length);
  for (let index = 0; index < count; index += 1) {
    if (input.days[index]) {
      days.push(index);
    }
  }
  return {
    name: input.name,
    enabled: input.enabled,
    days,
    start_minute: input.startMinute,
    duration_seconds: input.durationMinutes * 60,
    zone_ids: [...input.zoneIds],
    pump_id: input.pumpId,
    colour: input.colour,
  };
}

/**
 * Format a start minute as `HH:MM`.
 *
 * @param minute - Minutes after local midnight, `0..1439`.
 * @returns A 24-hour clock string.
 */
export function clockFromMinute(minute: number): string {
  const hours = Math.floor(minute / 60);
  const rest = minute % 60;
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

/**
 * Read a `HH:MM` clock as minutes after midnight.
 *
 * @param value - Clock text from a time input.
 * @returns The minute, or null when the text is not a clock time.
 */
export function minuteFromClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (match === null) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}
