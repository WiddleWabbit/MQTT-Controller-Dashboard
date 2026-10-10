import { describe, expect, it } from "vitest";
import { daylight } from "./daylight";

describe("daylight", () => {
  it("keeps the daytime light when elevation is null", () => {
    const light = daylight(null);
    expect(light.ambientColor).toBe("#f3f6fa");
    expect(light.ambientIntensity).toBeCloseTo(Math.PI * 0.62);
    expect(light.sunColor).toBe("#ffffff");
    expect(light.sunIntensity).toBeCloseTo(Math.PI * 0.85);
    expect(light.castShadow).toBe(true);
    expect(daylight(45)).toEqual(daylight(null));
  });

  it("keeps the daytime pair above the horizon and drops the shadow near it", () => {
    const low = daylight(0);
    expect(low.ambientColor).toBe("#f3f6fa");
    expect(low.ambientIntensity).toBeCloseTo(Math.PI * 0.62);
    expect(low.sunIntensity).toBeCloseTo(Math.PI * 0.85);
    expect(low.castShadow).toBe(false);
    expect(daylight(7.9).castShadow).toBe(false);
    expect(daylight(8).castShadow).toBe(true);
  });

  it("fades through twilight and holds a dim night", () => {
    const dusk = daylight(-3);
    expect(dusk.sunIntensity).toBeCloseTo(Math.PI * 0.85 * 0.5);
    expect(dusk.ambientIntensity).toBeCloseTo(Math.PI * 0.535);
    expect(dusk.ambientColor).toBe("#dce2ea");
    expect(dusk.castShadow).toBe(false);
    const night = daylight(-6);
    expect(night.ambientColor).toBe("#c5ceda");
    expect(night.ambientIntensity).toBeCloseTo(Math.PI * 0.45);
    expect(night.sunIntensity).toBe(0);
    expect(night.castShadow).toBe(false);
    expect(daylight(-90)).toEqual(night);
  });
});
