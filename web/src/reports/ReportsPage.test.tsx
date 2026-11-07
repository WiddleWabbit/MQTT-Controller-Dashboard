import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportsPage, type ReportBody } from "./ReportsPage";
import type { ScheduleRow } from "../schedules/form";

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
    expect(html).toContain("In the tanks");
    expect(html).toContain(">Day<");
    expect(html).not.toContain('aria-label="Table rows">Week');
    expect(html).toContain("Today");
    expect(html).toContain("Last month");
    expect(html).toContain("Custom");
    expect(html).not.toContain("The end is before the start.");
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
});
