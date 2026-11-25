import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportsPage, type ReportBody } from "./ReportsPage";
import type { ScheduleRow } from "../schedules/form";
import type { WeatherBody } from "./weather";

const now = new Date("2026-11-06T12:00:00.000Z");

const report: ReportBody = {
  timezone: "UTC",
  tanks: [
    {
      id: "house",
      name: "House",
      colour: "blue",
      days: [{ date: "2026-11-02", gained_l: 80, used_l: 30, end_l: 500 }],
    },
  ],
  runs: [
    {
      schedule_id: "lawn",
      start: "2026-11-02T00:00:00.000Z",
      water_l: 55,
      cycles: 1,
      on_seconds: 1200,
    },
  ],
  manual: { runs: 1, water_l: 12, cycles: 2, on_seconds: 600 },
};

const lawn: ScheduleRow = {
  id: "lawn",
  name: "Front lawn",
  enabled: true,
  days: [5, 6],
  start_minute: 7 * 60,
  duration_seconds: 1200,
  zone_ids: ["zone-garden"],
  pump_id: "pump-house",
  colour: "royal",
  phase: "idle",
  next_edge: null,
};

describe("ReportsPage", () => {
  it("opens last week on water usage with Current as the first card", () => {
    const html = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[lawn]} report={report} />,
    );
    expect(html).toContain("Reports");
    expect(html).toContain("Last week");
    expect(html).toContain("30 Oct – 5 Nov");
    expect(html).toContain("Water usage");
    expect(html).toContain("Schedules");
    expect(html.indexOf(">Current<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Current<")).toBeLessThan(html.indexOf(">Gained<"));
    expect(html).toContain("500 L");
    expect(html).toContain('class="pos"');
    expect(html).toContain("+50 L");
    expect(html).toContain("Usage");
    expect(html).toContain("Gain / loss");
    expect(html).toContain("Supply");
    expect(html).toContain("House");
    expect(html).toContain("#6aaee6");
    expect(html).toContain("2 Nov\nHouse 30 L\nGained 80 L");
    expect(html).toContain('class="callout"');
    expect(html).toContain("In the tanks");
    expect(html).toContain(">Day<");
    expect(html).not.toContain('aria-label="Table rows">Week');
    expect(html).toContain("Today");
    expect(html).toContain("Last month");
    expect(html).toContain("Custom");
    expect(html).not.toContain("The end is before the start.");
    expect(html).not.toContain("disabled");
  });

  it("asks for a tank when none are ticked and for a window when the read is empty", () => {
    const none = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[]} report={{ ...report, tanks: [] }} />,
    );
    expect(none).toContain("Choose a tank.");
    const empty = renderToStaticMarkup(
      <ReportsPage
        timeZone="UTC"
        now={now}
        schedules={[]}
        report={{ ...report, tanks: [{ id: "house", name: "House", colour: "blue", days: [] }] }}
      />,
    );
    expect(empty).toContain("Nothing in this window.");
  });

  it("compares schedules and lists runs, with manual use as a footnote", () => {
    const html = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[lawn]} report={report} initialTab="schedules" />,
    );
    expect(html).toContain("Avg water per run");
    expect(html).toContain("Avg cycles per run");
    expect(html).toContain("Avg pump on per run");
    expect(html).toContain("Front lawn");
    expect(html).toContain("55 L");
    expect(html).toContain("20 min");
    expect(html).toContain("The cards average every selected run. The bars are each schedule on its own.");
    expect(html).toContain(">Runs<");
    expect(html).toContain("Pump on");
    expect(html).toContain("One manual run in this window used 12 L and 2 pump cycles. It is not part of a schedule.");
    const bare = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[]} report={{ ...report, runs: [] }} initialTab="schedules" />,
    );
    expect(bare).toContain("Choose a schedule.");
  });

  it("shows today's hours and greys out the date control", () => {
    const html = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[]} weather={weather} initialTab="weather" />,
    );
    expect(html).toContain("Weather");
    expect(html).toContain('disabled=""');
    expect(html).toContain("Last week");
    expect(html).toContain("16.2°C");
    expect(html).toContain("Now · Rain");
    expect(html).toContain("12.0°C / 18.4°C");
    expect(html).toContain("Temperature Today");
    expect(html).toContain('class="forecast"');
    expect(html).toContain("Rain today");
    expect(html).toContain("6.2 mm");
    expect(html).toContain("Rain ahead");
    expect(html).toContain("9.6 mm");
    expect(html).toContain("06:00");
    expect(html.indexOf("06:00")).toBeLessThan(html.indexOf("14:00"));
    expect(html).toContain("Cloud");
    expect(html).toContain("1.1 mm");
    expect(html).toContain("Each bar is the rain in that hour.");
    expect(html).toContain("The line is the temperature.");
    expect(html).toContain("Rain and temperature through today");
    expect(html).toContain("06:00\nRain 0.0 mm\nTemperature 12.5°C");
    expect(html).toContain("14:00\nRain 1.1 mm\nTemperature 16.2°C");
    expect(html).toContain(">Temperature<");
    expect(html).toContain("Weather data by Open-Meteo.com · 6 Nov 2026, 06:00");
    expect(html).not.toContain("Usage");
    const days = renderToStaticMarkup(
      <ReportsPage
        timeZone="UTC"
        now={now}
        schedules={[]}
        weather={weather}
        initialTab="weather"
        initialWeatherChart="days"
      />,
    );
    expect(days.indexOf("Sat 7 Nov")).toBeLessThan(days.indexOf("Sun 8 Nov"));
    expect(days).toContain("Each bar is the rain on that day.");
    expect(days).toContain("The lines are the low and the high.");
    expect(days).toContain("Rain and temperature on coming days");
    expect(days).toContain("Sat 7 Nov\nRain 0.0 mm\nLow 11.0°C\nHigh 20.1°C");
    expect(days).toContain(">Low<");
    expect(days).toContain(">High<");
    expect(days).toContain("3.4 mm");
    expect(days).toContain("9.6 mm");
    expect(days).not.toContain(">06:00<");
    expect(days).not.toContain("Each bar is the rain in that hour.");
  });

  it("names a missing forecast, a missing hour, and a forecast with no further days", () => {
    const place = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[]} weather={{ ...weather, reason: "no_place" }} initialTab="weather" />,
    );
    expect(place).toContain("Set a place on Settings to fetch a forecast.");
    expect(place).not.toContain("Rain ahead");
    const none = renderToStaticMarkup(
      <ReportsPage timeZone="UTC" now={now} schedules={[]} weather={{ ...weather, reason: "no_forecast" }} initialTab="weather" />,
    );
    expect(none).toContain("No forecast yet.");
    const quiet = renderToStaticMarkup(
      <ReportsPage
        timeZone="UTC"
        now={now}
        schedules={[]}
        weather={{ ...weather, now: null, hours: [], hour_rain_mm: null }}
        initialTab="weather"
      />,
    );
    expect(quiet).toContain("No hours for today.");
    expect(quiet).toContain(">Now<");
    const later = renderToStaticMarkup(
      <ReportsPage
        timeZone="UTC"
        now={now}
        schedules={[]}
        weather={{ ...weather, days: [], coming_rain_mm: null }}
        initialTab="weather"
        initialWeatherChart="days"
      />,
    );
    expect(later).toContain("No further days in this forecast.");
  });
});

const weather: WeatherBody = {
  timezone: "UTC",
  fetched_at: "2026-11-06T06:00:00.000Z",
  reason: null,
  now: { grade: "rain", temperature_c: 16.2, precipitation_mm: 0.4 },
  today: {
    date: "2026-11-06",
    grade: "rain",
    temperature_min_c: 12,
    temperature_max_c: 18.4,
    precipitation_mm: 6.2,
  },
  hours: [
    { time: "2026-11-06T06:00", grade: "cloud", temperature_c: 12.5, precipitation_mm: 0 },
    { time: "2026-11-06T14:00", grade: "rain", temperature_c: 16.2, precipitation_mm: 1.1 },
  ],
  days: [
    { date: "2026-11-07", grade: "cloud", temperature_min_c: 11, temperature_max_c: 20.1, precipitation_mm: 0 },
    { date: "2026-11-08", grade: "clear", temperature_min_c: 10, temperature_max_c: 22, precipitation_mm: 3.4 },
  ],
  rain_ahead_mm: 9.6,
  coming_rain_mm: 3.4,
  hour_rain_mm: 1.1,
};
