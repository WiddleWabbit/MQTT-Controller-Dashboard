import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SceneObject } from "../yard/types";
import {
  AddScheduleDialog,
  EditScheduleDialog,
  ReadScheduleDialog,
  SchedulesPage,
  shouldApplyAgendaFocus,
} from "./SchedulesPage";
import { DEFAULT_SITE, type ScheduleRow, type SiteSettings } from "./form";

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

const utc: SiteSettings = DEFAULT_SITE;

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
      />,
    );
    expect(html).toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain("Morning");
    expect(html).toContain("06:00");
    expect(html).toContain('data-day="0"');
    expect(html).toContain('data-day="6"');
    expect(html).not.toContain(">Save<");
    expect(html).not.toContain(">Delete<");
    expect(html).not.toContain(">Close<");
    expect(html).not.toContain('aria-label="New run"');
    expect(html).not.toContain("Australia/Sydney");
    expect(html).not.toContain('aria-label="Colour"');
    expect(html).not.toContain("Waters even when rain is forecast.");
    expect(html).toContain("#c47a24");
  });

  it("keeps the editor closed until a run is opened", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[morning]}
        site={utc}
        objects={[zone, pump]}
        authenticated={true}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain('class="add-btn" aria-label="New run"');
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('d="M8 3.2v9.6M3.2 8h9.6"');
    expect(html).not.toContain('class="plus"');
    expect(html).not.toContain(">New run<");
    expect(html).not.toContain("Edit schedule");
    expect(html).not.toContain("Add schedule");
    expect(html).not.toContain(">Save<");
    expect(html).not.toContain('aria-label="Time zone"');
    expect(html).not.toContain("schedule-inspector");
  });

  it("hides the banner once a time zone is set", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[]}
        site={{ ...DEFAULT_SITE, timezone: "Australia/Sydney" }}
        objects={[]}
        authenticated={false}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).not.toContain("Watering times are UTC until a time zone is set.");
    expect(html).toContain("No schedules yet.");
  });

  it("lists one day on the phone without the editor", () => {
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
      />,
    );
    expect(html).toContain("Morning");
    expect(html).toContain('data-agenda-day="0"');
    expect(html).not.toContain("week-track");
    expect(html).not.toContain("Edit schedule");
    expect(html).not.toContain(">Save<");
  });

  it("keeps the add dialog closed until the plus is used", () => {
    const html = renderToStaticMarkup(
      <SchedulesPage
        schedules={[]}
        site={{ ...DEFAULT_SITE, timezone: "Australia/Sydney" }}
        objects={[zone, pump]}
        authenticated={true}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="New run"');
    expect(html).not.toContain('aria-label="Time zone"');
    expect(html).not.toContain("Add schedule");
    expect(html).not.toContain("Edit schedule");
    expect(html).not.toContain('aria-label="royal"');
  });
});

describe("AddScheduleDialog", () => {
  it("starts a new schedule on royal", () => {
    const html = renderToStaticMarkup(
      <AddScheduleDialog
        zones={[zone]}
        pumps={[pump]}
        minimumMm={0.5}
        onCancel={() => undefined}
        onAdd={() => undefined}
      />,
    );
    expect(html).toContain("Add schedule");
    expect(html).toContain(">Add<");
    expect(html).toContain(">Cancel<");
    expect(html).toContain('aria-label="Rain"');
    expect(html).toContain("Water anyway");
    expect(html).toContain("That day");
    expect(html).toContain("Three days");
    expect(html).toContain("Week ahead");
    expect(html).toContain("Waters even when rain is forecast.");
    expect(html).toContain('aria-label="royal" aria-pressed="true"');
    expect(html).toContain('role="dialog"');
    expect(html).not.toContain('class="notice"');
  });
});

describe("EditScheduleDialog", () => {
  it("edits the selected run", () => {
    const html = renderToStaticMarkup(
      <EditScheduleDialog
        row={morning}
        draft={null}
        zones={[zone]}
        pumps={[pump]}
        minimumMm={0.5}
        onCancel={() => undefined}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain("Edit schedule");
    expect(html).toContain("Morning");
    expect(html).toContain(">Save<");
    expect(html).toContain(">Delete<");
    expect(html).toContain(">Cancel<");
    expect(html).toContain('aria-label="Rain"');
    expect(html).toContain("Water anyway");
    expect(html).toContain("Waters even when rain is forecast.");
    expect(html).toContain('aria-label="amber" aria-pressed="true"');
    expect(html).toContain('aria-label="When"');
    expect(html).toContain("Clock");
    expect(html).toContain('role="dialog"');
    expect(html).not.toContain('class="notice"');
  });

  it("edits a sunrise offset and warns when the site has no coordinates", () => {
    const html = renderToStaticMarkup(
      <EditScheduleDialog
        row={{ ...morning, anchor: "sunrise", sun_offset_minutes: -30 }}
        draft={null}
        zones={[zone]}
        pumps={[pump]}
        minimumMm={0.5}
        coordinatesSet={false}
        onCancel={() => undefined}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain("30 minutes before sunrise");
    expect(html).toContain('aria-label="Minutes from the sun"');
    expect(html).toContain('value="30"');
    expect(html).toContain("Before");
    expect(html).toContain("Set latitude and longitude on Settings before this run can start.");
    expect(html).not.toContain('aria-label="Start"');
  });

  it("fills a dragged start, day, and length", () => {
    const html = renderToStaticMarkup(
      <EditScheduleDialog
        row={morning}
        draft={{ id: "morning", startMinute: 450, days: [1], durationMinutes: 20 }}
        zones={[zone]}
        pumps={[pump]}
        minimumMm={0.5}
        onCancel={() => undefined}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain('value="07:30"');
    expect(html).toContain('value="20"');
    expect(html).toContain('aria-label="Tuesday" type="checkbox" checked=""');
    expect(html).not.toContain('aria-label="Monday" type="checkbox" checked=""');
  });
});

describe("ReadScheduleDialog", () => {
  it("reads the run and does not offer save", () => {
    const html = renderToStaticMarkup(
      <ReadScheduleDialog row={morning} objects={[zone, pump]} minimumMm={0.5} onClose={() => undefined} />,
    );
    expect(html).toContain("Morning");
    expect(html).toContain("Monday, Wednesday");
    expect(html).toContain("06:00");
    expect(html).toContain("15 min");
    expect(html).toContain("Garden");
    expect(html).toContain("House pump");
    expect(html).toContain("Waters even when rain is forecast.");
    expect(html).toContain("idle");
    expect(html).toContain("Next 2026-10-06T06:00:00+00:00");
    expect(html).toContain(">Close<");
    expect(html).not.toContain(">Save<");
    expect(html).not.toContain(">Delete<");
    expect(html).toContain('role="dialog"');
  });

  it("reads a wet-day skip in words", () => {
    const html = renderToStaticMarkup(
      <ReadScheduleDialog
        row={{ ...morning, rain_window: "three_days" }}
        objects={[zone, pump]}
        minimumMm={0.5}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain("Skips when the day before, that day, or the day after has 0.5 mm or more.");
  });

  it("reads a sunrise offset in words", () => {
    const html = renderToStaticMarkup(
      <ReadScheduleDialog
        row={{ ...morning, anchor: "sunrise", sun_offset_minutes: -30 }}
        objects={[zone, pump]}
        minimumMm={0.5}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain("Monday, Wednesday 30 minutes before sunrise for 15 min");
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
