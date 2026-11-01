import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SceneObject } from "../yard/types";
import { SchedulesPage, shouldApplyAgendaFocus } from "./SchedulesPage";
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
  colour: "amber",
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
    expect(html).not.toContain('aria-label="Colour"');
    expect(html).toContain("#c47a24");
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
    expect(html).toContain('class="add-btn" aria-label="New run"');
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('d="M8 3.2v9.6M3.2 8h9.6"');
    expect(html).not.toContain('class="plus"');
    expect(html).not.toContain(">New run<");
    expect(html).toContain('aria-label="Colour"');
    expect(html).toContain('aria-label="royal"');
    expect(html).toContain('aria-label="green"');
    expect(html).toContain('aria-label="amber"');
    expect(html).toContain('aria-label="violet"');
    expect(html).toContain('aria-label="teal"');
    expect(html).toContain('aria-label="amber" aria-pressed="true"');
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

  it("lists one day and keeps Save on the phone", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        presentation="day"
        schedules={[morning]}
        site={utc}
        objects={[zone, pump]}
        authenticated={true}
        now={new Date("2026-10-19T10:00:00Z")}
        onSave={() => undefined}
        onDelete={() => undefined}
        onSite={() => undefined}
      />,
    );
    expect(html).toContain("Morning");
    expect(html).toContain("Garden");
    expect(html).toContain("House pump");
    expect(html).toContain(">Save<");
    expect(html).toContain('data-agenda-day="0"');
    expect(html).not.toContain("week-track");
  });

  it("starts a new schedule on royal", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[]}
        site={utc}
        objects={[zone, pump]}
        authenticated={true}
        onSave={() => undefined}
        onDelete={() => undefined}
        onSite={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="royal" aria-pressed="true"');
  });
});

describe("shouldApplyAgendaFocus", () => {
  it("leaves today alone when Week reports the schedule it already selected", () => {
    expect(shouldApplyAgendaFocus("morning", false, "morning", null)).toBe(false);
  });

  it("moves to a run that was requested as the page opened", () => {
    expect(shouldApplyAgendaFocus("morning", true, "morning", null)).toBe(true);
  });

  it("does not apply the same request twice", () => {
    expect(shouldApplyAgendaFocus("morning", true, "later", "morning")).toBe(false);
    expect(shouldApplyAgendaFocus(null, false, "morning", null)).toBe(false);
  });
});
