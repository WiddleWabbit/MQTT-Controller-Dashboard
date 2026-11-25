import type { SiteSettings } from "../schedules/form";

/** Pump repeats the operator may store. All of them are under the 3 minute cutoff. */
export const PUMP_REPEAT_SECONDS = [15, 30, 60, 120] as const;

/** Solenoid repeats the operator may store. All of them are under the 15 minute cutoff. */
export const SOLENOID_REPEAT_SECONDS = [30, 60, 120, 300, 600] as const;

/** Override limits the operator may store. Null, sent as an omitted wait, means never. */
export const OVERRIDE_SECONDS = [900, 1800, 3600, 7200, 14400, 28800, 86400] as const;

/** Forecast intervals the operator may store, in hours. */
export const WEATHER_INTERVAL_HOURS = [6, 12, 24] as const;

/** Largest rain minimum the operator may store, in millimetres. */
export const WEATHER_RAIN_MM_MAX = 50;

/** Whole years of readings and runs the operator may keep. */
export const HISTORY_YEARS = Array.from({ length: 20 }, (_, index) => index + 1);

/** Whole weeks of MQTT messages the operator may keep. */
export const MQTT_WEEKS = Array.from({ length: 52 }, (_, index) => index + 1);

/** Time zones the Settings page offers. The id is the IANA name. */
export const TIME_ZONES = [
  { id: "UTC", label: "UTC" },
  { id: "Australia/Perth", label: "Perth" },
  { id: "Australia/Eucla", label: "Eucla" },
  { id: "Australia/Darwin", label: "Darwin" },
  { id: "Australia/Adelaide", label: "Adelaide" },
  { id: "Australia/Broken_Hill", label: "Broken Hill" },
  { id: "Australia/Brisbane", label: "Brisbane" },
  { id: "Australia/Lindeman", label: "Lindeman" },
  { id: "Australia/Sydney", label: "Sydney" },
  { id: "Australia/Melbourne", label: "Melbourne" },
  { id: "Australia/Hobart", label: "Hobart" },
  { id: "Australia/Lord_Howe", label: "Lord Howe" },
] as const;

/**
 * Zones offered on the Settings page.
 *
 * UTC comes first, then the Australian civil zones from west to east.
 * A stored name outside that list is one extra option, so it can be saved again.
 *
 * @param stored - The saved IANA name.
 * @returns The options, with the stored name appended when it is not already listed.
 */
export function timezoneChoices(stored: string): { id: string; label: string }[] {
  const choices = TIME_ZONES.map((zone) => ({ id: zone.id, label: zone.label }));
  if (stored.trim() === "" || choices.some((zone) => zone.id === stored)) {
    return choices;
  }
  return [...choices, { id: stored, label: stored }];
}

/**
 * Place name for a stored time zone.
 *
 * @param id - IANA name.
 * @returns The list label, or the name itself when it is not in the list.
 */
export function timezoneLabel(id: string): string {
  return TIME_ZONES.find((zone) => zone.id === id)?.label ?? id;
}

/** Body sent to `PUT /api/site`. */
export type SiteRequest = SiteSettings;

/**
 * Build a site write from the settings form.
 *
 * Both coordinate fields empty stores null. One filled field is rejected.
 * Latitude is -90 to 90 and longitude is -180 to 180, inclusive. The
 * command fields have to be one of the listed choices.
 *
 * @param input - Form text and the selected command settings.
 * @param input.timezone - IANA name. The server checks the name.
 * @param input.latitude - Degrees, or blank.
 * @param input.longitude - Degrees, or blank.
 * @param input.pumpRepeatSeconds - Pump repeat, in seconds.
 * @param input.pumpRepeatOff - True keeps repeating a pump that is off.
 * @param input.solenoidRepeatSeconds - Solenoid repeat, in seconds.
 * @param input.solenoidRepeatOff - True keeps repeating an all-off mask.
 * @param input.overrideSeconds - Override limit, or null to keep it.
 * @param input.weatherShown - True draws the current hour on the yard.
 * @param input.weatherFetch - True requests a new forecast on the interval.
 * @param input.weatherIntervalHours - 6, 12, or 24.
 * @param input.weatherRain - Millimetres typed for the yard rain minimum.
 * @param input.historyYears - Whole years of readings and runs to keep.
 * @param input.mqttWeeks - Whole weeks of MQTT messages to keep.
 * @returns The JSON body, or an error the form can show.
 */
export function siteRequest(input: {
  timezone: string;
  latitude: string;
  longitude: string;
  pumpRepeatSeconds: number;
  pumpRepeatOff: boolean;
  solenoidRepeatSeconds: number;
  solenoidRepeatOff: boolean;
  overrideSeconds: number | null;
  weatherShown: boolean;
  weatherFetch: boolean;
  weatherIntervalHours: number;
  weatherRain: string;
  historyYears: number;
  mqttWeeks: number;
}): SiteRequest | { error: string } {
  const timezone = input.timezone.trim();
  if (timezone === "") {
    return { error: "Enter a time zone, such as Australia/Sydney." };
  }
  const latitudeText = input.latitude.trim();
  const longitudeText = input.longitude.trim();
  let latitude: number | null = null;
  let longitude: number | null = null;
  if (latitudeText !== "" || longitudeText !== "") {
    if (latitudeText === "" || longitudeText === "") {
      return { error: "Set both latitude and longitude, or leave both empty." };
    }
    latitude = Number(latitudeText);
    longitude = Number(longitudeText);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return { error: "Latitude must be from -90 to 90." };
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return { error: "Longitude must be from -180 to 180." };
    }
  }
  if (!listed(input.pumpRepeatSeconds, PUMP_REPEAT_SECONDS)) {
    return { error: "Choose how often pump commands repeat." };
  }
  if (!listed(input.solenoidRepeatSeconds, SOLENOID_REPEAT_SECONDS)) {
    return { error: "Choose how often solenoid commands repeat." };
  }
  if (input.overrideSeconds !== null && !listed(input.overrideSeconds, OVERRIDE_SECONDS)) {
    return { error: "Choose how long an override lasts." };
  }
  if (!listed(input.weatherIntervalHours, WEATHER_INTERVAL_HOURS)) {
    return { error: "Choose how often the forecast is fetched." };
  }
  const weatherRain = rainMillimetres(input.weatherRain);
  if (typeof weatherRain !== "number") {
    return weatherRain;
  }
  if (!listed(input.historyYears, HISTORY_YEARS)) {
    return { error: "Choose how many years of history to keep." };
  }
  if (!listed(input.mqttWeeks, MQTT_WEEKS)) {
    return { error: "Choose how many weeks of messages to keep." };
  }
  return {
    timezone,
    latitude,
    longitude,
    pump_repeat_seconds: input.pumpRepeatSeconds,
    pump_repeat_off: input.pumpRepeatOff,
    solenoid_repeat_seconds: input.solenoidRepeatSeconds,
    solenoid_repeat_off: input.solenoidRepeatOff,
    override_seconds: input.overrideSeconds,
    weather_shown: input.weatherShown,
    weather_fetch: input.weatherFetch,
    weather_interval_hours: input.weatherIntervalHours,
    weather_rain_mm: weatherRain,
    history_years: input.historyYears,
    mqtt_retention_weeks: input.mqttWeeks,
  };
}

/**
 * Read the yard rain minimum from the form.
 *
 * @param text - The typed millimetres.
 * @returns The number, or an error the form can show.
 */
function rainMillimetres(text: string): number | { error: string } {
  const trimmed = text.trim();
  if (trimmed === "") {
    return { error: "Enter how much rain shows on the yard." };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > WEATHER_RAIN_MM_MAX) {
    return { error: "Rain must be from 0 to 50 mm." };
  }
  return value;
}

/**
 * Label the yard rain minimum.
 *
 * @param millimetres - The stored minimum.
 * @returns The read-only sentence, such as `0.5 mm`.
 */
export function rainMinimumLabel(millimetres: number): string {
  if (!Number.isFinite(millimetres)) {
    return "0.5 mm";
  }
  return `${millimetres} mm`;
}

/**
 * Label one repeat interval.
 *
 * @param seconds - The stored interval.
 * @returns The sentence used in the select.
 */
export function repeatLabel(seconds: number): string {
  if (seconds < 60) {
    return `Every ${seconds} seconds`;
  }
  if (seconds === 60) {
    return "Every minute";
  }
  return `Every ${seconds / 60} minutes`;
}

/**
 * Label one override limit.
 *
 * @param seconds - The stored limit, or null when an override is kept.
 * @returns The sentence used in the select.
 */
export function overrideLabel(seconds: number | null): string {
  if (seconds === null) {
    return "Never";
  }
  if (seconds === 3600) {
    return "1 hour";
  }
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  return `${seconds / 60} minutes`;
}

/**
 * Label one forecast interval.
 *
 * @param hours - The stored interval.
 * @returns The button label.
 */
/**
 * Label how long readings and runs are kept.
 *
 * @param years - The stored number of years.
 * @returns `1 year` or `5 years`.
 */
export function historyLabel(years: number): string {
  return years === 1 ? "1 year" : `${years} years`;
}

/**
 * Label how long MQTT messages are kept.
 *
 * @param weeks - The stored number of weeks.
 * @returns `1 week` or `2 weeks`.
 */
export function messageLabel(weeks: number): string {
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}

export function weatherIntervalLabel(hours: number): string {
  if (hours === 24) {
    return "1 day";
  }
  return `${hours} hours`;
}

/**
 * Label when the stored forecast was accepted.
 *
 * @param iso - ISO instant from the site document, or null.
 * @param timeZone - IANA name used to show the clock time.
 * @returns A date and time in that zone, or `Not fetched yet`.
 */
export function fetchedLabel(iso: string | null | undefined, timeZone: string): string {
  if (iso == null || iso === "") {
    return "Not fetched yet";
  }
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) {
    return "Not fetched yet";
  }
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-AU", {
      timeZone,
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(instant);
  } catch {
    return "Not fetched yet";
  }
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  const day = value("day");
  const month = value("month");
  const year = value("year");
  const hour = value("hour");
  const minute = value("minute");
  if (day === "" || month === "" || year === "" || hour === "" || minute === "") {
    return "Not fetched yet";
  }
  return `${day} ${month} ${year}, ${hour}:${minute}`;
}

/**
 * Label the last failed forecast attempt.
 *
 * @param iso - ISO instant of the attempt, or null.
 * @param timeZone - IANA name used to show the clock time.
 * @param reason - Short sentence from the attempt, or null when it succeeded.
 * @returns The Weather tab sentence, or null when there is no failure.
 */
export function failureLabel(
  iso: string | null | undefined,
  timeZone: string,
  reason: string | null | undefined,
): string | null {
  if (reason == null || reason === "") {
    return null;
  }
  const when = fetchedLabel(iso, timeZone);
  if (when === "Not fetched yet") {
    return `Last attempt failed. ${reason}`;
  }
  return `Last attempt failed ${when}. ${reason}`;
}

/**
 * Report whether a number is one of the allowed choices.
 *
 * @param value - The form value.
 * @param allowed - The listed seconds.
 * @returns True when the value is in the list.
 */
function listed(value: number, allowed: readonly number[]): boolean {
  return allowed.includes(value);
}
