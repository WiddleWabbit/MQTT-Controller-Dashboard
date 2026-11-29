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

/** How far a schedule looks at stored daily rain. `off` waters anyway. */
export const RAIN_WINDOWS = ["off", "day", "three_days", "week"] as const;

/** One rain window the schedule wire accepts. */
export type RainWindow = (typeof RAIN_WINDOWS)[number];

/** Where a schedule takes its start. `clock` uses the saved minute. */
export const ANCHORS = ["clock", "sunrise", "sunset"] as const;

/** One start anchor the schedule wire accepts. */
export type SunAnchor = (typeof ANCHORS)[number];

/** Labels for the start select, in wire order. */
export const ANCHOR_LABELS: Record<SunAnchor, string> = {
  clock: "Clock",
  sunrise: "Sunrise",
  sunset: "Sunset",
};

/** Which side of the sun event an offset sits on. */
export type SunSide = "before" | "after";

/** Labels for the rain select, in wire order. */
export const RAIN_WINDOW_LABELS: Record<RainWindow, string> = {
  off: "Water anyway",
  day: "That day",
  three_days: "Three days",
  week: "Week ahead",
};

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
  /** Omitted by an older fixture. The page treats that as water anyway. */
  rain_window?: string;
  /** Omitted by an older fixture. The page treats that as a clock time. */
  anchor?: string;
  /** Minutes added to sunrise or sunset. Negative is before the event. */
  sun_offset_minutes?: number;
  /**
   * Local start minute for each weekday of the current site week, Monday first.
   * Null when that column has no start.
   */
  day_starts?: (number | null)[] | null;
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
  rain_window: RainWindow;
  anchor: SunAnchor;
  sun_offset_minutes: number;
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
 * @param input.rainWindow - How far the schedule looks at stored rain. Omitted waters anyway.
 * @param input.anchor - `clock`, `sunrise`, or `sunset`. Omitted is a clock time.
 * @param input.sunOffsetMinutes - Minutes added to the sun event. Negative is before it.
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
  rainWindow?: RainWindow;
  anchor?: SunAnchor;
  sunOffsetMinutes?: number;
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
    rain_window: input.rainWindow ?? "off",
    anchor: input.anchor ?? "clock",
    sun_offset_minutes: input.sunOffsetMinutes ?? 0,
  };
}

/**
 * Read a start anchor from the wire.
 *
 * @param value - Stored token, or missing.
 * @returns `clock` when the token is missing or unknown.
 */
export function anchorOf(value: string | undefined): SunAnchor {
  if (value === "sunrise" || value === "sunset") {
    return value;
  }
  return "clock";
}

/**
 * Split a signed sun offset into a minute count and a side.
 *
 * @param offset - Minutes added to the event. Negative is before it.
 * @returns A count from 0 through 360 and `before` or `after`. Zero is `before`.
 */
export function sunParts(offset: number): { minutes: number; side: SunSide } {
  if (offset < 0) {
    return { minutes: Math.min(360, -offset), side: "before" };
  }
  return { minutes: Math.min(360, offset), side: "after" };
}

/**
 * Combine a minute count and a side into the signed wire offset.
 *
 * @param minutes - Whole minutes from 0 through 360.
 * @param side - `before` stores a negative offset. `after` stores a positive one.
 * @returns The signed offset. Zero stays zero.
 */
export function signedSunOffset(minutes: number, side: SunSide): number {
  if (minutes === 0 || side === "after") {
    return minutes;
  }
  return -minutes;
}

/**
 * Say when a sun schedule starts.
 *
 * @param anchor - `sunrise` or `sunset`.
 * @param offset - Signed minutes. Zero is at the event.
 * @returns For example `30 minutes before sunrise`.
 */
export function sunOffsetLabel(anchor: "sunrise" | "sunset", offset: number): string {
  if (offset === 0) {
    return `at ${anchor}`;
  }
  const minutes = Math.abs(offset);
  const unit = minutes === 1 ? "minute" : "minutes";
  const side = offset < 0 ? "before" : "after";
  return `${minutes} ${unit} ${side} ${anchor}`;
}

/**
 * Read a rain window from the wire.
 *
 * @param value - Stored token, or missing.
 * @returns One of the four windows. Anything else waters anyway.
 */
export function rainWindowOf(value: string | undefined): RainWindow {
  if (value === "day" || value === "three_days" || value === "week") {
    return value;
  }
  return "off";
}

/**
 * Sentence for the selected rain window and the site rainfall minimum.
 *
 * @param window - Stored choice.
 * @param minimumMm - Millimetres a day must reach before it counts as wet.
 * @returns The sentence shown beside the schedule.
 */
export function rainWindowLabel(window: string | undefined, minimumMm: number): string {
  const amount = `${minimumMm} mm`;
  if (window === "day") {
    return `Skips when that day has ${amount} or more.`;
  }
  if (window === "three_days") {
    return `Skips when the day before, that day, or the day after has ${amount} or more.`;
  }
  if (window === "week") {
    return `Skips when any of the next 7 days has ${amount} or more.`;
  }
  return "Waters even when rain is forecast.";
}

/**
 * Say why a schedule form cannot be saved.
 *
 * @param input - The fields the operator can see.
 * @param input.name - Schedule name.
 * @param input.days - Seven booleans, Monday at index 0.
 * @param input.start - Clock text.
 * @param input.duration - Duration text, in minutes.
 * @param input.zoneIds - Chosen zone ids.
 * @param input.pumpId - Chosen pump id.
 * @param input.anchor - Start anchor. Omitted is a clock time.
 * @param input.sunMinutes - Minute count for a sun anchor.
 * @returns An empty string when the form can be saved.
 */
export function scheduleFormError(input: {
  name: string;
  days: readonly boolean[];
  start: string;
  duration: string;
  zoneIds: readonly string[];
  pumpId: string;
  anchor?: SunAnchor;
  sunMinutes?: string;
}): string {
  const durationMinutes = Number(input.duration);
  if (input.name.trim() === "") {
    return "Give the schedule a name.";
  }
  if (!input.days.some(Boolean)) {
    return "Choose at least one day.";
  }
  if (input.anchor === "sunrise" || input.anchor === "sunset") {
    const sunMinutes = Number(input.sunMinutes);
    if (!Number.isInteger(sunMinutes) || sunMinutes < 0 || sunMinutes > 360) {
      return "Offset is 0 to 360 minutes.";
    }
  } else if (minuteFromClock(input.start) === null) {
    return "Choose a start time.";
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 240) {
    return "Duration is 1 to 240 minutes.";
  }
  if (input.zoneIds.length === 0 || input.pumpId === "") {
    return "Choose at least one zone and a pump.";
  }
  return "";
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
