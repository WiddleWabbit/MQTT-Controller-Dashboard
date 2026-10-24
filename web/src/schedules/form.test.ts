import { describe, expect, it } from "vitest";
import { minuteFromClock, scheduleRequest } from "./form";

const sources = import.meta.glob("./form.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const mondayAndWednesday = [true, false, true, false, false, false, false] as const;

describe("scheduleRequest", () => {
  it("numbers Monday as 0 and converts minutes to seconds", () => {
    const body = scheduleRequest({
      name: "Morning",
      enabled: true,
      days: mondayAndWednesday,
      startMinute: 360,
      durationMinutes: 15,
      zoneIds: ["z1"],
      pumpId: "p1",
      colour: "green",
    });
    expect(body.days).toEqual([0, 2]);
    expect(body.colour).toBe("green");
    expect(body.start_minute).toBe(360);
    expect(body.duration_seconds).toBe(900);
    expect(body.zone_ids).toEqual(["z1"]);
    expect(body.pump_id).toBe("p1");
    expect(body.enabled).toBe(true);
    expect(JSON.stringify(body)).not.toContain("getDay");
  });

  it("maps one minute and four hours onto the wire limits", () => {
    const one = scheduleRequest({
      name: "Morning",
      enabled: true,
      days: mondayAndWednesday,
      startMinute: 360,
      durationMinutes: 1,
      zoneIds: ["z1"],
      pumpId: "p1",
      colour: "royal",
    });
    const four = scheduleRequest({
      name: "Morning",
      enabled: false,
      days: [false, false, false, false, false, false, true],
      startMinute: 0,
      durationMinutes: 240,
      zoneIds: ["z1"],
      pumpId: "p1",
      colour: "royal",
    });
    expect(one.duration_seconds).toBe(60);
    expect(four.duration_seconds).toBe(14400);
    expect(four.days).toEqual([6]);
    expect(four.enabled).toBe(false);
  });

  it("does not ask the runtime for a weekday", () => {
    const source = Object.values(sources).join("");
    expect(source.length).toBeGreaterThan(0);
    expect(source.includes("getDay")).toBe(false);
  });

  it("reads a clock as minutes after midnight", () => {
    expect(minuteFromClock("06:00")).toBe(360);
    expect(minuteFromClock("00:00")).toBe(0);
    expect(minuteFromClock("23:59")).toBe(1439);
    expect(minuteFromClock("24:00")).toBeNull();
  });
});
