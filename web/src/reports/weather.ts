import { fetchedLabel } from "../settings/site";

/** One hour from `GET /api/weather`. */
export interface WeatherHour {
  time: string;
  grade: string | null;
  temperature_c: number | null;
  precipitation_mm: number | null;
}

/** One day from `GET /api/weather`. */
export interface WeatherDay {
  date: string;
  grade: string | null;
  temperature_min_c: number | null;
  temperature_max_c: number | null;
  precipitation_mm: number | null;
}

/** `GET /api/weather`. Temperatures and millimetres are already rounded. */
export interface WeatherBody {
  timezone: string;
  fetched_at: string | null;
  reason: "no_place" | "no_forecast" | null;
  now: {
    grade: string;
    temperature_c: number | null;
    precipitation_mm: number | null;
  } | null;
  today: WeatherDay | null;
  hours: WeatherHour[];
  days: WeatherDay[];
  rain_ahead_mm: number | null;
  coming_rain_mm: number | null;
  hour_rain_mm: number | null;
}

/** Which forecast chart is open. Today is the hourly chart. */
export type WeatherChart = "today" | "days";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const LABELLED_HOURS = new Set(["00:00", "06:00", "12:00", "18:00"]);

/** Shown when today has no stored hours. */
export const NO_HOURS = "No hours for today.";

/** Shown when the forecast has no day after today. */
export const NO_DAYS = "No further days in this forecast.";

/**
 * Name a yard grade.
 *
 * @param grade - Grade from the forecast, or null when the code is missing.
 * @returns Clear, Cloud, Fog, Rain, Storm, or an em dash.
 */
export function gradeLabel(grade: string | null | undefined): string {
  if (grade === "clear") {
    return "Clear";
  }
  if (grade === "cloud") {
    return "Cloud";
  }
  if (grade === "fog") {
    return "Fog";
  }
  if (grade === "rain") {
    return "Rain";
  }
  if (grade === "storm") {
    return "Storm";
  }
  return "—";
}

/**
 * Format a temperature.
 *
 * @param value - Celsius, or null when it was never supplied.
 * @returns `16.2°C`, or an em dash.
 */
export function temperatureText(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return `${oneDecimal(value)}°C`;
}

/**
 * Format a rainfall reading.
 *
 * @param value - Millimetres, or null when it was never supplied.
 * @returns `6.2 mm`, or an em dash. Zero stays `0.0 mm`.
 */
export function rainText(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return `${oneDecimal(value)} mm`;
}

/**
 * Format today's low and high.
 *
 * @param maximum - Daily high. Null was never supplied.
 * @param minimum - Daily low. Null was never supplied.
 * @returns `12.0°C / 18.4°C`, or an em dash when both are missing.
 */
export function rangeText(maximum: number | null, minimum: number | null): string {
  if (maximum === null && minimum === null) {
    return "—";
  }
  return `${temperatureText(minimum)} / ${temperatureText(maximum)}`;
}

/**
 * Format one forecast day.
 *
 * @param iso - `YYYY-MM-DD`.
 * @returns `Sat 7 Nov`. An unreadable date is returned as given.
 */
export function forecastDayLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match === null) {
    return iso;
  }
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(Number(match[1]), month - 1, day));
  const weekday = WEEKDAYS[date.getUTCDay()] ?? "";
  const monthName = MONTHS[month - 1] ?? "";
  return `${weekday} ${day} ${monthName}`;
}

/**
 * Read the clock time from an Open-Meteo hour.
 *
 * @param time - Local hour start, `YYYY-MM-DDTHH:MM`.
 * @returns `14:00`. A time without a clock is returned as given.
 */
export function hourClock(time: string): string {
  const clock = time.split("T")[1] ?? "";
  const match = /^(\d{2}):(\d{2})/.exec(clock);
  if (match === null) {
    return time;
  }
  return `${match[1]}:${match[2]}`;
}

/**
 * Choose the axis label for one hour.
 *
 * Labels are drawn at midnight, 06:00, noon, and 18:00.
 *
 * @param time - Local hour start.
 * @returns The clock time, or an empty string when this hour is unlabelled.
 */
export function hourAxisText(time: string): string {
  const clock = hourClock(time);
  return LABELLED_HOURS.has(clock) ? clock : "";
}

/**
 * Sentence shown when the forecast cannot be drawn.
 *
 * @param reason - `no_place`, `no_forecast`, or null when the forecast is shown.
 * @returns The sentence, or null when the cards should be drawn.
 */
export function weatherEmpty(reason: string | null): string | null {
  if (reason === "no_place") {
    return "Set a place on Settings to fetch a forecast.";
  }
  if (reason === "no_forecast") {
    return "No forecast yet.";
  }
  return null;
}

/**
 * Attribute the forecast.
 *
 * @param fetchedAt - ISO instant of the last accepted forecast, or null.
 * @param timeZone - IANA name used to show the clock time.
 * @returns The Open-Meteo line, with the fetch time when it is known.
 */
export function weatherCredit(fetchedAt: string | null, timeZone: string): string {
  const when = fetchedLabel(fetchedAt, timeZone);
  if (when === "Not fetched yet") {
    return "Weather data by Open-Meteo.com";
  }
  return `Weather data by Open-Meteo.com · ${when}`;
}

/**
 * Format one decimal the way the cards show it.
 *
 * @param value - A temperature or a rainfall total.
 * @returns A number with one decimal place.
 */
function oneDecimal(value: number): string {
  return value.toLocaleString("en-AU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
