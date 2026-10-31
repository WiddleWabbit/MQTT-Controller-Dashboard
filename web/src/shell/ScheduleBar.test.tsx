import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ScheduleRow } from "../schedules/form";
import { ScheduleBar } from "./ScheduleBar";

const sundayMorning = new Date("2026-10-18T07:08:00+08:00");
const sundayQuiet = new Date("2026-10-18T10:00:00+08:00");

function row(partial: Pick<ScheduleRow, "id" | "name" | "enabled" | "days" | "start_minute" | "duration_seconds" | "colour" | "phase">): ScheduleRow {
  return {
    zone_ids: ["zone-garden"],
    pump_id: "pump-house",
    next_edge: null,
    ...partial,
  };
}

const lawn = row({
  id: "lawn",
  name: "Front lawn",
  enabled: true,
  days: [0, 2, 4, 5],
  start_minute: 6 * 60,
  duration_seconds: 20 * 60,
  colour: "royal",
  phase: "idle",
});

const side = row({
  id: "side",
  name: "Side garden",
  enabled: true,
  days: [6],
  start_minute: 7 * 60,
  duration_seconds: 25 * 60,
  colour: "amber",
  phase: "running",
});

const soak = row({
  id: "soak",
  name: "Deep soak",
  enabled: false,
  days: [6],
  start_minute: 18 * 60,
  duration_seconds: 40 * 60,
  colour: "violet",
  phase: "idle",
});

const runs = [lawn, side, soak];

describe("ScheduleBar", () => {
  it("hides when closed", () => {
    const html = renderToStaticMarkup(
      <ScheduleBar open={false} schedules={runs} timeZone="Australia/Perth" now={sundayMorning} />,
    );
    expect(html).toBe("");
  });

  it("marks the run chosen in the summary", () => {
    const html = renderToStaticMarkup(
      <ScheduleBar open picked="lawn" schedules={runs} timeZone="Australia/Perth" now={sundayMorning} />,
    );
    expect(html).toContain('aria-label="Front lawn" aria-pressed="true"');
    expect(html).toContain('aria-label="Side garden" aria-pressed="false"');
    expect(html).toContain("Front lawn");
    expect(html).not.toContain("17 min left");
  });

  it("shows the watering line, the minutes left, and later", () => {
    const html = renderToStaticMarkup(
      <ScheduleBar open schedules={runs} timeZone="Australia/Perth" now={sundayMorning} />,
    );
    expect(html).toContain("frost");
    expect(html).toContain("Side garden");
    expect(html).toContain("17 min left");
    expect(html).toContain("07:00");
    expect(html).toContain("25 min");
    expect(html).toContain("Later");
    expect(html).toContain("Deep soak");
    expect(html).toContain("18:00");
    expect(html).toContain("off");
    expect(html).toContain("#c47a24");
    expect(html).toContain("07:08");
    expect(html).toContain('aria-label="Front lawn"');
    expect(html).not.toContain("Zones");
    expect(html).not.toContain("Pump");
  });

  it("says nothing is watering and still lists later", () => {
    const html = renderToStaticMarkup(
      <ScheduleBar open schedules={[lawn, { ...side, phase: "idle" }, soak]} timeZone="Australia/Perth" now={sundayQuiet} />,
    );
    expect(html).toContain("Nothing is watering");
    expect(html).toContain("Deep soak");
    expect(html).not.toContain("min left");
  });

  it("keeps the empty line when there are no schedules", () => {
    const html = renderToStaticMarkup(
      <ScheduleBar open schedules={[]} timeZone="Australia/Perth" now={sundayMorning} />,
    );
    expect(html).toContain("No schedules yet.");
  });

  it("stays quiet until the list has been read", () => {
    const html = renderToStaticMarkup(
      <ScheduleBar open loaded={false} schedules={[]} timeZone="Australia/Perth" now={sundayMorning} />,
    );
    expect(html).toContain("Schedule summary");
    expect(html).not.toContain("No schedules yet.");
  });
});
