import { describe, expect, it } from "vitest";
import { calloutFrame, columnIndexAt, compareBars, forecastChart, gainsFit, lineChart, rainChart, usageChart } from "./charts";

/**
 * Read the y of a one-point path.
 *
 * @param path - An SVG path of the form `M x y`.
 * @returns The y coordinate.
 */
function pathY(path: string): number {
  return Number(path.split(" ")[2]);
}

describe("usageChart", () => {
  it("draws a gained line when the gain fits the usage scale", () => {
    const figure = usageChart(
      ["2026-11-01", "2026-11-02"],
      [{ name: "Tank", color: "#6aaee6", values: [10, 4] }],
      [8, 2],
    );
    expect(gainsFit([10, 4], [8, 2])).toBe(true);
    expect(figure.shared).toBe(true);
    expect(figure.line).not.toBeNull();
    expect(figure.gainLabels).toEqual([]);
    expect(figure.bars).toHaveLength(2);
    expect(figure.axis.map((label) => label.text)).toEqual(["1 Nov", "2 Nov"]);
  });

  it("marks a large gain above the day and drops those marks after 45 days", () => {
    const marked = usageChart(["2026-11-01"], [{ name: "Tank", color: "#6aaee6", values: [10] }], [100]);
    expect(marked.shared).toBe(false);
    expect(marked.line).toBeNull();
    expect(marked.markGains).toBe(true);
    expect(marked.gainLabels.map((label) => label.text)).toEqual(["+100"]);
    expect(marked.scaleLabel).toBe("10 L");

    const dates = Array.from({ length: 46 }, (_, index) => `2026-01-${String(index + 1).padStart(2, "0")}`);
    const quiet = usageChart(
      dates,
      [{ name: "Tank", color: "#6aaee6", values: dates.map(() => 1) }],
      dates.map((_, index) => (index === 0 ? 100 : 0)),
    );
    expect(quiet.markGains).toBe(false);
    expect(quiet.gainLabels).toEqual([]);
  });

  it("uses a two-digit year when the series crosses a year", () => {
    const figure = usageChart(["2025-11-06", "2026-11-06"], [{ name: "Tank", color: "#6aaee6", values: [1, 1] }], [0, 0]);
    expect(figure.axis.map((label) => label.text)).toEqual(["6 Nov 25", "6 Nov 26"]);
  });

  it("spreads the bars across a wider figure", () => {
    const narrow = usageChart(["2026-11-01", "2026-11-02"], [{ name: "Tank", color: "#6aaee6", values: [10, 4] }], [1, 1]);
    const wide = usageChart(["2026-11-01", "2026-11-02"], [{ name: "Tank", color: "#6aaee6", values: [10, 4] }], [1, 1], 960);
    expect(wide.width).toBe(960);
    expect(wide.bars[1]?.x ?? 0).toBeGreaterThan(narrow.bars[1]?.x ?? 0);
  });
});

describe("lineChart", () => {
  it("keeps gain and loss on a zero baseline and fits supply to the window", () => {
    const balance = lineChart(
      ["2026-11-01", "2026-11-02"],
      [
        { name: "Gained", color: "#178a4c", values: [5, 0] },
        { name: "Used", color: "#1b1d22", values: [1, 4] },
      ],
      "zero",
    );
    expect(balance.paths).toHaveLength(2);
    expect(balance.scaleLabel).toBe("5 L");
    expect(balance.dots).toHaveLength(4);

    const supply = lineChart(["2026-11-01", "2026-11-02"], [{ name: "Held", color: "#2f5bff", values: [1000, 900] }], "fit");
    expect(supply.scaleLabel).toBe("900–1,000 L");
    const gap = lineChart(["2026-11-01", "2026-11-02", "2026-11-03"], [{ name: "Held", color: "#2f5bff", values: [10, null, 8] }], "fit");
    expect(gap.paths).toHaveLength(2);

    const wide = lineChart(["2026-11-01", "2026-11-02"], [{ name: "Gained", color: "#178a4c", values: [5, 1] }], "zero", 960);
    expect(wide.width).toBe(960);
    expect(wide.axis[1]?.x ?? 0).toBeGreaterThan(balance.axis[1]?.x ?? 0);
  });
});

describe("rainChart", () => {
  it("draws rain from zero and skips a blank hour label", () => {
    const figure = rainChart(["", "06:00", "12:00"], [1, null, 4]);
    expect(figure.scaleLabel).toBe("4.0 mm");
    expect(figure.bars).toHaveLength(2);
    expect(figure.bars[1]?.height).toBeCloseTo((figure.bars[0]?.height ?? 0) * 4);
    expect(figure.bars[0]?.y ?? 0).toBeGreaterThan(figure.bars[1]?.y ?? 0);
    expect(figure.axis.map((label) => label.text)).toEqual(["06:00", "12:00"]);

    const dry = rainChart(["00:00"], [0]);
    expect(dry.scaleLabel).toBe("0.0 mm");
    expect(dry.bars).toEqual([]);

    const missing = rainChart(["00:00"], [null]);
    expect(missing.scaleLabel).toBe("—");
    expect(missing.bars).toEqual([]);
  });
});

describe("chart callouts", () => {
  it("lists every tank, including a zero, and the gained line when they share a scale", () => {
    const figure = usageChart(
      ["2026-11-01"],
      [
        { name: "Main", color: "#6aaee6", values: [10] },
        { name: "Other", color: "#c2410c", values: [0] },
      ],
      [8],
    );
    expect(figure.columns).toHaveLength(1);
    expect(figure.columns[0]?.label).toBe("1 Nov");
    expect(figure.columns[0]?.lines).toEqual([
      { color: "#6aaee6", name: "Main", text: "10 L" },
      { color: "#c2410c", name: "Other", text: "0 L" },
      { color: "#178a4c", name: "Gained", text: "8 L" },
    ]);
    expect(figure.columns[0]?.title).toBe("1 Nov\nMain 10 L\nOther 0 L\nGained 8 L");
  });

  it("includes a marked gain and leaves gained out once those marks are dropped", () => {
    const marked = usageChart(["2026-11-01"], [{ name: "House", color: "#6aaee6", values: [10] }], [100]);
    expect(marked.columns[0]?.lines).toEqual([
      { color: "#6aaee6", name: "House", text: "10 L" },
      { color: "#178a4c", name: "Gained", text: "100 L" },
    ]);

    const dates = Array.from({ length: 46 }, (_, index) => isoDay(index));
    const quiet = usageChart(
      dates,
      [{ name: "House", color: "#6aaee6", values: dates.map((_, index) => (index === 0 ? 0 : 1)) }],
      dates.map((_, index) => (index === 0 ? 100 : 0)),
    );
    expect(quiet.columns.some((column) => column.label === "1 Jan")).toBe(false);
    expect(quiet.columns[0]?.label).toBe("2 Jan");
    expect(quiet.columns[0]?.lines.map((line) => line.name)).toEqual(["House"]);
  });

  it("clamps a card that would leave the top, left, or right of the plot", () => {
    const above = calloutFrame("1 Nov", [{ name: "House", text: "10 L" }], 320, 160, 640);
    expect(above.anchor).toBe("middle");
    expect(above.y + above.height).toBeCloseTo(152);

    const tall = usageChart(["2026-11-01"], [{ name: "House", color: "#6aaee6", values: [10] }], [0]);
    expect(tall.columns[0]?.callout.y).toBe(4);
    expect(tall.columns[0]?.callout.anchor).toBe("middle");

    const left = calloutFrame("1 Nov", [{ name: "Main Tank", text: "10 L" }], 18, 100, 640);
    expect(left.anchor).toBe("start");
    expect(left.x).toBe(4);

    const right = calloutFrame("1 Nov", [{ name: "Main Tank", text: "10 L" }], 620, 100, 640);
    expect(right.anchor).toBe("end");
    expect(right.x + right.width).toBeCloseTo(636);
  });

  it("lists both gain and loss, and omits a day whose values are all missing", () => {
    const balance = lineChart(
      ["2026-11-01", "2026-11-02", "2026-11-03"],
      [
        { name: "Gained", color: "#178a4c", values: [5, null, 1] },
        { name: "Used", color: "#1b1d22", values: [1, 4, null] },
      ],
      "zero",
    );
    expect(balance.columns.map((column) => column.label)).toEqual(["1 Nov", "2 Nov", "3 Nov"]);
    expect(balance.columns[1]?.lines.map((line) => line.name)).toEqual(["Used"]);
    expect(balance.columns[2]?.lines.map((line) => line.name)).toEqual(["Gained"]);

    const gap = lineChart(
      ["2026-11-01", "2026-11-02"],
      [
        { name: "Gained", color: "#178a4c", values: [5, null] },
        { name: "Used", color: "#1b1d22", values: [1, null] },
      ],
      "zero",
    );
    expect(gap.columns.map((column) => column.label)).toEqual(["1 Nov"]);
  });

  it("keeps one column per day on a long line and formats held litres", () => {
    const dates = Array.from({ length: 17 }, (_, index) => isoDay(index));
    const held = lineChart(dates, [{ name: "Held", color: "#2f5bff", values: dates.map(() => 1) }], "zero");
    expect(held.dots).toEqual([]);
    expect(held.columns).toHaveLength(17);

    const supply = lineChart(["2026-11-01"], [{ name: "Held", color: "#2f5bff", values: [1000] }], "fit");
    expect(supply.columns[0]?.lines).toEqual([{ color: "#2f5bff", name: "Held", text: "1,000 L" }]);
    const missing = lineChart(
      ["2026-11-01", "2026-11-02"],
      [{ name: "Held", color: "#2f5bff", values: [1000, null] }],
      "fit",
    );
    expect(missing.columns).toHaveLength(1);
  });

  it("shows rain, including zero and a missing reading, and only the temperatures that exist", () => {
    const figure = forecastChart(
      ["", "06:00"],
      [1.1, 0],
      [{ name: "Temperature", color: "#c2410c", values: [16.2, null] }],
      640,
      ["14:00", "06:00"],
    );
    expect(figure.columns.map((column) => column.title)).toEqual([
      "14:00\nRain 1.1 mm\nTemperature 16.2°C",
      "06:00\nRain 0.0 mm",
    ]);

    const blank = forecastChart(["00:00"], [null], [{ name: "Temperature", color: "#c2410c", values: [null] }]);
    expect(blank.columns[0]?.title).toBe("00:00\nRain —");
    expect(blank.dots).toEqual([]);
  });

  it("picks the column under the pointer and ignores the margin outside the plot", () => {
    const columns = [
      { x: 20, width: 20 },
      { x: 40, width: 20 },
    ];
    expect(columnIndexAt(columns, 9)).toBeNull();
    expect(columnIndexAt(columns, 10)).toBe(0);
    expect(columnIndexAt(columns, 30)).toBe(0);
    expect(columnIndexAt(columns, 31)).toBe(1);
    expect(columnIndexAt(columns, 50)).toBe(1);
    expect(columnIndexAt(columns, 51)).toBeNull();
  });
});

/**
 * Build a UTC date that many chart fixtures can share.
 *
 * @param index - Days after 1 Jan 2026.
 * @returns `YYYY-MM-DD`.
 */
function isoDay(index: number): string {
  const date = new Date(Date.UTC(2026, 0, 1 + index));
  return date.toISOString().slice(0, 10);
}

describe("compareBars", () => {
  it("scales each schedule by its own average", () => {
    const figure = compareBars([
      { name: "Front lawn", color: "#2f5bff", avgWater: 40 },
      { name: "Pots", color: "#178a4c", avgWater: 10 },
    ]);
    expect(figure.bars[0]?.width).toBeGreaterThan(figure.bars[1]?.width ?? 0);
    expect(figure.bars[1]?.label).toBe("10 L");
    expect(figure.height).toBe(72);
    const wide = compareBars(
      [
        { name: "Front lawn", color: "#2f5bff", avgWater: 40 },
        { name: "Pots", color: "#178a4c", avgWater: 10 },
      ],
      960,
    );
    expect(wide.width).toBe(960);
    expect(wide.bars[0]?.width ?? 0).toBeGreaterThan(figure.bars[0]?.width ?? 0);
  });
});

describe("forecastChart", () => {
  it("draws rain from zero and a temperature line on its own scale", () => {
    const figure = forecastChart(
      ["", "06:00", "12:00"],
      [1, null, 4],
      [{ name: "Temperature", color: "#c2410c", values: [10, null, 20] }],
    );
    expect(figure.rainLabel).toBe("4.0 mm");
    expect(figure.temperatureLabel).toBe("10.0–20.0°C");
    expect(figure.bars).toHaveLength(2);
    expect(figure.bars[1]?.height).toBeCloseTo((figure.bars[0]?.height ?? 0) * 4);
    expect(figure.paths).toHaveLength(2);
    expect(figure.paths[0]?.color).toBe("#c2410c");
    expect(pathY(figure.paths[1]?.d ?? "")).toBeLessThan(pathY(figure.paths[0]?.d ?? ""));
    expect(figure.dots).toHaveLength(2);
    expect(figure.axis.map((label) => label.text)).toEqual(["06:00", "12:00"]);

    const flat = forecastChart(["00:00"], [0], [{ name: "Temperature", color: "#c2410c", values: [16] }]);
    expect(flat.rainLabel).toBe("0.0 mm");
    expect(flat.bars).toEqual([]);
    expect(flat.temperatureLabel).toBe("16.0°C");
    expect(flat.paths).toHaveLength(1);

    const blank = forecastChart(["00:00"], [null], [{ name: "Temperature", color: "#c2410c", values: [null] }]);
    expect(blank.rainLabel).toBe("—");
    expect(blank.temperatureLabel).toBeNull();
    expect(blank.paths).toEqual([]);
    expect(blank.axis.map((label) => label.text)).toEqual(["00:00"]);
  });

  it("places the last point further right when the figure is wider", () => {
    const narrow = forecastChart(["06:00", "12:00"], [1, 2], [{ name: "Temperature", color: "#c2410c", values: [10, 12] }]);
    const wide = forecastChart(["06:00", "12:00"], [1, 2], [{ name: "Temperature", color: "#c2410c", values: [10, 12] }], 960);
    expect(wide.width).toBe(960);
    expect(wide.bars[1]?.x ?? 0).toBeGreaterThan(narrow.bars[1]?.x ?? 0);

    const hours = Array.from({ length: 17 }, (_, index) => `${String(index).padStart(2, "0")}:00`);
    const quiet = forecastChart(
      hours,
      hours.map(() => 1),
      [{ name: "Temperature", color: "#c2410c", values: hours.map((_, index) => index) }],
    );
    expect(quiet.dots).toEqual([]);
    expect(quiet.paths).toHaveLength(1);
  });
});
