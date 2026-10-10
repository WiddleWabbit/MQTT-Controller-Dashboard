import { describe, expect, it } from "vitest";
import { daylight } from "./daylight";

describe("daylight", () => {
  it("keeps the daytime light when elevation is null", () => {
    const light = daylight(null);
    expect(light.ambientColor).toBe("#f3f6fa");
    expect(light.ambientIntensity).toBeCloseTo(Math.PI * 0.62);
    expect(light.sunColor).toBe("#ffffff");
    expect(light.sunIntensity).toBeCloseTo(Math.PI * 0.85);
    expect(daylight(45)).toEqual(daylight(null));
  });
});
