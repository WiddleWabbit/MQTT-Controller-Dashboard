import { describe, expect, it } from "vitest";
import { dayAgenda, nextRun, onNowRuns } from "./agenda";
import type { ScheduleRow } from "./form";

const perth = "Australia/Perth";
const sundayEarly = new Date("2026-10-18T06:12:00+08:00");
const sundayLate = new Date("2026-10-18T10:00:00+08:00");
const sundayAfterMidnight = new Date("2026-10-18T00:10:00+08:00");

/**
 * One stored schedule for the phone tests.
 *
 * @param patch - Fields that differ from a Sunday lawn run.
 * @returns A schedule row.
 */
function row(patch: Partial<ScheduleRow> & Pick<ScheduleRow, "id" | "name">): ScheduleRow {
  return {
    enabled: true,
    days: [6],
    start_minute: 6 * 60,
    duration_seconds: 20 * 60,
    zone_ids: ["zone-lawn"],
    pump_id: "pump-bore",
    colour: "green",
    phase: "idle",
    next_edge: null,
    ...patch,
  };
}

const lawn = row({ id: "lawn", name: "Front lawn" });
const veg = row({
  id: "veg",
  name: "Veg beds",
  start_minute: 6 * 60 + 20,
  colour: "amber",
  zone_ids: ["zone-veg"],
});

describe("onNowRuns", () => {
  it("names the run the clock is inside, with minutes left and progress", () => {
    const runs = onNowRuns([lawn, veg], sundayEarly, perth);
    expect(runs).toEqual([{ id: "lawn", name: "Front lawn", minutesLeft: 8, progress: 0.6 }]);
  });

  it("is empty when nothing is watering", () => {
    expect(onNowRuns([lawn, veg], sundayLate, perth)).toEqual([]);
  });

  it("keeps a running phase even when the clock is outside the run", () => {
    const running = row({ id: "soak", name: "Deep soak", days: [0], phase: "running", start_minute: 18 * 60 });
    const runs = onNowRuns([running], sundayEarly, perth);
    expect(runs).toEqual([{ id: "soak", name: "Deep soak", minutesLeft: null, progress: null }]);
  });

  it("is empty when the time zone cannot be read", () => {
    expect(onNowRuns([lawn], sundayEarly, "Not/AZone")).toEqual([]);
  });
});

describe("nextRun", () => {
  it("picks the next start that has not begun, including one inside three hours", () => {
    const later = nextRun([lawn, veg], sundayEarly, perth);
    expect(later?.id).toBe("veg");
    expect(later?.startMinute).toBe(6 * 60 + 20);
  });

  it("skips a disabled run and the run that is already on", () => {
    const off = row({ id: "off", name: "Off", enabled: false, start_minute: 6 * 60 + 5 });
    expect(nextRun([lawn, veg, off], sundayEarly, perth)?.id).toBe("veg");
  });

  it("walks to next week when today's runs have finished", () => {
    expect(nextRun([lawn, veg], sundayLate, perth)?.id).toBe("lawn");
  });

  it("is null when there is no enabled run", () => {
    expect(nextRun([], sundayEarly, perth)).toBeNull();
    expect(nextRun([row({ id: "off", name: "Off", enabled: false })], sundayEarly, perth)).toBeNull();
    expect(nextRun([lawn], sundayEarly, "Not/AZone")).toBeNull();
  });
});

describe("dayAgenda", () => {
  it("lists that day's runs by start", () => {
    const runs = dayAgenda([veg, lawn], 6, sundayLate, perth);
    expect(runs.map((run) => run.id)).toEqual(["lawn", "veg"]);
    expect(runs[0]?.live).toBe(false);
    expect(runs[0]?.minutesLeft).toBeNull();
  });

  it("marks the run the clock is inside", () => {
    const runs = dayAgenda([lawn, veg], 6, sundayEarly, perth);
    expect(runs[0]).toMatchObject({ id: "lawn", live: true, minutesLeft: 8 });
    expect(runs[1]?.live).toBe(false);
  });

  it("carries a midnight crossing onto the next day", () => {
    const late = row({
      id: "late",
      name: "Late",
      days: [5],
      start_minute: 23 * 60 + 30,
      duration_seconds: 60 * 60,
    });
    const sunday = dayAgenda([late], 6, sundayAfterMidnight, perth);
    expect(sunday).toHaveLength(1);
    expect(sunday[0]).toMatchObject({ id: "late", startMinute: 0, durationMinutes: 30, continues: true, live: true, minutesLeft: 20 });
    const saturday = dayAgenda([late], 5, sundayAfterMidnight, perth);
    expect(saturday[0]).toMatchObject({ startMinute: 23 * 60 + 30, durationMinutes: 30, continues: false, live: false });
  });

  it("is empty on a day with no run", () => {
    expect(dayAgenda([lawn], 0, sundayEarly, perth)).toEqual([]);
  });
});
