import { describe, expect, it } from "vitest";
import { adoptedScheduleId, keptScheduleId } from "./selection";

describe("adoptedScheduleId", () => {
  it("returns the one id added by saving a new schedule", () => {
    expect(adoptedScheduleId(["morning"], ["morning", "created"])).toBe("created");
    expect(adoptedScheduleId([], ["created"])).toBe("created");
  });

  it("returns null when nothing new arrived or more than one id appeared", () => {
    expect(adoptedScheduleId(["morning"], ["morning"])).toBeNull();
    expect(adoptedScheduleId(["morning"], ["morning", "a", "b"])).toBeNull();
  });
});

describe("keptScheduleId", () => {
  it("keeps a selection that is still listed", () => {
    expect(keptScheduleId("morning", ["morning", "evening"])).toBe("morning");
  });

  it("leaves a blank form blank", () => {
    expect(keptScheduleId(null, ["morning"])).toBeNull();
  });

  it("falls back to the first schedule when the selected one is gone", () => {
    expect(keptScheduleId("removed", ["evening", "morning"])).toBe("evening");
    expect(keptScheduleId("removed", [])).toBeNull();
  });
});
