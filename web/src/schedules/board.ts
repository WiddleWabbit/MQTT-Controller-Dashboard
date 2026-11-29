/** Minutes in one civil day. */
export const DAY_MINUTES = 1440;

/** Height of one hour on the week board. A 15-minute run is 30 pixels. */
export const HOUR_PX = 120;

/** Drag snap for the week board, in minutes. */
const SNAP_MINUTES = 5;

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

/** One schedule as the week board places it. */
export interface BoardRun {
  id: string;
  days: readonly number[];
  startMinute: number;
  durationMinutes: number;
  /**
   * Local start minute for each weekday column, Monday first.
   * When this is set, `days` and `startMinute` are not used for placement.
   */
  dayStarts?: readonly (number | null)[] | null;
}

/** One visible piece of a run on a single day column. */
export interface PlacedBar {
  id: string;
  day: number;
  startMinute: number;
  durationMinutes: number;
  /** True when this piece is the part after midnight, on a day the run did not select. */
  continues: boolean;
  lane: number;
  lanes: number;
}

/** Percentages for one bar inside its day column. */
export interface BarBox {
  top: number;
  height: number;
  left: number;
  width: number;
}

interface ZonedClock {
  year: number;
  month: number;
  day: number;
  weekday: number;
  minute: number;
}

/**
 * Place each run on its days, and carry a midnight crossing onto the next day.
 *
 * Overlapping pieces in one column get separate lanes. A piece that only
 * touches the next piece's start shares a lane.
 *
 * @param runs - Schedules to draw.
 * @returns The visible pieces, grouped by day.
 */
export function placeRuns(runs: readonly BoardRun[]): PlacedBar[] {
  const pieces: Array<Omit<PlacedBar, "lane" | "lanes">> = [];
  for (const run of runs) {
    if (run.durationMinutes <= 0) {
      continue;
    }
    if (run.dayStarts != null && run.dayStarts.length === 7) {
      for (let day = 0; day < 7; day += 1) {
        const minute = run.dayStarts[day];
        if (minute == null || minute < 0 || minute >= DAY_MINUTES) {
          continue;
        }
        pushPiece(pieces, run.id, day, minute, run.durationMinutes);
      }
      continue;
    }
    if (run.startMinute < 0 || run.startMinute >= DAY_MINUTES) {
      continue;
    }
    for (const day of run.days) {
      if (day < 0 || day > 6) {
        continue;
      }
      pushPiece(pieces, run.id, day, run.startMinute, run.durationMinutes);
    }
  }
  return assignLanes(pieces);
}

/**
 * Keep a sun offset inside the six-hour limit.
 *
 * @param offset - Signed minutes, before or after the event.
 * @returns The offset clamped to `-360..360`.
 */
export function clampSunOffset(offset: number): number {
  return Math.min(360, Math.max(-360, offset));
}

/**
 * Move each resolved start by the same number of minutes.
 *
 * A move past midnight lands on the next or previous weekday column.
 *
 * @param starts - Seven minutes, Monday first. Null columns stay empty.
 * @param delta - Minutes to add. Negative moves the bar earlier.
 * @returns The shifted minutes.
 */
export function shiftDayStarts(starts: readonly (number | null)[], delta: number): (number | null)[] {
  const next: (number | null)[] = [null, null, null, null, null, null, null];
  for (let day = 0; day < 7; day += 1) {
    const minute = starts[day];
    if (minute == null) {
      continue;
    }
    let moved = minute + delta;
    let target = day;
    while (moved >= DAY_MINUTES) {
      moved -= DAY_MINUTES;
      target = (target + 1) % 7;
    }
    while (moved < 0) {
      moved += DAY_MINUTES;
      target = (target + 6) % 7;
    }
    next[target] = moved;
  }
  return next;
}

/**
 * Add one run piece, splitting it when it crosses midnight.
 *
 * @param pieces - Pieces collected so far.
 * @param id - Schedule id.
 * @param day - Weekday column, Monday = 0.
 * @param startMinute - Local start on that column.
 * @param durationMinutes - Full length of the run.
 */
function pushPiece(
  pieces: Array<Omit<PlacedBar, "lane" | "lanes">>,
  id: string,
  day: number,
  startMinute: number,
  durationMinutes: number,
): void {
  const untilMidnight = DAY_MINUTES - startMinute;
  if (durationMinutes <= untilMidnight) {
    pieces.push({ id, day, startMinute, durationMinutes, continues: false });
    return;
  }
  pieces.push({ id, day, startMinute, durationMinutes: untilMidnight, continues: false });
  pieces.push({
    id,
    day: (day + 1) % 7,
    startMinute: 0,
    durationMinutes: durationMinutes - untilMidnight,
    continues: true,
  });
}

/**
 * Turn a placed bar into percentages of its day column.
 *
 * A later overlapping lane is shifted right and still overlaps the earlier one,
 * so both names stay readable.
 *
 * @param bar - One placed piece.
 * @returns Top, height, left, and width, each a percentage.
 */
export function barBox(bar: PlacedBar): BarBox {
  const shift = bar.lanes === 1 ? 0 : bar.lane * Math.min(38, 70 / bar.lanes);
  return {
    top: (bar.startMinute / DAY_MINUTES) * 100,
    height: (bar.durationMinutes / DAY_MINUTES) * 100,
    left: 3 + shift,
    width: 94 - shift,
  };
}

/**
 * Snap a vertical drag. The result may fall outside one civil day.
 *
 * A sun bar uses that overflow to move onto the neighbouring weekday.
 * A clock bar passes the same number through {@link moveStart}, which
 * keeps it inside the day.
 *
 * @param startMinute - Start before the drag.
 * @param deltaMinutes - Change in minutes. Already snapped.
 * @returns The snapped minute. Negative is before midnight.
 */
export function draggedMinute(startMinute: number, deltaMinutes: number): number {
  return Math.round((startMinute + deltaMinutes) / SNAP_MINUTES) * SNAP_MINUTES;
}

/**
 * Move a start time by a snapped amount and keep it on the 5-minute grid.
 *
 * @param startMinute - Start before the drag.
 * @param deltaMinutes - Change in minutes. Already snapped.
 * @returns The new start, from 0 through 23:55.
 */
export function moveStart(startMinute: number, deltaMinutes: number): number {
  const snapped = draggedMinute(startMinute, deltaMinutes);
  return Math.min(DAY_MINUTES - SNAP_MINUTES, Math.max(0, snapped));
}

/** One sun-bar drag, measured from the pointer-down position. */
export interface SunDrag {
  /** Selected event weekdays before the drag. Monday is 0. */
  days: readonly number[];
  /** Resolved local minutes before the drag, Monday first. */
  dayStarts: readonly (number | null)[];
  /** Stored signed offset, in minutes. */
  offset: number;
  /** Placed minute where the pointer went down. */
  originMinute: number;
  /** Weekday column where the pointer went down. */
  fromDay: number;
  /** Weekday column under the pointer. */
  toDay: number;
  /**
   * Snapped minute after the vertical drag. It may be negative or past
   * the end of the day.
   */
  draggedMinute: number;
}

/** The schedule fields a sun-bar drag previews. */
export interface SunDragPreview {
  /** Selected event weekdays after the drag. */
  days: number[];
  /** Resolved minutes after the drag, Monday first. */
  dayStarts: (number | null)[];
  /** Signed offset after the drag, clamped to six hours. */
  offset: number;
}

/**
 * Preview a sun-bar drag.
 *
 * Vertical movement changes the offset. Past midnight, the bar moves to
 * the neighbouring weekday and the selected day stays. Horizontal movement
 * changes the selected day and leaves the offset. A bar that already
 * spilled off its event day still moves that event day.
 *
 * @param drag - The pointer-down schedule and the current pointer.
 * @returns The previewed days, minutes, and offset.
 */
export function sunDragPreview(drag: SunDrag): SunDragPreview {
  const delta = drag.draggedMinute - drag.originMinute;
  const offset = clampSunOffset(drag.offset + delta);
  const applied = offset - drag.offset;
  let dayStarts = shiftDayStarts(drag.dayStarts, applied);
  const fromEvent = eventDayForColumn(drag.days, drag.dayStarts, drag.fromDay);
  const columnDelta = drag.toDay - drag.fromDay;
  const days = moveWeekday(drag.days, fromEvent, wrapWeekday(fromEvent + columnDelta));
  if (columnDelta !== 0) {
    const landed = wrapWeekday(drag.fromDay + columnCarry(drag.originMinute, applied));
    dayStarts = relocateColumn(dayStarts, landed, wrapWeekday(landed + columnDelta));
  }
  return { days, dayStarts, offset };
}

/**
 * Find the event weekday drawn in one column.
 *
 * @param days - Selected event weekdays.
 * @param starts - Resolved minutes, Monday first.
 * @param column - The column the pointer grabbed.
 * @returns The event weekday. The column itself when that day is drawn there.
 */
function eventDayForColumn(
  days: readonly number[],
  starts: readonly (number | null)[],
  column: number,
): number {
  if (days.includes(column) && starts[column] != null) {
    return column;
  }
  const pending = days.filter((day) => day >= 0 && day <= 6 && starts[day] == null);
  const pool = pending.length > 0 ? pending : days.filter((day) => day >= 0 && day <= 6);
  if (pool.length === 0) {
    return column;
  }
  return pool.reduce((best, day) => {
    const closer = weekdayDistance(day, column) < weekdayDistance(best, column);
    return closer ? day : best;
  });
}

/**
 * How many weekdays a minute shift crosses.
 *
 * @param minute - Minute before the shift.
 * @param delta - Minutes added.
 * @returns Whole days. Negative crosses into the previous weekday.
 */
function columnCarry(minute: number, delta: number): number {
  let moved = minute + delta;
  let carry = 0;
  while (moved >= DAY_MINUTES) {
    moved -= DAY_MINUTES;
    carry += 1;
  }
  while (moved < 0) {
    moved += DAY_MINUTES;
    carry -= 1;
  }
  return carry;
}

/**
 * Move one column's minute onto another column.
 *
 * @param starts - Resolved minutes, Monday first.
 * @param fromDay - Column that holds the minute.
 * @param toDay - Column that should hold it.
 * @returns A copy. The same array contents when the columns match.
 */
function relocateColumn(
  starts: readonly (number | null)[],
  fromDay: number,
  toDay: number,
): (number | null)[] {
  const next = [0, 1, 2, 3, 4, 5, 6].map((day) => starts[day] ?? null);
  if (fromDay === toDay) {
    return next;
  }
  const minute = next[fromDay];
  next[fromDay] = null;
  if (minute !== null) {
    next[toDay] = minute;
  }
  return next;
}

/**
 * Wrap a weekday into 0..6.
 *
 * @param day - Weekday, possibly outside the week.
 * @returns Monday = 0 through Sunday = 6.
 */
function wrapWeekday(day: number): number {
  return ((day % 7) + 7) % 7;
}

/**
 * Shortest distance between two weekdays.
 *
 * @param left - One weekday, Monday = 0.
 * @param right - The other weekday.
 * @returns Whole days, from 0 to 3.
 */
function weekdayDistance(left: number, right: number): number {
  const gap = Math.abs(left - right);
  return Math.min(gap, 7 - gap);
}

/**
 * Move one selected weekday to another and keep the rest.
 *
 * @param days - Selected weekdays, Monday = 0.
 * @param fromDay - The column the pointer picked up.
 * @param toDay - The column under the pointer.
 * @returns The weekdays, sorted and without duplicates.
 */
export function moveWeekday(days: readonly number[], fromDay: number, toDay: number): number[] {
  const next = days.filter((day) => day !== fromDay && day >= 0 && day <= 6);
  if (toDay >= 0 && toDay <= 6 && !next.includes(toDay)) {
    next.push(toDay);
  }
  return next.sort((left, right) => left - right);
}

/**
 * Change a duration by a snapped amount.
 *
 * The board drag stays between 5 and 240 minutes. The form still accepts 1 minute.
 *
 * @param durationMinutes - Length before the drag.
 * @param deltaMinutes - Change in minutes. Already snapped.
 * @returns The new length.
 */
export function resizeDuration(durationMinutes: number, deltaMinutes: number): number {
  const snapped = Math.round((durationMinutes + deltaMinutes) / SNAP_MINUTES) * SNAP_MINUTES;
  return Math.min(240, Math.max(SNAP_MINUTES, snapped));
}

/**
 * Convert a vertical pointer movement into a 5-minute step.
 *
 * @param deltaPx - Pixels the pointer moved down.
 * @param hourPx - Pixels used for one hour.
 * @returns Whole minutes, a multiple of 5.
 */
export function snappedDelta(deltaPx: number, hourPx: number): number {
  if (hourPx === 0) {
    return 0;
  }
  const minutes = (deltaPx / hourPx) * 60;
  return Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES;
}

/**
 * Scroll offset that places a minute near the top third of the week.
 *
 * @param minute - Minutes after midnight.
 * @param hourPx - Pixels used for one hour.
 * @param viewHeight - Height of the scrolling area, in pixels.
 * @param headPx - Height of the sticky day headings.
 * @returns A scroll offset, clamped to the board.
 */
export function scrollTopForMinute(minute: number, hourPx: number, viewHeight: number, headPx = 0): number {
  const y = headPx + (minute / 60) * hourPx;
  const raw = y - viewHeight * 0.3;
  const max = Math.max(0, headPx + 24 * hourPx - viewHeight);
  return Math.min(max, Math.max(0, raw));
}

/**
 * Minute after midnight in a time zone.
 *
 * @param now - The instant.
 * @param timeZone - IANA name.
 * @returns The minute, or null when the time zone cannot be used.
 */
export function minuteInTimeZone(now: Date, timeZone: string): number | null {
  return zoned(now, timeZone)?.minute ?? null;
}

/**
 * Weekday in a time zone, Monday = 0.
 *
 * @param now - The instant.
 * @param timeZone - IANA name.
 * @returns The weekday, or null when the time zone cannot be used.
 */
export function weekdayInTimeZone(now: Date, timeZone: string): number | null {
  return zoned(now, timeZone)?.weekday ?? null;
}

/**
 * Date numbers for the Monday-first week that contains an instant.
 *
 * @param now - The instant.
 * @param timeZone - IANA name.
 * @returns Seven date-of-month numbers, or null when the time zone cannot be used.
 */
export function weekDateNumbers(now: Date, timeZone: string): number[] | null {
  const clock = zoned(now, timeZone);
  if (clock === null) {
    return null;
  }
  const monday = shiftCalendar(clock, -clock.weekday);
  const dates: number[] = [];
  for (let index = 0; index < 7; index += 1) {
    dates.push(shiftCalendar(monday, index).day);
  }
  return dates;
}

/**
 * Read the civil clock in a time zone.
 *
 * @param now - The instant.
 * @param timeZone - IANA name.
 * @returns The calendar fields, or null when the name is not a time zone.
 */
function zoned(now: Date, timeZone: string): ZonedClock | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
    const weekday = WEEKDAY_INDEX[value("weekday")];
    if (weekday === undefined) {
      return null;
    }
    let hour = Number(value("hour"));
    if (hour === 24) {
      hour = 0;
    }
    return {
      year: Number(value("year")),
      month: Number(value("month")),
      day: Number(value("day")),
      weekday,
      minute: hour * 60 + Number(value("minute")),
    };
  } catch {
    return null;
  }
}

/**
 * Move a calendar date by whole days.
 *
 * @param date - A civil date.
 * @param days - Days to add. Negative moves backward.
 * @returns The resulting civil date.
 */
function shiftCalendar(
  date: { year: number; month: number; day: number },
  days: number,
): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/**
 * Assign lanes inside each day.
 *
 * @param pieces - Bars before lane numbers.
 * @returns The same pieces with `lane` and `lanes`.
 */
function assignLanes(pieces: Array<Omit<PlacedBar, "lane" | "lanes">>): PlacedBar[] {
  const byDay = new Map<number, Array<Omit<PlacedBar, "lane" | "lanes">>>();
  for (const piece of pieces) {
    const group = byDay.get(piece.day) ?? [];
    group.push(piece);
    byDay.set(piece.day, group);
  }
  const placed: PlacedBar[] = [];
  for (const group of byDay.values()) {
    const sorted = [...group].sort(
      (left, right) => left.startMinute - right.startMinute || right.durationMinutes - left.durationMinutes,
    );
    const laneEnds: number[] = [];
    const lanes: number[] = [];
    for (const piece of sorted) {
      const end = piece.startMinute + piece.durationMinutes;
      let lane = laneEnds.findIndex((laneEnd) => laneEnd <= piece.startMinute);
      if (lane < 0) {
        lane = laneEnds.length;
        laneEnds.push(end);
      } else {
        laneEnds[lane] = end;
      }
      lanes.push(lane);
    }
    const count = Math.max(1, laneEnds.length);
    sorted.forEach((piece, index) => {
      placed.push({ ...piece, lane: lanes[index] ?? 0, lanes: count });
    });
  }
  return placed;
}
