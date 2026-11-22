import { describe, expect, it } from "vitest";
import { chartSeries, historyPath, litreAxisLabels, type HistoryResponse } from "./chart";

const fixture: HistoryResponse = {
  object_id: "tank-main",
  kind: "tank",
  from: "2026-10-04T12:00:00.000Z",
  to: "2026-10-05T12:00:00.000Z",
  on_seconds: null,
  points: [
    {
      received_at: "2026-10-04T13:00:00.000Z",
      payload: "connected 4000",
      litres: 0,
      fill_fraction: 0,
    },
    {
      received_at: "2026-10-04T18:00:00.000Z",
      payload: "connected 12000",
      litres: 500,
      fill_fraction: 0.5,
    },
    {
      received_at: "2026-10-05T06:00:00.000Z",
      payload: "connected 20000",
      litres: 1000,
      fill_fraction: 1,
    },
  ],
};

const sources = import.meta.glob("./*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("chartSeries", () => {
  it("plots the fixture points", () => {
    const series = chartSeries(fixture);
    expect(series.x).toEqual(fixture.points.map((point) => Date.parse(point.received_at)));
    expect(series.y).toEqual([0, 500, 1000]);
    expect(series.y).toHaveLength(fixture.points.length);

    const zone = chartSeries({
      ...fixture,
      kind: "zone",
      on_seconds: 600,
      points: [
        { ...fixture.points[0], payload: "on", litres: null, fill_fraction: null },
        { ...fixture.points[1], payload: "off", litres: null, fill_fraction: null },
      ],
    });
    expect(zone.y).toEqual([1, 0]);
    expect(zone.y).toHaveLength(2);
  });

  it("does not shorten the series again", () => {
    const names = Object.keys(sources).filter((path) => !path.includes(".test."));
    expect(names.length).toBeGreaterThan(0);
    for (const path of names) {
      expect((sources[path] ?? "").includes("buck" + "et"), path).toBe(false);
    }
  });
});

describe("litreAxisLabels", () => {
  it("labels tank ticks as whole litres", () => {
    expect(litreAxisLabels([148.798, 10.4, 10.5, 18400])).toEqual(["149", "10", "11", "18,400"]);
  });
});

describe("historyPath", () => {
  it("asks for the selected window in UTC", () => {
    const now = Date.parse("2026-10-05T12:00:00.000Z");
    const day = new URL(historyPath("zone-garden", "24h", now), "http://local");
    expect(day.pathname).toBe("/api/history");
    expect(day.searchParams.get("object_id")).toBe("zone-garden");
    expect(day.searchParams.get("from")).toBe("2026-10-04T12:00:00.000Z");
    expect(day.searchParams.get("to")).toBe("2026-10-05T12:00:00.000Z");

    const year = new URL(historyPath("tank-main", "1y", now), "http://local");
    expect(year.searchParams.get("from")).toBe("2025-10-05T12:00:00.000Z");
    const week = new URL(historyPath("pump-house", "7d", now), "http://local");
    expect(week.searchParams.get("from")).toBe("2026-09-28T12:00:00.000Z");
    const month = new URL(historyPath("tank-main", "30d", now), "http://local");
    expect(month.searchParams.get("from")).toBe("2026-09-05T12:00:00.000Z");
  });
});
