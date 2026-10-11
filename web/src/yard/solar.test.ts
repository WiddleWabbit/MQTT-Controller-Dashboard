import { describe, expect, it } from "vitest";
import { SOLAR_SAMPLE_MS, solarPosition } from "./solar";

/** NREL/TP-560-34302 Golden example: 2003-10-17 19:30:30 UTC. */
const SPA_AT = new Date("2003-10-17T19:30:30Z");
const SPA_LATITUDE = 39.742476;
const SPA_LONGITUDE = -105.1786;
const SPA_ELEVATION = 90 - 50.11162;
const SPA_AZIMUTH = 194.34024;

describe("solarPosition", () => {
  it("matches the NREL example within half a degree", () => {
    const position = solarPosition(SPA_AT, SPA_LATITUDE, SPA_LONGITUDE);
    expect(position).not.toBeNull();
    expect(position?.elevation).toBeCloseTo(SPA_ELEVATION, 0);
    expect(Math.abs((position?.elevation ?? 0) - SPA_ELEVATION)).toBeLessThanOrEqual(0.5);
    expect(Math.abs((position?.azimuth ?? 0) - SPA_AZIMUTH)).toBeLessThanOrEqual(0.5);
  });

  it("returns null when either coordinate is missing", () => {
    expect(solarPosition(SPA_AT, null, null)).toBeNull();
    expect(solarPosition(SPA_AT, SPA_LATITUDE, null)).toBeNull();
    expect(solarPosition(SPA_AT, null, SPA_LONGITUDE)).toBeNull();
  });

  it("is below the horizon at the same place twelve hours earlier", () => {
    const position = solarPosition(new Date("2003-10-17T07:30:30Z"), SPA_LATITUDE, SPA_LONGITUDE);
    expect(position).not.toBeNull();
    expect(position?.elevation).toBeLessThan(0);
  });

  it("samples about once a minute", () => {
    expect(SOLAR_SAMPLE_MS).toBe(60_000);
  });
});
