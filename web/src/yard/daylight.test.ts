import { describe, expect, it } from "vitest";
import { LIVE_WEATHER, applyWeather, daylight, skyWash, yardWeather } from "./daylight";

const DAY_AMBIENT = Math.PI * 0.22;
const DAY_SUN = Math.PI * 0.38;
const MOON_AMBIENT = Math.PI * 0.18;
const MOON_SUN = Math.PI * 0.22;
const FILL = Math.PI * 0.48;

/**
 * Channel distance between two `#rrggbb` colours.
 *
 * @param left - First colour.
 * @param right - Second colour.
 * @returns Sum of absolute channel differences.
 */
function channelGap(left: string, right: string): number {
  return [0, 1, 2].reduce((total, index) => {
    const a = Number.parseInt(left.slice(1 + index * 2, 3 + index * 2), 16);
    const b = Number.parseInt(right.slice(1 + index * 2, 3 + index * 2), 16);
    return total + Math.abs(a - b);
  }, 0);
}

/**
 * One channel of a `#rrggbb` colour.
 *
 * @param hex - Colour.
 * @param index - 0 red, 1 green, 2 blue.
 * @returns The channel, 0 to 255.
 */
function channel(hex: string, index: number): number {
  return Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
}

describe("daylight", () => {
  it("keeps the high-sun daytime pair when the sun is unknown or well up", () => {
    const day = daylight(null);
    expect(day.ambientColor).toBe("#f6f3ec");
    expect(day.ambientIntensity).toBeCloseTo(DAY_AMBIENT);
    expect(day.sunColor).toBe("#fff6e8");
    expect(day.sunIntensity).toBeCloseTo(DAY_SUN);
    expect(channel(day.sunColor, 0)).toBeGreaterThan(channel(day.sunColor, 2));
    expect(day.fillSky).toBe("#f7f3ea");
    expect(day.fillGround).toBe("#e6d9cc");
    expect(day.fillIntensity).toBeCloseTo(FILL);
    expect(day.castShadow).toBe(true);
    expect(day.shadowRadius).toBe(3);
    expect(day.aim).toBeNull();
    expect(daylight({ elevation: 45, azimuth: 0 })).toEqual(day);
    expect(daylight({ elevation: 18, azimuth: 90 })).toEqual(day);
    expect(daylight({ elevation: 15, azimuth: 270 })).toEqual(day);
    expect(daylight({ elevation: 70, azimuth: 180 })).toEqual(day);
  });

  it("keeps an eastern sun in sunrise after a western sun has reached day", () => {
    const day = daylight(null);
    const east = daylight({ elevation: 16, azimuth: 90 });
    const west = daylight({ elevation: 16, azimuth: 270 });
    const south = daylight({ elevation: 16, azimuth: 180 });
    expect(west).toEqual(day);
    expect(east.sunColor).not.toBe("#ffffff");
    expect(south.sunColor).toBe(east.sunColor);
    expect(south).toEqual(east);
  });

  it("keeps a low sun warm, with the key above the daytime sun and a shadow held at 8°", () => {
    const sunrise = daylight({ elevation: 0, azimuth: 90 });
    const sunset = daylight({ elevation: 0, azimuth: 270 });
    expect(sunrise.sunColor).not.toBe(sunset.sunColor);
    expect(sunrise.sunColor).not.toBe("#ffffff");
    expect(sunset.sunColor).not.toBe("#ffffff");
    expect(sunrise.sunIntensity).toBeGreaterThan(DAY_SUN);
    expect(sunrise.sunIntensity).toBeLessThan(Math.PI * 0.5);
    expect(sunrise.fillIntensity).toBeCloseTo(FILL);
    expect(sunrise.fillSky).not.toBe(daylight(null).fillSky);
    expect(sunset.fillSky).not.toBe(sunrise.fillSky);
    expect(channel(sunrise.fillSky, 0)).toBeGreaterThan(channel(sunrise.fillSky, 2) + 40);
    expect(sunrise.ambientIntensity).toBeLessThan(MOON_AMBIENT);
    expect(sunrise.sunIntensity).toBeGreaterThan(sunrise.ambientIntensity * 2);
    expect(sunrise.castShadow).toBe(true);
    expect(sunset.castShadow).toBe(true);
    expect(sunrise.aim).toEqual({ elevation: 8, azimuth: 90 });
    expect(sunset.aim).toEqual({ elevation: 8, azimuth: 270 });
    expect(daylight({ elevation: 7.9, azimuth: 90 }).aim).toEqual({ elevation: 8, azimuth: 90 });
    expect(daylight({ elevation: 8, azimuth: 90 }).aim).toBeNull();
    expect(daylight({ elevation: 8, azimuth: 90 }).castShadow).toBe(true);
  });

  it("uses a dim moon opposite the sun once the sun is fully down", () => {
    const deep = daylight({ elevation: -90, azimuth: 10 });
    const edge = daylight({ elevation: -8, azimuth: 10 });
    expect(deep.ambientColor).toBe("#c5ceda");
    expect(deep.ambientIntensity).toBeCloseTo(MOON_AMBIENT);
    expect(deep.sunColor).toBe("#d5e4f5");
    expect(deep.sunIntensity).toBeCloseTo(MOON_SUN);
    expect(deep.fillSky).toBe("#e7eef6");
    expect(deep.fillGround).toBe("#c5d0dc");
    expect(deep.castShadow).toBe(true);
    expect(deep.shadowRadius).toBe(12);
    expect(deep.aim).toEqual({ elevation: 55, azimuth: 190 });
    expect(edge.ambientColor).toBe(deep.ambientColor);
    expect(edge.sunColor).toBe(deep.sunColor);
    expect(edge.sunIntensity).toBeCloseTo(deep.sunIntensity);
    expect(edge.aim).toEqual({ elevation: 8, azimuth: 190 });
    expect(daylight({ elevation: -10, azimuth: 0 }).aim).toEqual({ elevation: 10, azimuth: 180 });
  });

  it("matches the moon and the day grades at the blend edges", () => {
    const day = daylight(null);
    const moon = daylight({ elevation: -8, azimuth: 90 });
    const aboveNight = daylight({ elevation: -7.9, azimuth: 90 });
    const belowDay = daylight({ elevation: 17.9, azimuth: 90 });
    expect(Math.abs(aboveNight.sunIntensity - moon.sunIntensity)).toBeLessThan(0.02);
    expect(Math.abs(aboveNight.ambientIntensity - moon.ambientIntensity)).toBeLessThan(0.02);
    expect(channelGap(aboveNight.sunColor, moon.sunColor)).toBeLessThan(8);
    expect(Math.abs(belowDay.sunIntensity - day.sunIntensity)).toBeLessThan(0.05);
    expect(channelGap(belowDay.sunColor, day.sunColor)).toBeLessThan(12);
    expect(daylight({ elevation: 18, azimuth: 90 })).toEqual(day);
    const shallow = daylight({ elevation: -8, azimuth: 40 });
    const deeper = daylight({ elevation: -40, azimuth: 40 });
    expect(shallow.sunColor).toBe(deeper.sunColor);
    expect(shallow.ambientColor).toBe(deeper.ambientColor);
    expect(shallow.sunIntensity).toBeCloseTo(deeper.sunIntensity);
    expect(shallow.aim?.elevation).toBe(8);
    expect(deeper.aim?.elevation).toBe(40);
  });
});

describe("skyWash", () => {
  it("is the day plate when the sun is unknown or already up", () => {
    expect(skyWash(null)).toEqual({ t: 1, warmth: 0, band: null });
    expect(skyWash({ elevation: 40, azimuth: 180 })).toEqual({ t: 1, warmth: 0, band: null });
    expect(skyWash({ elevation: 18, azimuth: 90 })).toEqual({ t: 1, warmth: 0, band: null });
    expect(skyWash({ elevation: 15, azimuth: 270 })).toEqual({ t: 1, warmth: 0, band: null });
    expect(skyWash({ elevation: 16, azimuth: 270 })).toEqual({ t: 1, warmth: 0, band: null });
  });

  it("is the night plate at and below -8°", () => {
    expect(skyWash({ elevation: -8, azimuth: 90 })).toEqual({ t: 0, warmth: 0, band: null });
    expect(skyWash({ elevation: -90, azimuth: 0 })).toEqual({ t: 0, warmth: 0, band: null });
  });

  it("peaks at the middle of the same window the lights use", () => {
    expect(skyWash({ elevation: 5, azimuth: 90 })).toEqual({ t: 0.5, warmth: 1, band: "sunrise" });
    expect(skyWash({ elevation: 5, azimuth: 180 })).toEqual({ t: 0.5, warmth: 1, band: "sunrise" });
    expect(skyWash({ elevation: 3.5, azimuth: 270 })).toEqual({ t: 0.5, warmth: 1, band: "sunset" });
    const late = skyWash({ elevation: 16, azimuth: 90 });
    expect(late.band).toBe("sunrise");
    expect(late.t).toBeCloseTo(24 / 26);
    expect(late.warmth).toBeCloseTo(Math.sin((24 / 26) * Math.PI));
    expect(late.warmth).toBeGreaterThan(0);
    expect(late.warmth).toBeLessThan(1);
    const horizon = skyWash({ elevation: 0, azimuth: 90 });
    expect(horizon.band).toBe("sunrise");
    expect(horizon.t).toBeCloseTo(8 / 26);
    expect(horizon.warmth).toBeCloseTo(Math.sin((8 / 26) * Math.PI));
    expect(horizon.warmth).toBeLessThan(1);
  });
});

describe("applyWeather", () => {
  const day = daylight(null);

  it("leaves clear unchanged, which is the fallback when the snapshot has no weather", () => {
    expect(LIVE_WEATHER).toBe("clear");
    expect(yardWeather(undefined)).toBe("clear");
    expect(yardWeather(null)).toBe("clear");
    expect(yardWeather("rain")).toBe("rain");
    expect(yardWeather("other")).toBe("clear");
    expect(applyWeather(day, "clear")).toEqual(day);
  });

  it("softens cloud, darkens rain, darkens storm further, and lifts fog without a shadow", () => {
    const cloud = applyWeather(day, "cloud");
    const rain = applyWeather(day, "rain");
    const storm = applyWeather(day, "storm");
    const fog = applyWeather(day, "fog");
    expect(cloud.sunIntensity).toBeCloseTo(day.sunIntensity * 0.72);
    expect(cloud.shadowRadius).toBe(day.shadowRadius + 4);
    expect(rain.sunIntensity).toBeCloseTo(day.sunIntensity * 0.55);
    expect(rain.ambientColor).not.toBe(day.ambientColor);
    expect(storm.sunIntensity).toBeCloseTo(day.sunIntensity * 0.35);
    expect(storm.sunIntensity).toBeLessThan(rain.sunIntensity);
    expect(storm.ambientColor).not.toBe(rain.ambientColor);
    expect(fog.sunIntensity).toBeCloseTo(day.sunIntensity * 0.4);
    expect(fog.ambientIntensity).toBeCloseTo(Math.PI * 0.25);
    expect(fog.ambientIntensity).toBeGreaterThan(day.ambientIntensity);
    expect(fog.fillIntensity).toBeCloseTo(day.fillIntensity);
    expect(fog.castShadow).toBe(false);
    expect(fog.shadowRadius).toBeGreaterThanOrEqual(10);
  });
});
