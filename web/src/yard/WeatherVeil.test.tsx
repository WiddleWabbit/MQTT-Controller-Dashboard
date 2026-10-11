import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LIVE_WEATHER } from "./daylight";
import { WeatherVeil } from "./WeatherVeil";

describe("WeatherVeil", () => {
  it("draws nothing for the weather the live page requests", () => {
    expect(LIVE_WEATHER).toBe("clear");
    expect(renderToStaticMarkup(<WeatherVeil weather="clear" />)).toBe("");
    expect(renderToStaticMarkup(<WeatherVeil weather="cloud" />)).toBe("");
  });

  it("draws slanted rain, a storm flash, and stitched mist", () => {
    const rain = renderToStaticMarkup(<WeatherVeil weather="rain" />);
    expect(rain).toContain('class="drop"');
    expect(rain).toContain('class="stem"');
    expect(rain).not.toContain("flash");
    const storm = renderToStaticMarkup(<WeatherVeil weather="storm" />);
    expect(storm).toContain("heavy");
    expect(storm).toContain('class="flash"');
    expect(storm.match(/class="drop"/g)?.length ?? 0).toBeGreaterThan(rain.match(/class="drop"/g)?.length ?? 0);
    const fog = renderToStaticMarkup(<WeatherVeil weather="fog" />);
    expect(fog).toContain("fogbank");
    expect(fog).toContain("stitchTiles");
    expect(fog).not.toContain("backdrop-filter");
  });
});
