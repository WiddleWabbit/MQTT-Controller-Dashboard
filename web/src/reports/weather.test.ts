import { describe, expect, it } from "vitest";
import {
  forecastDayLabel,
  gradeLabel,
  hourAxisText,
  hourClock,
  rainText,
  rangeText,
  temperatureText,
  weatherCredit,
  weatherEmpty,
} from "./weather";

describe("weather labels", () => {
  it("names grades, temperatures, rain, and the labelled hours", () => {
    expect(gradeLabel("storm")).toBe("Storm");
    expect(gradeLabel(null)).toBe("—");
    expect(temperatureText(16.2)).toBe("16.2°C");
    expect(temperatureText(null)).toBe("—");
    expect(rainText(0)).toBe("0.0 mm");
    expect(rainText(null)).toBe("—");
    expect(rangeText(18.4, 12)).toBe("12.0°C / 18.4°C");
    expect(rangeText(18.4, null)).toBe("— / 18.4°C");
    expect(rangeText(null, 12)).toBe("12.0°C / —");
    expect(rangeText(null, null)).toBe("—");
    expect(forecastDayLabel("2026-11-07")).toBe("Sat 7 Nov");
    expect(hourClock("2026-11-06T14:00")).toBe("14:00");
    expect(hourAxisText("2026-11-06T06:00")).toBe("06:00");
    expect(hourAxisText("2026-11-06T14:00")).toBe("");
    expect(hourAxisText("2026-11-06T00:00")).toBe("00:00");
    expect(hourAxisText("2026-11-06T18:00")).toBe("18:00");
  });

  it("names a missing place and credits the forecast", () => {
    expect(weatherEmpty("no_place")).toBe("Set a place on Settings to fetch a forecast.");
    expect(weatherEmpty("no_forecast")).toBe("No forecast yet.");
    expect(weatherEmpty(null)).toBeNull();
    expect(weatherCredit(null, "UTC")).toBe("Weather data by Open-Meteo.com");
    expect(weatherCredit("2026-11-06T06:00:00.000Z", "UTC")).toBe("Weather data by Open-Meteo.com · 6 Nov 2026, 06:00");
  });
});
