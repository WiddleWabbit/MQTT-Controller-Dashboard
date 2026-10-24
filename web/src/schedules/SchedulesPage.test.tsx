import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SceneObject } from "../yard/types";
import { SchedulesPage } from "./SchedulesPage";
import type { ScheduleRow, SiteSettings } from "./form";

const zone: SceneObject = {
  id: "zone-garden",
  type: "zone",
  name: "Garden",
  position: { x: 0, y: 0, z: 0 },
  size: { x: 4, y: 1, z: 4 },
  facing: 0,
  colour: "green",
};

const pump: SceneObject = {
  id: "pump-house",
  type: "pump",
  name: "House pump",
  position: { x: 1, y: 0, z: 0 },
  size: { x: 2, y: 1, z: 2 },
  facing: 0,
  colour: "amber",
};

const morning: ScheduleRow = {
  id: "morning",
  name: "Morning",
  enabled: true,
  days: [0, 2],
  start_minute: 360,
  duration_seconds: 900,
  zone_ids: ["zone-garden"],
  pump_id: "pump-house",
  phase: "idle",
  next_edge: "2026-10-06T06:00:00+00:00",
};

const utc: SiteSettings = { timezone: "UTC", latitude: null, longitude: null };

describe("SchedulesPage", () => {
  it("banners UTC and stays read-only until login", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[morning]}
        site={utc}
        objects={[zone, pump]}
        authenticated={false}
        onSave={() => undefined}
        onDelete={() => undefined}
        onSite={() => undefined}
      />,
    );
    expect(html).toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain("Morning");
    expect(html).toContain("Monday, Wednesday");
    expect(html).toContain("06:00");
    expect(html).toContain("15 min");
    expect(html).toContain("Garden");
    expect(html).toContain("House pump");
    expect(html).toContain("idle");
    expect(html).toContain("Next 2026-10-06T06:00:00+00:00");
    expect(html).toContain('data-day="0"');
    expect(html).toContain('data-day="6"');
    expect(html).not.toContain(">Save<");
    expect(html).not.toContain(">Delete<");
    expect(html).not.toContain('aria-label="New run"');
    expect(html).not.toContain("Australia/Sydney");
  });

  it("offers the form and a time zone field once signed in", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[morning]}
        site={utc}
        objects={[zone, pump]}
        authenticated={true}
        onSave={() => undefined}
        onDelete={() => undefined}
        onSite={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Time zone"');
    expect(html).toContain("Australia/Sydney");
    expect(html).toContain('aria-label="Monday"');
    expect(html).toContain('aria-label="Zones"');
    expect(html).toContain('aria-label="Pump"');
    expect(html).toContain('aria-label="Duration"');
    expect(html).toContain(">Save<");
    expect(html).toContain(">Delete<");
    expect(html).toContain('aria-label="New run"');
    expect(html).not.toContain(">New run<");
  });

  it("hides the banner once a time zone is set", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[]}
        site={{ timezone: "Australia/Sydney", latitude: null, longitude: null }}
        objects={[]}
        authenticated={false}
        onSave={() => undefined}
        onDelete={() => undefined}
        onSite={() => undefined}
      />,
    );
    expect(html).not.toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain("No schedules yet.");
  });
});
