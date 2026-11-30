import { describe, expect, it } from "vitest";
import {
  applySunPlace,
  dayLine,
  lengthLine,
  minuteFromClock,
  pumpLine,
  rainWindowLabel,
  scheduleFormError,
  scheduleRequest,
  signedSunOffset,
  startLine,
  stepClock,
  stepWhole,
  sunOffsetLabel,
  zoneLine,
} from "./form";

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
    expect(body.rain_window).toBe("off");
    expect(body.anchor).toBe("clock");
    expect(body.sun_offset_minutes).toBe(0);
    expect(JSON.stringify(body)).not.toContain("getDay");
  });

  it("sends a signed offset for sunrise and sunset", () => {
    const before = scheduleRequest({
      name: "Dawn",
      enabled: true,
      days: mondayAndWednesday,
      startMinute: 360,
      durationMinutes: 15,
      zoneIds: ["z1"],
      pumpId: "p1",
      colour: "green",
      anchor: "sunrise",
      sunOffsetMinutes: signedSunOffset(30, "before"),
    });
    expect(before.anchor).toBe("sunrise");
    expect(before.sun_offset_minutes).toBe(-30);
    expect(before.start_minute).toBe(360);
    expect(sunOffsetLabel("sunrise", -30)).toBe("30 minutes before sunrise");
    expect(sunOffsetLabel("sunset", 0)).toBe("at sunset");
    expect(sunOffsetLabel("sunset", 1)).toBe("1 minute after sunset");
    expect(
      scheduleFormError({
        name: "Dawn",
        days: mondayAndWednesday,
        start: "",
        duration: "15",
        zoneIds: ["z1"],
        pumpId: "p1",
        anchor: "sunrise",
        sunMinutes: "30",
      }),
    ).toBe("");
    expect(
      scheduleFormError({
        name: "Dawn",
        days: mondayAndWednesday,
        start: "06:00",
        duration: "15",
        zoneIds: ["z1"],
        pumpId: "p1",
        anchor: "sunset",
        sunMinutes: "361",
      }),
    ).toBe("Offset is 0 to 360 minutes.");
  });

  it("sends the chosen rain window", () => {
    const body = scheduleRequest({
      name: "Morning",
      enabled: true,
      days: mondayAndWednesday,
      startMinute: 360,
      durationMinutes: 15,
      zoneIds: ["z1"],
      pumpId: "p1",
      colour: "green",
      rainWindow: "week",
    });
    expect(body.rain_window).toBe("week");
  });

  it("describes each rain window with the site millimetres", () => {
    expect(rainWindowLabel(undefined, 0.5)).toBe("Waters even when rain is forecast.");
    expect(rainWindowLabel("day", 0.5)).toBe("Skips when that day has 0.5 mm or more.");
    expect(rainWindowLabel("three_days", 1)).toBe(
      "Skips when the day before, that day, or the day after has 1 mm or more.",
    );
    expect(rainWindowLabel("week", 2)).toBe("Skips when any of the next 7 days has 2 mm or more.");
  });

  it("rejects an incomplete schedule with the form messages", () => {
    const ready = {
      name: "Morning",
      days: mondayAndWednesday,
      start: "06:00",
      duration: "15",
      zoneIds: ["z1"],
      pumpId: "p1",
    };
    expect(scheduleFormError({ ...ready, name: " " })).toBe("Give the schedule a name.");
    expect(scheduleFormError({ ...ready, days: [false, false, false, false, false, false, false] })).toBe(
      "Choose at least one day.",
    );
    expect(scheduleFormError({ ...ready, start: "24:00" })).toBe("Choose a start time.");
    expect(scheduleFormError({ ...ready, duration: "241" })).toBe("Duration is 1 to 240 minutes.");
    expect(scheduleFormError({ ...ready, zoneIds: [] })).toBe("Choose at least one zone and a pump.");
    expect(scheduleFormError(ready)).toBe("");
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

  it("writes a line under each schedule field", () => {
    expect(dayLine([false, false, false, false, false, false, false])).toBe(
      "Choose at least one day. Each day uses this start and length.",
    );
    expect(dayLine([true, false, false, false, false, false, false])).toBe(
      "Monday. Each uses this start and length.",
    );
    expect(dayLine(mondayAndWednesday)).toBe("Monday and Wednesday. Each uses this start and length.");
    expect(dayLine([false, false, false, true, true, true, false])).toBe(
      "Thursday, Friday, and Saturday. Each uses this start and length.",
    );
    expect(startLine("clock", "07:00", "30", "before")).toBe("Starts at 07:00.");
    expect(startLine("clock", "25:00", "30", "before")).toBe("Choose a start time.");
    expect(startLine("sunrise", "06:00", "20", "before")).toBe("Starts 20 minutes before sunrise.");
    expect(startLine("sunrise", "06:00", "0", "before")).toBe("Starts at sunrise.");
    expect(startLine("sunset", "06:00", "1", "after")).toBe("Starts 1 minute after sunset.");
    expect(lengthLine("25")).toBe("Runs for 25 minutes.");
    expect(lengthLine("1")).toBe("Runs for 1 minute.");
    expect(lengthLine("")).toBe("Choose a length.");
    expect(zoneLine([])).toBe("Choose at least one zone.");
    expect(zoneLine(["Front lawn", "Side path"])).toBe("Waters Front lawn and Side path.");
    expect(zoneLine(["Front lawn", "Veggie beds", "Side path"])).toBe(
      "Waters Front lawn, Veggie beds, and Side path.",
    );
    expect(pumpLine("")).toBe("Choose a pump.");
    expect(pumpLine("House pump")).toBe("Uses House pump.");
  });

  it("steps the clock, the length, and the sun offset inside their ranges", () => {
    expect(stepClock("07:30", -15)).toBe("07:15");
    expect(stepClock("00:10", -15)).toBe("23:55");
    expect(stepClock("23:50", 15)).toBe("00:05");
    expect(stepClock("nope", 15)).toBe("nope");
    expect(stepWhole("20", 5, 1, 240)).toBe("25");
    expect(stepWhole("1", -5, 1, 240)).toBe("1");
    expect(stepWhole("358", 5, 0, 360)).toBe("360");
    expect(stepWhole("", 5, 1, 240)).toBe("6");
    expect(applySunPlace("0", "before", "before")).toEqual({ minutes: "5", side: "before" });
    expect(applySunPlace("0", "after", "after")).toEqual({ minutes: "5", side: "after" });
    expect(applySunPlace("30", "before", "after")).toEqual({ minutes: "30", side: "after" });
    expect(applySunPlace("30", "after", "at")).toEqual({ minutes: "0", side: "after" });
    expect(applySunPlace("4", "before", "before")).toEqual({ minutes: "4", side: "before" });
  });

  it("reads a clock as minutes after midnight", () => {
    expect(minuteFromClock("06:00")).toBe(360);
    expect(minuteFromClock("00:00")).toBe(0);
    expect(minuteFromClock("23:59")).toBe(1439);
    expect(minuteFromClock("24:00")).toBeNull();
  });
});
