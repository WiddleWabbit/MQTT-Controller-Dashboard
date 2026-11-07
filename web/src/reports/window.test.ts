import { describe, expect, it } from "vitest";
import {
  chosenRows,
  civilDate,
  combineTanks,
  defaultRows,
  groupedRows,
  manualNote,
  netText,
  presetRange,
  rangeInstants,
  reportPath,
  rowChoices,
  spanDays,
  spanText,
  usageCaption,
} from "./window";

const utc = "UTC";
const sydney = "Australia/Sydney";
const now = new Date("2026-11-06T12:00:00.000Z");

describe("presetRange", () => {
  it("uses today, the previous seven days, and the previous calendar month", () => {
    const today = civilDate(now, utc);
    expect(presetRange("today", now, utc)).toEqual({ start: today, end: today });
    expect(presetRange("week", now, utc)).toEqual({
      start: { year: 2026, month: 10, day: 30 },
      end: { year: 2026, month: 11, day: 5 },
    });
    expect(presetRange("month", now, utc)).toEqual({
      start: { year: 2026, month: 10, day: 1 },
      end: { year: 2026, month: 10, day: 31 },
    });
  });

  it("follows the site timezone and ends today at the current instant", () => {
    const evening = new Date("2026-11-06T14:00:00.000Z");
    expect(civilDate(evening, sydney)).toEqual({ year: 2026, month: 11, day: 7 });
    const week = presetRange("week", evening, sydney);
    expect(week).toEqual({
      start: { year: 2026, month: 10, day: 31 },
      end: { year: 2026, month: 11, day: 6 },
    });
    const instants = rangeInstants("today", { year: 2026, month: 11, day: 7 }, { year: 2026, month: 11, day: 7 }, sydney, evening);
    expect(instants?.from.toISOString()).toBe("2026-11-06T13:00:00.000Z");
    expect(instants?.to.toISOString()).toBe("2026-11-06T14:00:00.000Z");
    const lastWeek = rangeInstants("week", week.start, week.end, sydney, evening);
    expect(lastWeek?.to.toISOString()).toBe("2026-11-06T13:00:00.000Z");
    expect(lastWeek?.from.toISOString()).toBe("2026-10-30T13:00:00.000Z");
  });

  it("rejects a custom window whose end is before the start", () => {
    expect(
      rangeInstants("custom", { year: 2026, month: 11, day: 6 }, { year: 2026, month: 11, day: 5 }, utc, now),
    ).toBeNull();
  });
});

describe("spanText", () => {
  it("adds the year when the window crosses one, and on a single day in another year", () => {
    const today = { year: 2026, month: 11, day: 6 };
    expect(spanText({ year: 2026, month: 10, day: 30 }, { year: 2026, month: 11, day: 5 }, today)).toBe("30 Oct – 5 Nov");
    expect(spanText(today, today, today)).toBe("6 Nov");
    expect(spanText({ year: 2025, month: 11, day: 6 }, { year: 2025, month: 11, day: 6 }, today)).toBe("6 Nov 2025");
    expect(spanText({ year: 2025, month: 11, day: 6 }, { year: 2026, month: 11, day: 6 }, today)).toBe("6 Nov 2025 – 6 Nov 2026");
  });
});

describe("row grouping", () => {
  it("offers week after seven days and month from 28, and opens a year on month", () => {
    expect(rowChoices(7).map((item) => item.id)).toEqual(["day"]);
    expect(rowChoices(8).map((item) => item.id)).toEqual(["day", "week"]);
    expect(rowChoices(27).map((item) => item.id)).toEqual(["day", "week"]);
    expect(rowChoices(28).map((item) => item.id)).toEqual(["day", "week", "month"]);
    expect(defaultRows(7)).toBe("day");
    expect(defaultRows(27)).toBe("day");
    expect(defaultRows(28)).toBe("week");
    expect(defaultRows(364)).toBe("week");
    expect(defaultRows(365)).toBe("month");
    expect(spanDays({ year: 2026, month: 10, day: 1 }, { year: 2026, month: 10, day: 31 })).toBe(31);
    expect(chosenRows(31, null)).toBe("week");
    expect(chosenRows(31, "day")).toBe("day");
    expect(chosenRows(7, "week")).toBe("day");
  });

  it("sums a week from Monday and keeps the level at the end of the row", () => {
    const days = [
      { date: "2026-10-01", usedL: 1, gainedL: 0, heldL: 10 },
      { date: "2026-10-04", usedL: 2, gainedL: 4, heldL: 8 },
      { date: "2026-10-05", usedL: 4, gainedL: 0, heldL: 7 },
      { date: "2026-11-02", usedL: 1, gainedL: 0, heldL: 6 },
    ];
    expect(groupedRows(days, "week", false).map((row) => [row.label, row.usedL, row.gainedL, row.heldL])).toEqual([
      ["1 Oct – 4 Oct", 3, 4, 8],
      ["5 Oct", 4, 0, 7],
      ["2 Nov", 1, 0, 6],
    ]);
    expect(groupedRows(days, "month", false).map((row) => [row.label, row.usedL, row.heldL])).toEqual([
      ["Oct 2026", 7, 7],
      ["Nov 2026", 1, 6],
    ]);
  });

  it("treats an unknown tank level as an unknown total", () => {
    const rows = combineTanks(
      [
        { id: "house", days: [{ date: "2026-11-02", gainedL: 5, usedL: 2, endL: 10 }] },
        { id: "shed", days: [{ date: "2026-11-02", gainedL: 1, usedL: 4, endL: null }] },
      ],
      new Set(["house", "shed"]),
    );
    expect(rows).toEqual([{ date: "2026-11-02", usedL: 6, gainedL: 6, heldL: null }]);
    expect(combineTanks([{ id: "house", days: rows.map((row) => ({ ...row, endL: row.heldL, gainedL: row.gainedL, usedL: row.usedL })) }], new Set())).toEqual([]);
  });
});

describe("report copy", () => {
  it("signs the net and points a long usage chart at gain and loss", () => {
    expect(netText(80, 30)).toBe("+50 L");
    expect(netText(30, 80)).toBe("−50 L");
    expect(usageCaption(false, false)).toContain("Gain / loss shows the top-ups.");
    expect(manualNote(1, 200, 2)).toBe("One manual run in this window used 200 L and 2 pump cycles. It is not part of a schedule.");
    expect(manualNote(0, 0, 0)).toBeNull();
  });

  it("asks for the window without shortening the series", () => {
    const path = reportPath(new Date("2026-10-30T00:00:00.000Z"), new Date("2026-11-06T00:00:00.000Z"));
    const url = new URL(path, "http://local");
    expect(url.pathname).toBe("/api/reports");
    expect(url.searchParams.get("from")).toBe("2026-10-30T00:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-11-06T00:00:00.000Z");
  });
});
