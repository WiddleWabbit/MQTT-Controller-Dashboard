import { describe, expect, it } from "vitest";
import {
  DAY_MINUTES,
  HOUR_PX,
  barBox,
  clampSunOffset,
  draggedMinute,
  minuteInTimeZone,
  moveStart,
  moveWeekday,
  placeRuns,
  resizeDuration,
  scrollTopForMinute,
  shiftDayStarts,
  snappedDelta,
  sunDragPreview,
  weekDateNumbers,
  weekdayInTimeZone,
} from "./board";

const sundayMorning = new Date("2026-10-18T07:08:00.000Z");

describe("placeRuns", () => {
  it("puts a run on each selected day", () => {
    const bars = placeRuns([{ id: "morning", days: [0, 2], startMinute: 360, durationMinutes: 15 }]);
    expect(bars.map((bar) => bar.day)).toEqual([0, 2]);
    expect(bars.every((bar) => bar.startMinute === 360 && bar.durationMinutes === 15 && !bar.continues)).toBe(true);
  });

  it("gives overlapping runs two lanes and shifts the later one", () => {
    const bars = placeRuns([
      { id: "lawn", days: [5], startMinute: 360, durationMinutes: 20 },
      { id: "veg", days: [5], startMinute: 370, durationMinutes: 15 },
    ]);
    const lawn = bars.find((bar) => bar.id === "lawn");
    const veg = bars.find((bar) => bar.id === "veg");
    expect(lawn?.lane).toBe(0);
    expect(veg?.lane).toBe(1);
    expect(lawn?.lanes).toBe(2);
    expect(barBox(lawn!).left).toBeLessThan(barBox(veg!).left);
    expect(barBox(lawn!).left + barBox(lawn!).width).toBeGreaterThan(barBox(veg!).left);
  });

  it("draws a midnight crossing on the next day", () => {
    const bars = placeRuns([{ id: "late", days: [0], startMinute: 23 * 60, durationMinutes: 120 }]);
    expect(bars).toEqual([
      expect.objectContaining({ day: 0, startMinute: 23 * 60, durationMinutes: 60, continues: false }),
      expect.objectContaining({ day: 1, startMinute: 0, durationMinutes: 60, continues: true }),
    ]);
  });

  it("skips a run with no days", () => {
    expect(placeRuns([{ id: "empty", days: [], startMinute: 360, durationMinutes: 15 }])).toEqual([]);
  });

  it("places a sun run on the weekday of its resolved minute", () => {
    const bars = placeRuns([
      {
        id: "dawn",
        days: [0],
        startMinute: 360,
        durationMinutes: 20,
        dayStarts: [5 * 60 + 28, null, null, null, null, null, 23 * 60 + 40],
      },
    ]);
    expect(bars).toEqual([
      expect.objectContaining({ day: 0, startMinute: 5 * 60 + 28, durationMinutes: 20, continues: false }),
      expect.objectContaining({ day: 6, startMinute: 23 * 60 + 40, durationMinutes: 20, continues: false }),
    ]);
  });
});

describe("sun offset drag", () => {
  it("keeps the offset inside six hours and moves a bar across midnight", () => {
    expect(clampSunOffset(-400)).toBe(-360);
    expect(clampSunOffset(30)).toBe(30);
    expect(shiftDayStarts([5 * 60 + 28, null, null, null, null, null, null], -40)).toEqual([
      5 * 60 - 12,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(shiftDayStarts([20, null, null, null, null, null, null], -30)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      DAY_MINUTES - 10,
    ]);
  });
});

describe("sunDragPreview", () => {
  it("changes the offset and keeps the day when the drag stays in the column", () => {
    const preview = sunDragPreview({
      days: [0],
      dayStarts: [5 * 60 + 28, null, null, null, null, null, null],
      offset: -30,
      originMinute: 5 * 60 + 28,
      fromDay: 0,
      toDay: 0,
      draggedMinute: 5 * 60 + 13,
    });
    expect(preview.offset).toBe(-45);
    expect(preview.days).toEqual([0]);
    expect(preview.dayStarts[0]).toBe(5 * 60 + 13);
  });

  it("moves the bar onto the previous weekday when the drag passes midnight", () => {
    const preview = sunDragPreview({
      days: [0],
      dayStarts: [15, null, null, null, null, null, null],
      offset: 0,
      originMinute: 15,
      fromDay: 0,
      toDay: 0,
      draggedMinute: -15,
    });
    expect(preview.offset).toBe(-30);
    expect(preview.days).toEqual([0]);
    expect(preview.dayStarts).toEqual([null, null, null, null, null, null, DAY_MINUTES - 15]);
  });

  it("moves the bar onto the next weekday when the drag passes midnight", () => {
    const preview = sunDragPreview({
      days: [6],
      dayStarts: [null, null, null, null, null, null, 23 * 60 + 50],
      offset: 0,
      originMinute: 23 * 60 + 50,
      fromDay: 6,
      toDay: 6,
      draggedMinute: 23 * 60 + 80,
    });
    expect(preview.offset).toBe(30);
    expect(preview.days).toEqual([6]);
    expect(preview.dayStarts[0]).toBe(20);
  });

  it("moves the selected day when the pointer changes column and leaves the offset", () => {
    const preview = sunDragPreview({
      days: [0, 2],
      dayStarts: [5 * 60, null, 5 * 60, null, null, null, null],
      offset: -20,
      originMinute: 5 * 60,
      fromDay: 0,
      toDay: 1,
      draggedMinute: 5 * 60,
    });
    expect(preview.offset).toBe(-20);
    expect(preview.days).toEqual([1, 2]);
    expect(preview.dayStarts).toEqual([null, 5 * 60, 5 * 60, null, null, null, null]);
  });

  it("moves the event day of a bar that already sits on the next weekday", () => {
    const preview = sunDragPreview({
      days: [6],
      dayStarts: [15, null, null, null, null, null, null],
      offset: 360,
      originMinute: 15,
      fromDay: 0,
      toDay: 1,
      draggedMinute: 15,
    });
    expect(preview.offset).toBe(360);
    expect(preview.days).toEqual([0]);
    expect(preview.dayStarts).toEqual([null, 15, null, null, null, null, null]);
  });

  it("stops the bar when the offset reaches six hours", () => {
    const preview = sunDragPreview({
      days: [0],
      dayStarts: [100, null, null, null, null, null, null],
      offset: 350,
      originMinute: 100,
      fromDay: 0,
      toDay: 0,
      draggedMinute: 130,
    });
    expect(preview.offset).toBe(360);
    expect(preview.dayStarts[0]).toBe(110);
  });
});

describe("board gestures", () => {
  it("snaps a move onto the 5-minute grid and keeps it inside the day", () => {
    expect(moveStart(360, 7)).toBe(365);
    expect(moveStart(0, -20)).toBe(0);
    expect(moveStart(1430, 30)).toBe(1435);
    expect(draggedMinute(15, -30)).toBe(-15);
    expect(draggedMinute(1430, 20)).toBe(1450);
  });

  it("moves the grabbed day and leaves the others", () => {
    expect(moveWeekday([0, 2], 0, 1)).toEqual([1, 2]);
    expect(moveWeekday([0, 2], 0, 2)).toEqual([2]);
  });

  it("snaps a resize between 5 and 240 minutes", () => {
    expect(resizeDuration(15, 3)).toBe(20);
    expect(resizeDuration(15, 2)).toBe(15);
    expect(resizeDuration(240, 10)).toBe(240);
    expect(resizeDuration(1, 0)).toBe(5);
  });

  it("turns pointer movement into snapped minutes", () => {
    expect(snappedDelta(HOUR_PX, HOUR_PX)).toBe(60);
    expect(snappedDelta(4, HOUR_PX)).toBe(0);
  });
});

describe("site clock", () => {
  it("reads Sunday morning in Perth as the afternoon", () => {
    expect(minuteInTimeZone(sundayMorning, "Australia/Perth")).toBe(15 * 60 + 8);
    expect(weekdayInTimeZone(sundayMorning, "Australia/Perth")).toBe(6);
    expect(weekDateNumbers(sundayMorning, "Australia/Perth")).toEqual([12, 13, 14, 15, 16, 17, 18]);
  });

  it("rolls the Perth date forward near the end of the UTC day", () => {
    const late = new Date("2026-10-18T23:30:00.000Z");
    expect(weekdayInTimeZone(late, "Australia/Perth")).toBe(0);
    expect(minuteInTimeZone(late, "Australia/Perth")).toBe(7 * 60 + 30);
    expect(weekDateNumbers(late, "Australia/Perth")).toEqual([19, 20, 21, 22, 23, 24, 25]);
  });

  it("returns null for a time zone the clock cannot use", () => {
    expect(minuteInTimeZone(sundayMorning, "Not/AZone")).toBeNull();
    expect(weekdayInTimeZone(sundayMorning, "Not/AZone")).toBeNull();
    expect(weekDateNumbers(sundayMorning, "Not/AZone")).toBeNull();
  });
});

describe("scrollTopForMinute", () => {
  it("keeps midnight at the top and places a later minute below the top third", () => {
    expect(scrollTopForMinute(0, HOUR_PX, 600)).toBe(0);
    const top = scrollTopForMinute(7 * 60 + 8, HOUR_PX, 600);
    const y = ((7 * 60 + 8) / 60) * HOUR_PX;
    expect(top).toBeCloseTo(y - 180, 5);
  });
});
