/** One civil date in the site timezone. Month is 1..12. */
export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

/** A date preset on the report. Custom keeps the dates the operator typed. */
export type Preset = "today" | "week" | "month" | "custom";

/** How the table groups days. */
export type RowSpan = "day" | "week" | "month";

/** One local day after the included tanks have been added together. */
export interface DayTotal {
  date: string;
  usedL: number;
  gainedL: number;
  heldL: number | null;
}

/** One table row. Held is the level at the end of the row, not a sum. */
export interface GroupTotal {
  label: string;
  usedL: number;
  gainedL: number;
  heldL: number | null;
}

/** One tank day from `GET /api/reports`. */
export interface TankDay {
  date: string;
  gainedL: number;
  usedL: number;
  endL: number | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * Read the civil date of an instant in a timezone.
 *
 * @param instant - UTC instant.
 * @param timeZone - IANA name.
 * @returns The year, month, and day in that zone.
 */
export function civilDate(instant: Date, timeZone: string): CivilDate {
  const parts = zonedParts(instant, timeZone);
  return { year: parts.year, month: parts.month, day: parts.day };
}

/**
 * Inclusive dates for Today, Last week, or Last month.
 *
 * Last week is the seven local days ending yesterday. Last month is the
 * previous calendar month.
 *
 * @param preset - `today`, `week`, or `month`.
 * @param now - Current instant.
 * @param timeZone - IANA name.
 * @returns The first and last civil dates, both inclusive.
 */
export function presetRange(
  preset: Exclude<Preset, "custom">,
  now: Date,
  timeZone: string,
): { start: CivilDate; end: CivilDate } {
  const today = civilDate(now, timeZone);
  if (preset === "today") {
    return { start: today, end: today };
  }
  if (preset === "week") {
    const end = addCivilDays(today, -1);
    return { start: addCivilDays(end, -6), end };
  }
  const end = addCivilDays({ year: today.year, month: today.month, day: 1 }, -1);
  return { start: { year: end.year, month: end.month, day: 1 }, end };
}

/**
 * Turn inclusive civil dates into the instants `GET /api/reports` expects.
 *
 * Today ends at `now`. Every other window ends at the next local midnight
 * after the last date. The start is that date's local midnight.
 *
 * @param preset - Which window is open. Today is special.
 * @param start - First civil date.
 * @param end - Last civil date.
 * @param timeZone - IANA name.
 * @param now - Current instant. Used when `preset` is `today`.
 * @returns Inclusive start and exclusive end, or null when the end is before the start.
 */
export function rangeInstants(
  preset: Preset,
  start: CivilDate,
  end: CivilDate,
  timeZone: string,
  now: Date,
): { from: Date; to: Date } | null {
  if (civilKey(end) < civilKey(start)) {
    return null;
  }
  const from = zonedMidnight(start, timeZone);
  const to = preset === "today" ? now : zonedMidnight(addCivilDays(end, 1), timeZone);
  if (to.getTime() <= from.getTime()) {
    return null;
  }
  return { from, to };
}

/**
 * Count inclusive civil days.
 *
 * @param start - First date.
 * @param end - Last date.
 * @returns The number of dates from `start` through `end`.
 */
export function spanDays(start: CivilDate, end: CivilDate): number {
  const from = Date.UTC(start.year, start.month - 1, start.day);
  const to = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((to - from) / 86_400_000) + 1;
}

/**
 * Format the date button.
 *
 * A single day in the current year omits the year. A window that crosses
 * a year includes both years.
 *
 * @param start - First civil date.
 * @param end - Last civil date.
 * @param today - The civil today, used to decide whether a single day needs a year.
 * @returns The label, for example `30 Oct – 5 Nov`.
 */
export function spanText(start: CivilDate, end: CivilDate, today: CivilDate): string {
  if (civilKey(start) === civilKey(end)) {
    return start.year === today.year ? shortDay(start) : fullDay(start);
  }
  if (start.year !== end.year) {
    return `${fullDay(start)} – ${fullDay(end)}`;
  }
  return `${shortDay(start)} – ${shortDay(end)}`;
}

/**
 * Write a civil date as `YYYY-MM-DD`.
 *
 * @param date - Civil date.
 * @returns The ISO date.
 */
export function civilIso(date: CivilDate): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

/**
 * Parse `YYYY-MM-DD`.
 *
 * @param value - Text from a date input.
 * @returns The civil date, or null when the text is not that shape.
 */
export function parseCivil(value: string): CivilDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

/**
 * Table groupings the window is long enough to show.
 *
 * Day is always there. Week appears after seven days. Month appears from
 * 28 days.
 *
 * @param days - Inclusive length of the window.
 * @returns The choices, Day first.
 */
export function rowChoices(days: number): { id: RowSpan; label: string }[] {
  const choices: { id: RowSpan; label: string }[] = [{ id: "day", label: "Day" }];
  if (days > 7) {
    choices.push({ id: "week", label: "Week" });
  }
  if (days >= 28) {
    choices.push({ id: "month", label: "Month" });
  }
  return choices;
}

/**
 * The grouping a window opens on.
 *
 * Under 28 days that is Day. From 28 days it is Week. From 365 days it is Month.
 *
 * @param days - Inclusive length of the window.
 * @returns The default grouping.
 */
export function defaultRows(days: number): RowSpan {
  if (days >= 365) {
    return "month";
  }
  if (days >= 28) {
    return "week";
  }
  return "day";
}

/**
 * Keep an explicit grouping while it is still offered.
 *
 * @param days - Inclusive length of the window.
 * @param choice - The grouping the operator picked. Null follows the default.
 * @returns The grouping to show.
 */
export function chosenRows(days: number, choice: RowSpan | null): RowSpan {
  const choices = rowChoices(days);
  if (choice !== null && choices.some((item) => item.id === choice)) {
    return choice;
  }
  return defaultRows(days);
}

/**
 * Add the included tanks into one series of days.
 *
 * Dates come from the first included tank. A day whose level is unknown
 * for any included tank has a null total, so the cards do not treat the
 * missing tank as empty.
 *
 * @param tanks - Tank id and its days.
 * @param included - Tank ids that are ticked.
 * @returns One row per date. Empty when nothing is ticked.
 */
export function combineTanks(
  tanks: readonly { id: string; days: readonly TankDay[] }[],
  included: ReadonlySet<string>,
): DayTotal[] {
  const chosen = tanks.filter((tank) => included.has(tank.id));
  const first = chosen[0];
  if (first === undefined) {
    return [];
  }
  return first.days.map((day) => {
    let usedL = 0;
    let gainedL = 0;
    let heldL = 0;
    let unknown = false;
    for (const tank of chosen) {
      const match = tank.days.find((item) => item.date === day.date);
      if (match === undefined || match.endL === null) {
        unknown = true;
      }
      if (match === undefined) {
        continue;
      }
      usedL += match.usedL;
      gainedL += match.gainedL;
      if (match.endL !== null) {
        heldL += match.endL;
      }
    }
    return { date: day.date, usedL, gainedL, heldL: unknown ? null : heldL };
  });
}

/**
 * Group day totals into table rows.
 *
 * A week runs Monday to Sunday and keeps only the days in the list. A
 * month is one civil month. Used and gained add up. The level is the
 * last day in the group.
 *
 * @param days - Combined days, oldest first.
 * @param span - Day, week, or month.
 * @param crossesYear - True when the window's first and last dates are in different years.
 * @returns Rows oldest first.
 */
export function groupedRows(days: readonly DayTotal[], span: RowSpan, crossesYear: boolean): GroupTotal[] {
  if (span === "day") {
    return days.map((day) => ({
      label: dayLabel(parseCivil(day.date) ?? { year: 0, month: 1, day: 1 }, crossesYear),
      usedL: day.usedL,
      gainedL: day.gainedL,
      heldL: day.heldL,
    }));
  }
  const groups: {
    key: string;
    start: CivilDate;
    end: CivilDate;
    usedL: number;
    gainedL: number;
    heldL: number | null;
  }[] = [];
  for (const day of days) {
    const date = parseCivil(day.date);
    if (date === null) {
      continue;
    }
    const key = span === "week" ? mondayIso(day.date) : day.date.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last === undefined || last.key !== key) {
      groups.push({ key, start: date, end: date, usedL: day.usedL, gainedL: day.gainedL, heldL: day.heldL });
      continue;
    }
    last.end = date;
    last.usedL += day.usedL;
    last.gainedL += day.gainedL;
    last.heldL = day.heldL;
  }
  return groups.map((group) => ({
    label: span === "month" ? `${MONTHS[group.start.month - 1]} ${group.start.year}` : rangeLabel(group.start, group.end, crossesYear),
    usedL: group.usedL,
    gainedL: group.gainedL,
    heldL: group.heldL,
  }));
}

/**
 * Round litres the way the cards and the table show them.
 *
 * @param value - Litres.
 * @returns A grouped integer, for example `1,250`.
 */
export function litresText(value: number): string {
  return Math.round(value).toLocaleString("en-AU");
}

/**
 * Format gained minus used.
 *
 * @param gained - Litres gained.
 * @param used - Litres used.
 * @returns A signed whole-litre label. Zero uses a plus.
 */
export function netText(gained: number, used: number): string {
  const net = gained - used;
  const sign = net < 0 ? "−" : "+";
  return `${sign}${litresText(Math.abs(net))} L`;
}

/**
 * Format a count that may be an average.
 *
 * @param value - The number.
 * @param one - Singular unit.
 * @param many - Plural unit.
 * @returns The rounded count and its unit. One decimal is kept when needed.
 */
export function countText(value: number, one: string, many: string): string {
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text} ${rounded === 1 ? one : many}`;
}

/**
 * Explain the usage scale.
 *
 * @param shared - True when gained and used share one scale.
 * @param markGains - True when a large gain is a number above the day.
 * @returns The sentence under the chart.
 */
export function usageCaption(shared: boolean, markGains: boolean): string {
  const scale = shared
    ? "Used and gained share one scale."
    : markGains
      ? "A large gain is marked above its day, so the bars stay on the usage scale."
      : "The bars stay on the usage scale. Gain / loss shows the top-ups.";
  return `Used is water that left the included tanks. Gained is water that arrived. ${scale}`;
}

/** Sentence under Gain / loss. */
export const BALANCE_CAPTION = "Each point is one day. Gained is water that arrived. Used is water that left.";

/** Sentence under Supply. */
export const SUPPLY_CAPTION =
  "The line is how much water the included tanks held. The scale covers the highest and lowest days in this window.";

/** Sentence under the schedule bars. */
export const COMPARE_CAPTION = "The cards average every selected run. The bars are each schedule on its own.";

/**
 * Describe manual pump use. It is not part of the schedule averages.
 *
 * @param runs - How many manual intervals fell in the window.
 * @param waterL - Litres those intervals used.
 * @param cycles - Pump cycles in those intervals.
 * @returns The footnote, or null when there were no manual runs.
 */
export function manualNote(runs: number, waterL: number, cycles: number): string | null {
  if (runs <= 0) {
    return null;
  }
  const lead = runs === 1 ? "One manual run" : `${runs} manual runs`;
  const cyclesLabel = countText(cycles, "pump cycle", "pump cycles");
  return `${lead} in this window used ${litresText(waterL)} L and ${cyclesLabel}. It is not part of a schedule.`;
}

/**
 * Build the report request.
 *
 * @param from - Inclusive start.
 * @param to - Exclusive end.
 * @returns A path beginning with `/api/reports`.
 */
export function reportPath(from: Date, to: Date): string {
  const params = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  return `/api/reports?${params.toString()}`;
}

/**
 * Format one civil day.
 *
 * @param date - Civil date.
 * @param withYear - True to include the year.
 * @returns `6 Nov` or `6 Nov 2025`.
 */
export function dayLabel(date: CivilDate, withYear: boolean): string {
  return withYear ? fullDay(date) : shortDay(date);
}

/**
 * Add a signed number of civil days.
 *
 * @param date - Starting date.
 * @param days - Days to add. Negative moves backward.
 * @returns The resulting civil date.
 */
function addCivilDays(date: CivilDate, days: number): CivilDate {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

/**
 * Pack a civil date so later dates sort after earlier ones.
 *
 * @param date - Civil date.
 * @returns A comparable number.
 */
function civilKey(date: CivilDate): number {
  return date.year * 10_000 + date.month * 100 + date.day;
}

/**
 * Format a day without a year.
 *
 * @param date - Civil date.
 * @returns For example `6 Nov`.
 */
function shortDay(date: CivilDate): string {
  return `${date.day} ${MONTHS[date.month - 1]}`;
}

/**
 * Format a day with a year.
 *
 * @param date - Civil date.
 * @returns For example `6 Nov 2025`.
 */
function fullDay(date: CivilDate): string {
  return `${shortDay(date)} ${date.year}`;
}

/**
 * Format a week label.
 *
 * @param start - First day present in the week.
 * @param end - Last day present in the week.
 * @param crossesYear - True when the whole window crosses a year.
 * @returns The table label.
 */
function rangeLabel(start: CivilDate, end: CivilDate, crossesYear: boolean): string {
  if (civilKey(start) === civilKey(end)) {
    return dayLabel(start, crossesYear || start.year !== end.year);
  }
  if (crossesYear || start.year !== end.year) {
    return `${fullDay(start)} – ${fullDay(end)}`;
  }
  return `${shortDay(start)} – ${shortDay(end)}`;
}

/**
 * Monday of the week containing an ISO date, as `YYYY-MM-DD`.
 *
 * @param iso - Civil date.
 * @returns That week's Monday.
 */
function mondayIso(iso: string): string {
  const date = parseCivil(iso);
  if (date === null) {
    return iso;
  }
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day));
  const weekday = utc.getUTCDay();
  const delta = weekday === 0 ? -6 : 1 - weekday;
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

/**
 * Read wall-clock fields in a timezone.
 *
 * @param instant - UTC instant.
 * @param timeZone - IANA name.
 * @returns Year, month, day, and the time of day. Hour 24 is midnight.
 */
function zonedParts(
  instant: Date,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const pick = (type: Intl.DateTimeFormatPartTypes) => Number(formatted.find((part) => part.type === type)?.value ?? "0");
  let hour = pick("hour");
  if (hour === 24) {
    hour = 0;
  }
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour,
    minute: pick("minute"),
    second: pick("second"),
  };
}

/**
 * UTC instant of a local midnight.
 *
 * @param date - Civil date.
 * @param timeZone - IANA name.
 * @returns That midnight.
 */
function zonedMidnight(date: CivilDate, timeZone: string): Date {
  const guess = Date.UTC(date.year, date.month - 1, date.day, 0, 0, 0);
  const offset = timeZoneOffsetMs(new Date(guess), timeZone);
  let utc = guess - offset;
  const again = timeZoneOffsetMs(new Date(utc), timeZone);
  if (again !== offset) {
    utc = guess - again;
  }
  return new Date(utc);
}

/**
 * Offset of a timezone at an instant, in milliseconds east of UTC.
 *
 * @param instant - UTC instant.
 * @param timeZone - IANA name.
 * @returns Wall clock minus the UTC instant.
 */
function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const wall = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - instant.getTime();
}
