import { describe, expect, it } from "vitest";
import { scheduleListVisible, widePage } from "./sheets";

describe("widePage", () => {
  it("gives Hardware and Schedules the full width beside the rail", () => {
    expect(widePage("hardware")).toBe(true);
    expect(widePage("schedules")).toBe(true);
  });

  it("keeps the yard, the object pages, and settings on the narrow card", () => {
    for (const page of ["yard", "tank", "zone", "pump", "controller", "settings"]) {
      expect(widePage(page)).toBe(false);
    }
  });
});

describe("scheduleListVisible", () => {
  it("keeps the list current on the Schedules page", () => {
    expect(scheduleListVisible("schedules", false)).toBe(true);
    expect(scheduleListVisible("schedules", true)).toBe(true);
  });

  it("keeps the list current while the summary is open on a narrow page", () => {
    for (const page of ["yard", "tank", "zone", "pump", "controller", "settings"]) {
      expect(scheduleListVisible(page, true)).toBe(true);
    }
  });

  it("leaves the list alone when the summary is shut or Hardware hides it", () => {
    expect(scheduleListVisible("yard", false)).toBe(false);
    expect(scheduleListVisible("settings", false)).toBe(false);
    expect(scheduleListVisible("hardware", true)).toBe(false);
    expect(scheduleListVisible("hardware", false)).toBe(false);
  });
});
