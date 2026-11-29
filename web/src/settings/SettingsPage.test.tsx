import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_SITE } from "../schedules/form";
import { SettingsPage } from "./SettingsPage";

describe("SettingsPage", () => {
  it("shows the time zone and empty coordinates until login", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={DEFAULT_SITE}
        authenticated={false}
        style="infographic"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain("Time zone UTC");
    expect(html).not.toContain('aria-label="Time zone"');
    expect(html).toContain("Latitude not set");
    expect(html).toContain("Longitude not set");
    expect(html).toContain("Keep history 5 years");
    expect(html).toContain("Keep messages 2 weeks");
    expect(html).not.toContain(">Save<");
    expect(html).toContain('aria-label="Style"');
    expect(html).toContain("Infographic");
    expect(html).toContain("Pale");
    expect(html).toContain('role="tablist"');
    expect(html).toContain("Pumps repeat Every minute");
    expect(html).toContain("Clear after 2 hours");
    expect(html).toContain("Log in to change the site, the weather, and the command settings.");
    expect(html).not.toContain('class="notice"');
    expect(html).toContain("On the yard Shown");
    expect(html).toContain("Rain from 0.5 mm");
    expect(html).toContain("Fetching On");
    expect(html).toContain("Every 6 hours");
    expect(html).toContain("Last fetched Not fetched yet");
    expect(html).not.toContain("Last attempt failed");
    expect(html).toContain("Weather data by Open-Meteo.com");
  });

  it("offers the site fields and the command settings once signed in", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={{ ...DEFAULT_SITE, timezone: "Australia/Sydney", latitude: -33.5, longitude: 151.25 }}
        authenticated={true}
        style="pale"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('<select aria-label="Time zone"');
    expect(html).toContain('value="Australia/Sydney" selected=""');
    expect(html).toContain(">Sydney</option>");
    expect(html).toContain(">Perth</option>");
    expect(html).toContain(">Lord Howe</option>");
    expect(html).not.toContain('placeholder="Australia/Sydney"');
    expect(html).toContain('aria-label="Latitude"');
    expect(html).toContain('aria-label="Longitude"');
    expect(html).toContain('aria-label="Keep history"');
    expect(html).toContain('aria-label="Keep messages"');
    expect(html).toContain("20 years");
    expect(html).toContain("52 weeks");
    expect(html).toContain("Australia/Sydney");
    expect(html).toContain("-33.5");
    expect(html).toContain("151.25");
    expect(html).toContain(">Save<");
    expect(html).not.toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain('aria-label="Style"');
    expect(html).toContain('value="pale"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-label="Pump command repeat"');
    expect(html).toContain('aria-label="Solenoid command repeat"');
    expect(html).toContain('aria-label="Clear manual overrides after"');
    expect(html).toContain("Every 15 seconds");
    expect(html).toContain("Every 10 minutes");
    expect(html).toContain("Keep repeating");
    expect(html).toContain("Send once");
    expect(html).toContain("2 hours");
    expect(html).toContain("The board turns every pump off 3 minutes");
    expect(html).toContain("One command sets every zone on that module.");
    expect(html).toContain('aria-selected="true">Site');
    expect(html).toContain('aria-label="Weather on the yard"');
    expect(html).toContain('aria-label="Minimum rain on the yard"');
    expect(html).toContain('value="0.5"');
    expect(html).toContain("Less than that, or no rainfall figure, draws cloud.");
    expect(html).toContain('aria-label="Fetching the forecast"');
    expect(html).toContain('aria-label="Forecast fetch"');
    expect(html).toContain(">Show<");
    expect(html).toContain(">Hide<");
    expect(html).toContain(">1 day<");
    expect(html).toContain("Weather data by Open-Meteo.com");
  });

  it("names a known time zone and hides the select until login", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={{ ...DEFAULT_SITE, timezone: "Australia/Sydney" }}
        authenticated={false}
        style="infographic"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain("Time zone Sydney");
    expect(html).not.toContain('aria-label="Time zone"');
  });

  it("keeps a stored time zone that is not in the list", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={{ ...DEFAULT_SITE, timezone: "Asia/Singapore" }}
        authenticated={true}
        style="infographic"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html.split('value="Asia/Singapore"').length - 1).toBe(1);
    expect(html).toContain('value="Asia/Singapore" selected=""');
    expect(html).toContain(">Asia/Singapore</option>");
  });

  it("can open on the MQTT tab", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={DEFAULT_SITE}
        authenticated={true}
        style="infographic"
        initialTab="mqtt"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('aria-selected="true">MQTT');
    expect(html).toContain('aria-selected="false">Site');
    expect(html).toMatch(/aria-label="Site"[^>]*hidden/);
    expect(html).not.toMatch(/aria-label="MQTT"[^>]*hidden/);
  });

  it("can open on the Weather tab", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={{
          ...DEFAULT_SITE,
          timezone: "Asia/Singapore",
          weather_shown: false,
          weather_fetch: false,
          weather_interval_hours: 24,
          weather_rain_mm: 2,
          weather_fetched_at: "2026-11-18T06:30:00+00:00",
          weather_failed_at: "2026-11-18T07:30:00+00:00",
          weather_failure: "Timed out",
        }}
        authenticated={false}
        style="infographic"
        initialTab="weather"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('aria-selected="true">Weather');
    expect(html).toContain("On the yard Hidden");
    expect(html).toContain("Rain from 2 mm");
    expect(html).toContain("Fetching Off");
    expect(html).toContain("Every 1 day");
    expect(html).toContain("Last fetched 18 Nov 2026, 14:30");
    expect(html).toContain("Last attempt failed 18 Nov 2026, 15:30. Timed out");
    expect(html).toMatch(/aria-label="Site"[^>]*hidden/);
    expect(html).not.toMatch(/aria-label="Weather"[^>]*hidden/);
  });
});
