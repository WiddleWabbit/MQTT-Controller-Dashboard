import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ScheduleRow } from "../schedules/form";
import type { SceneObject } from "../yard/types";
import { ScheduleBar } from "./ScheduleBar";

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

describe("ScheduleBar", () => {
  it("hides when closed and repeats the schedule sentences when open", () => {
    expect(renderToStaticMarkup(<ScheduleBar open={false} schedules={[morning]} objects={[zone, pump]} />)).toBe("");
    const html = renderToStaticMarkup(<ScheduleBar open schedules={[morning]} objects={[zone, pump]} />);
    expect(html).toContain("frost");
    expect(html).toContain("Morning");
    expect(html).toContain("Enabled");
    expect(html).toContain("idle");
    expect(html).toContain("Monday, Wednesday at 06:00 for 15 min");
    expect(html).toContain("Zones Garden");
    expect(html).toContain("Pump House pump");
    expect(html).toContain("Next 2026-10-06T06:00:00+00:00");
  });
});
