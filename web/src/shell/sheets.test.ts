import { describe, expect, it } from "vitest";
import { widePage } from "./sheets";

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
