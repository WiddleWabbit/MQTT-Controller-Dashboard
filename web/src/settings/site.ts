import type { SiteSettings } from "../schedules/form";

/** Pump repeats the operator may store. All of them are under the 3 minute cutoff. */
export const PUMP_REPEAT_SECONDS = [15, 30, 60, 120] as const;

/** Solenoid repeats the operator may store. All of them are under the 15 minute cutoff. */
export const SOLENOID_REPEAT_SECONDS = [30, 60, 120, 300, 600] as const;

/** Override limits the operator may store. Null, sent as an omitted wait, means never. */
export const OVERRIDE_SECONDS = [900, 1800, 3600, 7200, 14400, 28800, 86400] as const;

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
  return {
    timezone,
    latitude,
    longitude,
    pump_repeat_seconds: input.pumpRepeatSeconds,
    pump_repeat_off: input.pumpRepeatOff,
    solenoid_repeat_seconds: input.solenoidRepeatSeconds,
    solenoid_repeat_off: input.solenoidRepeatOff,
    override_seconds: input.overrideSeconds,
  };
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
 * Report whether a number is one of the allowed choices.
 *
 * @param value - The form value.
 * @param allowed - The listed seconds.
 * @returns True when the value is in the list.
 */
function listed(value: number, allowed: readonly number[]): boolean {
  return allowed.includes(value);
}
