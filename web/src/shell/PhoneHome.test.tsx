import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ScheduleRow } from "../schedules/form";
import type { BindingItem, SceneObject } from "../yard/types";
import { PhoneHome } from "./PhoneHome";

const tank: SceneObject = {
  id: "tank-rain",
  type: "tank",
  name: "Rain tank",
  position: { x: 0, y: 0, z: 0 },
  size: { x: 1, y: 1, z: 1 },
  facing: 0,
  colour: "blue",
  capacity_litres: 25500,
};

const lawn: ScheduleRow = {
  id: "lawn",
  name: "Front lawn",
  enabled: true,
  days: [6],
  start_minute: 6 * 60,
  duration_seconds: 20 * 60,
  zone_ids: [],
  pump_id: "",
  colour: "green",
  phase: "idle",
  next_edge: null,
};

describe("PhoneHome", () => {
  it("shows the rows and no tank bar", () => {
    const html = renderToStaticMarkup(
      <PhoneHome
        objects={[tank]}
        bindings={[]}
        reported={[]}
        levels={[{ object_id: "tank-rain", litres: 18400 }]}
        schedules={[lawn]}
        now={new Date("2026-10-18T06:12:00+08:00")}
        timeZone="Australia/Perth"
        onOpen={() => undefined}
      />,
    );
    expect(html).toContain("On now");
    expect(html).toContain("Front lawn");
    expect(html).toContain("8 min left");
    expect(html).toContain("Tanks");
    expect(html).toContain("Pumps");
    expect(html).toContain("Zones");
    expect(html).toContain("72%");
    expect(html).toContain("18,400");
    expect(html).not.toContain("tank-bar");
    expect(html).not.toContain("<canvas");
  });

  it("shows a tank reading as whole litres", () => {
    const html = renderToStaticMarkup(
      <PhoneHome
        objects={[tank]}
        bindings={[]}
        reported={[]}
        levels={[{ object_id: "tank-rain", litres: 148.798 }]}
        schedules={[]}
        now={new Date("2026-10-18T06:12:00+08:00")}
        timeZone="Australia/Perth"
        onOpen={() => undefined}
      />,
    );
    expect(html).toContain("149");
    expect(html).not.toContain("148.798");
    expect(html).toContain("25,500");
  });

  it("says a fresh pump is running and a faulted pump is Fault", () => {
    const pump: SceneObject = { ...tank, id: "pump-bore", type: "pump", name: "Bore pump" };
    const other: SceneObject = { ...tank, id: "pump-house", type: "pump", name: "House pump" };
    const bindings: BindingItem[] = [
      { object_id: "pump-bore", prefix: "shed", slot: 2, channel: null, kind: "pump" },
      { object_id: "pump-house", prefix: "shed", slot: 3, channel: null, kind: "pump" },
    ];
    const html = renderToStaticMarkup(
      <PhoneHome
        objects={[pump, other]}
        bindings={bindings}
        reported={[
          {
            prefix: "shed",
            slot: 2,
            kind: "pump",
            channel: null,
            payload: "on",
            received_at: 0,
            stale: false,
            stats: {
              stale: false,
              now: {
                phase: "running",
                power_good: true,
                enabled: true,
                cycled: false,
                millivolts: 12000,
                milliamps: 4000,
                run_seconds: 42,
                received_at: 1,
              },
            },
          },
          {
            prefix: "shed",
            slot: 3,
            kind: "pump",
            channel: null,
            payload: "fault",
            received_at: 0,
            stale: false,
          },
        ]}
        levels={[]}
        schedules={[]}
        now={new Date("2026-10-18T06:12:00+08:00")}
        timeZone="Australia/Perth"
        onOpen={() => undefined}
      />,
    );
    expect(html).toContain("Bore pump is running · 4.0 A");
    expect(html).toContain("Running · 4.0 A");
    expect(html).toContain("Fault");
    expect(html).not.toContain("House pump is on");
  });
});
