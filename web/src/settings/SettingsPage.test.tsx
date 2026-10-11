import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettingsPage } from "./SettingsPage";

describe("SettingsPage", () => {
  it("shows the time zone and empty coordinates until login", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={{ timezone: "UTC", latitude: null, longitude: null }}
        authenticated={false}
        style="infographic"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain("Time zone UTC");
    expect(html).toContain("Latitude not set");
    expect(html).toContain("Longitude not set");
    expect(html).not.toContain("Save site");
    expect(html).toContain('aria-label="Style"');
    expect(html).toContain("Infographic");
    expect(html).toContain("Pale");
  });

  it("offers the three fields once signed in", () => {
    const html = renderToStaticMarkup(
      <SettingsPage
        site={{ timezone: "Australia/Sydney", latitude: -33.5, longitude: 151.25 }}
        authenticated={true}
        style="pale"
        onStyle={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Time zone"');
    expect(html).toContain('aria-label="Latitude"');
    expect(html).toContain('aria-label="Longitude"');
    expect(html).toContain("Australia/Sydney");
    expect(html).toContain("-33.5");
    expect(html).toContain("151.25");
    expect(html).toContain("Save site");
    expect(html).not.toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain('aria-label="Style"');
    expect(html).toContain("Infographic");
    expect(html).toContain("Pale");
    expect(html).toContain('value="pale"');
  });
});
