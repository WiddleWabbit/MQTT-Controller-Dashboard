import { DAY_MINUTES, minuteInTimeZone, placeRuns, weekdayInTimeZone, type BoardRun } from "./board";
import { scheduleFilm, type FilmSchedule } from "./film";
import { anchorOf, type ScheduleRow } from "./form";

/** One schedule the phone treats as watering now. */
export interface OnNowRun {
  id: string;
  name: string;
  /** Whole minutes still to run, or null when the phase is on but the clock is outside it. */
  minutesLeft: number | null;
  /** Fraction of the run already elapsed, or null when the clock is outside it. */
  progress: number | null;
}

/** The next enabled run that has not started. */
export interface LaterRun {
  id: string;
  name: string;
  startMinute: number;
  durationMinutes: number;
}

/** One piece of a run on a single weekday. */
export interface DayRun {
  id: string;
  name: string;
  startMinute: number;
  durationMinutes: number;
  colour: string;
  zoneIds: string[];
  pumpId: string;
  /** True when this piece is the part after midnight. */
  continues: boolean;
  live: boolean;
  minutesLeft: number | null;
}

interface Clock {
  minute: number;
  weekday: number;
}

/**
 * Copy a schedule row into the film's shape.
 *
 * @param row - One schedule from `GET /api/schedules`.
 * @returns The film input. Duration is whole minutes.
 */
function toFilm(row: ScheduleRow): FilmSchedule {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    days: row.days,
    startMinute: row.start_minute,
    durationMinutes: row.duration_seconds / 60,
    colour: row.colour,
    phase: row.phase,
    dayStarts: sunDayStarts(row),
  };
}

/**
 * Place one schedule on the week board.
 *
 * A sun schedule uses the resolved minute of each weekday column. A clock
 * schedule keeps one minute for every selected day.
 *
 * @param row - One schedule from `GET /api/schedules`.
 * @returns The board input.
 */
function boardRun(row: ScheduleRow): BoardRun {
  return {
    id: row.id,
    days: row.days,
    startMinute: row.start_minute,
    durationMinutes: row.duration_seconds / 60,
    dayStarts: sunDayStarts(row),
  };
}

/**
 * Return the resolved weekday minutes for a sun schedule.
 *
 * @param row - One schedule from `GET /api/schedules`.
 * @returns Seven minutes, or null for a clock schedule.
 */
function sunDayStarts(row: ScheduleRow): (number | null)[] | null {
  if (anchorOf(row.anchor) === "clock" || row.day_starts == null) {
    return null;
  }
  return row.day_starts;
}

/**
 * Read the site clock, or null when the time zone cannot be used.
 *
 * @param now - The instant.
 * @param timeZone - IANA name.
 * @returns The weekday and the minute after midnight.
 */
function clock(now: Date, timeZone: string): Clock | null {
  const minute = minuteInTimeZone(now, timeZone);
  const weekday = weekdayInTimeZone(now, timeZone);
  if (minute === null || weekday === null) {
    return null;
  }
  return { minute, weekday };
}

/**
 * Minutes until the next start of a run, walking at most one week ahead.
 *
 * A start that is already due is skipped. The same weekday next week is
 * included, so a run that finished earlier today still has a next start.
 *
 * @param days - Weekdays the run is selected, Monday = 0.
 * @param startMinute - Start, minutes after midnight.
 * @param weekday - Site weekday.
 * @param nowMinute - Site minute after midnight.
 * @returns The delay and the weekday of that start, or null when the run has no days.
 */
function nextStart(
  days: readonly number[],
  startMinute: number,
  weekday: number,
  nowMinute: number,
): { delay: number; day: number } | null {
  let best: { delay: number; day: number } | null = null;
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = (weekday + offset) % 7;
    if (!days.includes(day)) {
      continue;
    }
    const delay = offset * DAY_MINUTES + startMinute - nowMinute;
    if (delay <= 0) {
      continue;
    }
    if (best === null || delay < best.delay) {
      best = { delay, day };
    }
  }
  return best;
}

/**
 * Schedules the desktop summary would call watering.
 *
 * The clock inside a run counts. A starting, running, or stopping phase
 * counts too, and then progress stays unset.
 *
 * @param rows - Stored schedules.
 * @param now - The instant. The caller supplies it.
 * @param timeZone - IANA name for the site.
 * @returns The watering runs. Empty when the time zone cannot be read.
 */
export function onNowRuns(rows: readonly ScheduleRow[], now: Date, timeZone: string): OnNowRun[] {
  const film = scheduleFilm(rows.map(toFilm), now, timeZone, null);
  if (film === null) {
    return [];
  }
  return film.shown.map((chip) => {
    const row = rows.find((item) => item.id === chip.id);
    const duration = row === undefined ? 0 : row.duration_seconds / 60;
    const progress =
      chip.minutesLeft === null || duration <= 0
        ? null
        : Math.min(1, Math.max(0, (duration - chip.minutesLeft) / duration));
    return { id: chip.id, name: chip.name, minutesLeft: chip.minutesLeft, progress };
  });
}

/**
 * The soonest enabled run that has not started.
 *
 * A run that is watering is skipped. A start inside the next three hours
 * still counts. Today's finished runs walk forward to next week.
 *
 * @param rows - Stored schedules.
 * @param now - The instant. The caller supplies it.
 * @param timeZone - IANA name for the site.
 * @returns The next run, or null when none is enabled.
 */
export function nextRun(rows: readonly ScheduleRow[], now: Date, timeZone: string): LaterRun | null {
  const here = clock(now, timeZone);
  if (here === null) {
    return null;
  }
  const watering = new Set(onNowRuns(rows, now, timeZone).map((run) => run.id));
  let best: { delay: number; minute: number; row: ScheduleRow } | null = null;
  for (const row of rows) {
    if (!row.enabled || watering.has(row.id)) {
      continue;
    }
    const start = nextStartFor(row, here.weekday, here.minute);
    if (start === null) {
      continue;
    }
    if (best === null || start.delay < best.delay || (start.delay === best.delay && row.id < best.row.id)) {
      best = { delay: start.delay, minute: start.minute, row };
    }
  }
  if (best === null) {
    return null;
  }
  return {
    id: best.row.id,
    name: best.row.name,
    startMinute: best.minute,
    durationMinutes: best.row.duration_seconds / 60,
  };
}

/**
 * Minutes until the next resolved start, walking at most one week ahead.
 *
 * @param row - Stored schedule.
 * @param weekday - Site weekday.
 * @param nowMinute - Site minute after midnight.
 * @returns The delay, the weekday, and the start minute, or null when there is no start.
 */
function nextStartFor(
  row: ScheduleRow,
  weekday: number,
  nowMinute: number,
): { delay: number; day: number; minute: number } | null {
  const resolved = sunDayStarts(row);
  if (resolved === null) {
    const start = nextStart(row.days, row.start_minute, weekday, nowMinute);
    return start === null ? null : { ...start, minute: row.start_minute };
  }
  let best: { delay: number; day: number; minute: number } | null = null;
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = (weekday + offset) % 7;
    const minute = resolved[day];
    if (minute == null) {
      continue;
    }
    const delay = offset * DAY_MINUTES + minute - nowMinute;
    if (delay <= 0) {
      continue;
    }
    if (best === null || delay < best.delay) {
      best = { delay, day, minute };
    }
  }
  return best;
}

/**
 * Weekday to open so a run is on the day list.
 *
 * Today wins while the clock is inside the run, including a piece that
 * continued past midnight. Otherwise it is the weekday of the next start.
 *
 * @param row - The schedule.
 * @param now - The instant.
 * @param timeZone - IANA name for the site.
 * @returns A weekday, Monday = 0.
 */
export function weekdayForRun(row: ScheduleRow, now: Date, timeZone: string): number {
  const here = clock(now, timeZone);
  if (here === null) {
    return row.days[0] ?? 0;
  }
  const pieces = placeRuns([boardRun(row)]);
  const covering = pieces.find(
    (piece) =>
      piece.day === here.weekday &&
      here.minute >= piece.startMinute &&
      here.minute < piece.startMinute + piece.durationMinutes,
  );
  if (covering !== undefined) {
    return here.weekday;
  }
  return nextStartFor(row, here.weekday, here.minute)?.day ?? row.days[0] ?? here.weekday;
}

/**
 * Runs to list for one weekday, in start order.
 *
 * A run that passes midnight contributes its remaining minutes to the next
 * day, including a day that was not selected. The live mark follows the
 * clock on today's piece.
 *
 * @param rows - Stored schedules.
 * @param weekday - Monday = 0.
 * @param now - The instant. Used only to mark the live piece.
 * @param timeZone - IANA name for the site.
 * @returns The day's pieces. Empty when that day has none.
 */
export function dayAgenda(
  rows: readonly ScheduleRow[],
  weekday: number,
  now: Date,
  timeZone: string,
): DayRun[] {
  const here = clock(now, timeZone);
  const pieces = placeRuns(rows.map((row) => boardRun(row)))
    .filter((piece) => piece.day === weekday)
    .sort((left, right) => left.startMinute - right.startMinute || left.id.localeCompare(right.id));
  return pieces.map((piece) => {
    const row = rows.find((item) => item.id === piece.id);
    const live =
      here !== null &&
      row?.enabled !== false &&
      here.weekday === weekday &&
      here.minute >= piece.startMinute &&
      here.minute < piece.startMinute + piece.durationMinutes;
    return {
      id: piece.id,
      name: row?.name ?? piece.id,
      startMinute: piece.startMinute,
      durationMinutes: piece.durationMinutes,
      colour: row?.colour ?? "royal",
      zoneIds: row?.zone_ids ?? [],
      pumpId: row?.pump_id ?? "",
      continues: piece.continues,
      live,
      minutesLeft: live && here !== null ? piece.startMinute + piece.durationMinutes - here.minute : null,
    };
  });
}
