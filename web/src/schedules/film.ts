import { DAY_MINUTES, minuteInTimeZone, weekdayInTimeZone } from "./board";
import { clockFromMinute } from "./form";

/** Half the film, in minutes. The current minute stays at the centre. */
const WINDOW_MINUTES = 180;

const ACTIVE = new Set(["starting", "running", "stopping"]);

/** One schedule placed on the morning film. */
export interface FilmSchedule {
  id: string;
  name: string;
  enabled: boolean;
  days: readonly number[];
  startMinute: number;
  durationMinutes: number;
  colour: string;
  phase: string;
  /** Resolved start minute for each weekday. Null keeps the single clock minute. */
  dayStarts?: readonly (number | null)[] | null;
}

/** One enabled run whose clock time overlaps the window. */
export interface FilmBar {
  id: string;
  name: string;
  colour: string;
  lane: number;
  /** Left edge, as a percentage of the window. */
  left: number;
  /** Width, as a percentage of the window. */
  width: number;
  covers: boolean;
  past: boolean;
  pressed: boolean;
}

/** One line under the film. */
export interface FilmChip {
  id: string;
  name: string;
  colour: string;
  meta: string;
  /** Whole minutes still to run, while the clock is inside the run. */
  minutesLeft: number | null;
  pressed: boolean;
  off: boolean;
}

/** The morning film for one instant. */
export interface ScheduleFilm {
  nowLabel: string;
  fromLabel: string;
  toLabel: string;
  ticks: { label: string; left: number }[];
  bars: FilmBar[];
  laneCount: number;
  shown: FilmChip[];
  later: FilmChip[];
}

/**
 * Choose a run, or clear that choice.
 *
 * @param picked - The run on the detail line, or null to follow whatever is watering.
 * @param id - The run that was clicked.
 * @returns The clicked id, or null when that id was already chosen.
 */
export function toggleRun(picked: string | null, id: string): string | null {
  return picked === id ? null : id;
}

/**
 * Place schedules on a three-hour window around now.
 *
 * Enabled runs are bars by clock time, including runs for another weekday.
 * The detail line is the chosen run, or every run that is actually watering.
 * Later is a start at or after the end of the window. A start before the
 * window is omitted. A window that crosses midnight still places a late run
 * on the film.
 *
 * @param schedules - Stored runs.
 * @param now - The instant. The caller supplies it.
 * @param timeZone - IANA name for the site.
 * @param picked - A chosen run, or null.
 * @returns The film, or null when the time zone cannot be read.
 */
export function scheduleFilm(
  schedules: readonly FilmSchedule[],
  now: Date,
  timeZone: string,
  picked: string | null,
): ScheduleFilm | null {
  const nowMinute = minuteInTimeZone(now, timeZone);
  const weekday = weekdayInTimeZone(now, timeZone);
  if (nowMinute === null || weekday === null) {
    return null;
  }
  const chosen = picked === null ? undefined : schedules.find((run) => run.id === picked);
  const activePick = chosen?.id ?? null;
  const windowStart = nowMinute - WINDOW_MINUTES;
  const windowEnd = nowMinute + WINDOW_MINUTES;
  const drafts = schedules
    .filter((run) => run.enabled && overlaps(run, weekday, nowMinute))
    .map((run) => ({
      run,
      startDelta: deltaFromNow(filmMinute(run, weekday), nowMinute),
      endDelta: deltaFromNow(filmMinute(run, weekday), nowMinute) + run.durationMinutes,
    }))
    .sort((left, right) => left.startDelta - right.startDelta || right.endDelta - left.endDelta);
  const laneEnds: number[] = [];
  const bars: FilmBar[] = drafts.map((draft) => {
    let lane = laneEnds.findIndex((until) => until <= draft.startDelta);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(draft.endDelta);
    } else {
      laneEnds[lane] = draft.endDelta;
    }
    const rawLeft = percent(draft.startDelta);
    const rawRight = percent(draft.endDelta);
    const left = Math.max(0, rawLeft);
    const right = Math.min(100, rawRight);
    const watering = covers(draft.run, weekday, nowMinute);
    return {
      id: draft.run.id,
      name: draft.run.name,
      colour: draft.run.colour,
      lane,
      left,
      width: Math.max(right - left, 0.6),
      covers: watering,
      past: finishedToday(draft.run, weekday, nowMinute) && !watering,
      pressed: isPressed(draft.run.id, watering, activePick),
    };
  });
  const wateringRuns = schedules.filter((run) => covers(run, weekday, nowMinute));
  const shownRuns = chosen === undefined ? wateringRuns : [chosen];
  const laterRuns = schedules
    .filter((run) => {
      const minute = run.dayStarts == null ? run.startMinute : minuteOn(run, weekday);
      return minute !== null && isLater(minute, nowMinute);
    })
    .sort((left, right) => forward(filmMinute(left, weekday), nowMinute) - forward(filmMinute(right, weekday), nowMinute));
  return {
    nowLabel: clockOf(nowMinute),
    fromLabel: clockOf(windowStart),
    toLabel: clockOf(windowEnd),
    ticks: hourTicks(windowStart, windowEnd),
    bars,
    laneCount: Math.max(1, laneEnds.length),
    shown: shownRuns.map((run) => chip(run, weekday, nowMinute, activePick)),
    later: laterRuns.map((run) => chip(run, weekday, nowMinute, activePick)),
  };
}

/**
 * Report whether a click shows this run.
 *
 * @param id - Run id.
 * @param watering - True when this run is watering and nothing is chosen.
 * @param picked - The chosen id, or null.
 * @returns True when the control is pressed.
 */
function isPressed(id: string, watering: boolean, picked: string | null): boolean {
  if (picked !== null) {
    return picked === id;
  }
  return watering;
}

/**
 * Build the one-line description of a run.
 *
 * @param run - Schedule to describe.
 * @param weekday - Site weekday, Monday = 0.
 * @param nowMinute - Site minute after midnight.
 * @param picked - The chosen id, or null.
 * @returns The chip under the film.
 */
function chip(run: FilmSchedule, weekday: number, nowMinute: number, picked: string | null): FilmChip {
  const watering = covers(run, weekday, nowMinute);
  return {
    id: run.id,
    name: run.name,
    colour: run.colour,
    meta: runMeta(run, weekday, nowMinute),
    minutesLeft: clockRemaining(run, weekday, nowMinute),
    pressed: isPressed(run.id, watering, picked),
    off: !run.enabled,
  };
}

/**
 * Describe the start, the length, and off or done.
 *
 * @param run - Schedule to describe.
 * @param weekday - Site weekday, Monday = 0.
 * @param nowMinute - Site minute after midnight.
 * @returns One muted clause.
 */
function runMeta(run: FilmSchedule, weekday: number, nowMinute: number): string {
  const bits = [clockOf(filmMinute(run, weekday)), `${run.durationMinutes} min`];
  if (!run.enabled) {
    bits.push("off");
  } else if (finishedToday(run, weekday, nowMinute)) {
    bits.push("done");
  }
  return bits.join(" · ");
}

/**
 * Report whether this run is watering.
 *
 * The clock covers a selected day, including a run that started yesterday
 * and crossed midnight. A starting, running, or stopping phase covers too.
 *
 * @param run - Schedule to test.
 * @param weekday - Site weekday, Monday = 0.
 * @param nowMinute - Site minute after midnight.
 * @returns True when the detail line should follow this run.
 */
function covers(run: FilmSchedule, weekday: number, nowMinute: number): boolean {
  if (ACTIVE.has(run.phase)) {
    return true;
  }
  return clockRemaining(run, weekday, nowMinute) !== null;
}

/**
 * Minutes left on the clock, while now sits inside the run.
 *
 * @param run - Schedule to measure.
 * @param weekday - Site weekday, Monday = 0.
 * @param nowMinute - Site minute after midnight.
 * @returns Whole minutes still to run, or null when the clock is outside it.
 */
function clockRemaining(run: FilmSchedule, weekday: number, nowMinute: number): number | null {
  if (!run.enabled) {
    return null;
  }
  const start = minuteOn(run, weekday);
  if (start !== null && start <= nowMinute && nowMinute < start + run.durationMinutes) {
    return start + run.durationMinutes - nowMinute;
  }
  const yesterday = (weekday + 6) % 7;
  const previous = minuteOn(run, yesterday);
  if (previous === null) {
    return null;
  }
  const end = previous + run.durationMinutes;
  if (end > DAY_MINUTES && nowMinute < end - DAY_MINUTES) {
    return end - DAY_MINUTES - nowMinute;
  }
  return null;
}

/**
 * Local start minute used by the film for one weekday.
 *
 * A sun schedule uses that column's resolved minute. A clock schedule uses
 * its saved minute on a selected day, and that same minute when the film
 * is only asking where to draw the bar.
 *
 * @param run - Schedule to read.
 * @param weekday - Site weekday, Monday = 0.
 * @returns The minute, or null when that column has no start.
 */
function minuteOn(run: FilmSchedule, weekday: number): number | null {
  if (run.dayStarts == null) {
    return run.days.includes(weekday) ? run.startMinute : null;
  }
  const minute = run.dayStarts[weekday];
  return minute == null ? null : minute;
}

/**
 * Minute the film draws for this weekday.
 *
 * A clock schedule keeps its one start, including on a day it did not
 * select. A sun schedule uses the resolved column, or the clock minute
 * when that column is empty.
 *
 * @param run - Schedule to draw.
 * @param weekday - Site weekday, Monday = 0.
 * @returns A minute after midnight.
 */
function filmMinute(run: FilmSchedule, weekday: number): number {
  return minuteOn(run, weekday) ?? run.startMinute;
}

/**
 * Report whether today's selected occurrence has ended.
 *
 * @param run - Schedule to test.
 * @param weekday - Site weekday, Monday = 0.
 * @param nowMinute - Site minute after midnight.
 * @returns True when the run is enabled, selected today, and already finished.
 */
function finishedToday(run: FilmSchedule, weekday: number, nowMinute: number): boolean {
  const start = minuteOn(run, weekday);
  return run.enabled && start !== null && start + run.durationMinutes <= nowMinute;
}

/**
 * Report whether an enabled run's clock time meets the window.
 *
 * @param run - Schedule to test.
 * @param nowMinute - Site minute after midnight.
 * @returns True when the run overlaps the three hours either side of now.
 */
function overlaps(run: FilmSchedule, weekday: number, nowMinute: number): boolean {
  const minute = run.dayStarts == null ? run.startMinute : minuteOn(run, weekday);
  if (minute === null) {
    return false;
  }
  const startDelta = deltaFromNow(minute, nowMinute);
  const endDelta = startDelta + run.durationMinutes;
  return startDelta < WINDOW_MINUTES && endDelta > -WINDOW_MINUTES;
}

/**
 * Report whether a start sits at or after the end of the window.
 *
 * The forward side of a window that crosses midnight stops at the window's
 * other edge, so a start already on the film is not later.
 *
 * @param startMinute - Run start, minutes after midnight.
 * @param nowMinute - Site minute after midnight.
 * @returns True when the run belongs on the right of the detail line.
 */
function isLater(startMinute: number, nowMinute: number): boolean {
  const windowStart = (nowMinute - WINDOW_MINUTES + DAY_MINUTES) % DAY_MINUTES;
  const windowEnd = (nowMinute + WINDOW_MINUTES) % DAY_MINUTES;
  if (windowStart < windowEnd) {
    return startMinute >= windowEnd;
  }
  return startMinute >= windowEnd && startMinute < windowStart;
}

/**
 * Minutes walking forward from now to a start.
 *
 * @param startMinute - Run start.
 * @param nowMinute - Site minute after midnight.
 * @returns A minute count from 0 through 1439.
 */
function forward(startMinute: number, nowMinute: number): number {
  return (startMinute - nowMinute + DAY_MINUTES) % DAY_MINUTES;
}

/**
 * Minute offset from now, folded into the shorter arc.
 *
 * @param minute - A clock minute.
 * @param nowMinute - Site minute after midnight.
 * @returns The offset, negative when the minute is behind now.
 */
function deltaFromNow(minute: number, nowMinute: number): number {
  let delta = minute - nowMinute;
  if (delta > DAY_MINUTES / 2) {
    delta -= DAY_MINUTES;
  } else if (delta < -DAY_MINUTES / 2) {
    delta += DAY_MINUTES;
  }
  return delta;
}

/**
 * Map an offset onto the film. Now is 50 percent.
 *
 * @param delta - Minutes from now.
 * @returns A percentage. Values outside the window fall outside 0 to 100.
 */
function percent(delta: number): number {
  return ((delta + WINDOW_MINUTES) / (WINDOW_MINUTES * 2)) * 100;
}

/**
 * Hour labels inside the window, away from the needle and the ends.
 *
 * @param windowStart - Window start, which may be negative when it crosses midnight.
 * @param windowEnd - Window end, measured on the same line as `windowStart`.
 * @returns Labels and their left edge, as a percentage.
 */
function hourTicks(windowStart: number, windowEnd: number): { label: string; left: number }[] {
  const ticks: { label: string; left: number }[] = [];
  const first = Math.ceil(windowStart / 60) * 60;
  for (let minute = first; minute < windowEnd; minute += 60) {
    const at = ((minute - windowStart) / (WINDOW_MINUTES * 2)) * 100;
    if (at < 8 || at > 92 || Math.abs(at - 50) < 8) {
      continue;
    }
    ticks.push({ label: clockOf(minute), left: at });
  }
  return ticks;
}

/**
 * Format a minute that may sit outside 0 to 1439.
 *
 * @param minute - Minutes after midnight, possibly wrapped.
 * @returns A 24-hour clock string.
 */
function clockOf(minute: number): string {
  const wrapped = ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return clockFromMinute(wrapped);
}
