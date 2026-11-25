import { litresText } from "./window";

/** Width of a time-series chart, in viewBox units. */
export const CHART_WIDTH = 640;

/** Height of a time-series chart, including the date labels. */
export const CHART_HEIGHT = 210;

const PLOT = 136;
const BASE = 168;

/** One stacked usage bar. */
export interface UsageBar {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

/** A date under a chart. */
export interface AxisLabel {
  x: number;
  text: string;
}

/** A large gain drawn above its day. */
export interface GainLabel {
  x: number;
  text: string;
}

/** The usage chart: stacked bars, and a gained line when it fits. */
export interface UsageFigure {
  width: number;
  shared: boolean;
  markGains: boolean;
  max: number;
  bars: UsageBar[];
  line: string | null;
  gainLabels: GainLabel[];
  axis: AxisLabel[];
  scaleLabel: string;
}

/** One polyline. */
export interface LinePath {
  color: string;
  d: string;
}

/** A dot on a short series. */
export interface LineDot {
  color: string;
  cx: number;
  cy: number;
}

/** Gain / loss or Supply. */
export interface LineFigure {
  width: number;
  paths: LinePath[];
  dots: LineDot[];
  axis: AxisLabel[];
  scaleLabel: string;
}

/** One schedule's average bar. */
export interface CompareBar {
  name: string;
  color: string;
  x: number;
  y: number;
  width: number;
  label: string;
}

/** Horizontal averages. */
export interface CompareFigure {
  width: number;
  height: number;
  bars: CompareBar[];
}

/** One rainfall bar. */
export interface RainBar {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rainfall from a zero baseline. */
export interface RainFigure {
  width: number;
  bars: RainBar[];
  axis: AxisLabel[];
  scaleLabel: string;
}

/** Rain bars with temperature lines on a separate scale. */
export interface ForecastFigure {
  width: number;
  bars: RainBar[];
  paths: LinePath[];
  dots: LineDot[];
  axis: AxisLabel[];
  rainLabel: string;
  temperatureLabel: string | null;
}

/**
 * Whether the largest gain still fits beside the usage bars.
 *
 * @param usedTotals - Used litres per day.
 * @param gained - Gained litres per day.
 * @returns True when the largest gain is at most 1.2 times the largest use.
 */
export function gainsFit(usedTotals: readonly number[], gained: readonly number[]): boolean {
  const maxUsed = Math.max(...usedTotals, 1);
  const maxGained = Math.max(...gained, 0);
  return maxGained <= maxUsed * 1.2;
}

/**
 * Draw stacked usage bars.
 *
 * Gains share the bar scale only when they fit. Otherwise a window of
 * 45 days or fewer marks each gain above its day, and a longer window
 * leaves those numbers off.
 *
 * @param dates - ISO dates, oldest first.
 * @param stacks - One colour and one value per day, bottom of the stack first.
 * @param gained - Gained litres per day.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Marks in viewBox units. `line` is null when the scale is not shared.
 */
export function usageChart(
  dates: readonly string[],
  stacks: readonly { color: string; values: readonly number[] }[],
  gained: readonly number[],
  width: number = CHART_WIDTH,
): UsageFigure {
  const plot = chartWidth(width);
  const totals = dates.map((_, index) => stacks.reduce((sum, stack) => sum + (stack.values[index] ?? 0), 0));
  const shared = gainsFit(totals, gained);
  const maxUsed = Math.max(...totals, 1);
  const max = shared ? Math.max(maxUsed, ...gained, 1) : maxUsed;
  const markGains = !shared && dates.length <= 45;
  const slot = (plot - 36) / Math.max(dates.length, 1);
  const barWidth = Math.min(Math.max(slot - (dates.length > 16 ? 3 : 12), 3), 52);
  const centers: number[] = [];
  const bars: UsageBar[] = [];
  const gainLabels: GainLabel[] = [];
  dates.forEach((_, index) => {
    const x = 8 + index * slot + (slot - barWidth) / 2;
    const center = x + barWidth / 2;
    centers.push(center);
    let y = BASE;
    for (const stack of stacks) {
      const value = stack.values[index] ?? 0;
      const height = (value / max) * PLOT;
      y -= height;
      if (height > 0) {
        bars.push({ x, y, width: barWidth, height, color: stack.color });
      }
    }
    const gain = gained[index] ?? 0;
    if (markGains && gain > 0) {
      gainLabels.push({ x: center, text: `+${litresText(gain)}` });
    }
  });
  const line = shared
    ? dates
        .map((_, index) => {
          const y = BASE - ((gained[index] ?? 0) / max) * PLOT;
          return `${index === 0 ? "M" : "L"} ${centers[index].toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(" ")
    : null;
  return {
    width: plot,
    shared,
    markGains,
    max,
    bars,
    line,
    gainLabels,
    axis: axisLabels(dates, centers),
    scaleLabel: `${litresText(max)} L`,
  };
}

/**
 * Draw one or two lines.
 *
 * `zero` keeps the baseline at zero. `fit` pads the highest and lowest
 * values so a small change on a large volume stays visible. A null value
 * breaks the line.
 *
 * @param dates - ISO dates, oldest first.
 * @param series - Colours and values. Null is a gap.
 * @param scale - `zero` or `fit`.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Paths, dots for a short series, and the scale label.
 */
export function lineChart(
  dates: readonly string[],
  series: readonly { color: string; values: readonly (number | null)[] }[],
  scale: "zero" | "fit",
  width: number = CHART_WIDTH,
): LineFigure {
  const plot = chartWidth(width);
  const values = series.flatMap((item) => item.values.filter((value): value is number => value !== null));
  if (dates.length === 0 || values.length === 0) {
    return { width: plot, paths: [], dots: [], axis: [], scaleLabel: "—" };
  }
  let min = scale === "zero" ? 0 : Math.min(...values);
  let max = Math.max(...values, min + 1);
  if (scale === "fit") {
    const bounds = fittedBounds(values);
    min = bounds.min;
    max = bounds.max;
  }
  const slot = (plot - 36) / dates.length;
  const centers = dates.map((_, index) => 8 + index * slot + slot / 2);
  const yOf = (value: number) => BASE - ((value - min) / (max - min)) * PLOT;
  const paths: LinePath[] = [];
  const dots: LineDot[] = [];
  for (const item of series) {
    let current = "";
    let open = false;
    item.values.forEach((value, index) => {
      if (value === null || index >= centers.length) {
        if (open) {
          paths.push({ color: item.color, d: current.trim() });
        }
        open = false;
        current = "";
        return;
      }
      const x = centers[index] ?? 0;
      current += `${open ? "L" : "M"} ${x.toFixed(1)} ${yOf(value).toFixed(1)} `;
      open = true;
      if (dates.length <= 16) {
        dots.push({ color: item.color, cx: x, cy: yOf(value) });
      }
    });
    if (open) {
      paths.push({ color: item.color, d: current.trim() });
    }
  }
  const low = Math.min(...values);
  const high = Math.max(...values);
  const scaleLabel = scale === "fit" ? `${litresText(low)}–${litresText(high)} L` : `${litresText(max)} L`;
  return { width: plot, paths, dots, axis: axisLabels(dates, centers), scaleLabel };
}

/**
 * Draw one bar per schedule.
 *
 * @param rows - Name, colour, and average litres. Order is the list order.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Bars across the figure. A zero average still has a short bar.
 */
export function compareBars(
  rows: readonly { name: string; color: string; avgWater: number }[],
  width: number = CHART_WIDTH,
): CompareFigure {
  const plot = chartWidth(width);
  const max = Math.max(...rows.map((row) => row.avgWater), 1);
  const room = Math.max(plot - 210, 24);
  return {
    width: plot,
    height: rows.length * 36,
    bars: rows.map((row, index) => {
      const bar = (row.avgWater / max) * room;
      const drawn = Math.max(bar, 2);
      return {
        name: row.name,
        color: row.color,
        x: 128,
        y: index * 36 + 8,
        width: drawn,
        label: `${litresText(row.avgWater)} L`,
      };
    }),
  };
}

/**
 * Draw one rain bar per point, from zero.
 *
 * A null or zero reading draws no bar. The scale label is the largest
 * millimetre value. An empty series, or a series of only nulls, has no
 * scale.
 *
 * @param labels - Axis text for each point. An empty string is not drawn.
 * @param values - Millimetres. Null is a gap.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Bars in viewBox units. The baseline is zero.
 */
export function rainChart(
  labels: readonly string[],
  values: readonly (number | null)[],
  width: number = CHART_WIDTH,
): RainFigure {
  const plot = chartWidth(width);
  const count = Math.max(labels.length, values.length);
  const supplied = values.filter((value): value is number => value !== null);
  if (count === 0 || supplied.length === 0) {
    return { width: plot, bars: [], axis: [], scaleLabel: "—" };
  }
  const max = Math.max(...supplied, 0);
  const scale = max > 0 ? max : 1;
  const slot = (plot - 36) / count;
  const barWidth = Math.min(Math.max(slot - (count > 16 ? 3 : 12), 3), 52);
  const bars: RainBar[] = [];
  const axis: AxisLabel[] = [];
  for (let index = 0; index < count; index += 1) {
    const x = 8 + index * slot + (slot - barWidth) / 2;
    const value = values[index];
    if (value !== null && value !== undefined && value > 0) {
      const height = (value / scale) * PLOT;
      bars.push({ x, y: BASE - height, width: barWidth, height });
    }
    const text = labels[index] ?? "";
    if (text !== "") {
      axis.push({ x: x + barWidth / 2, text });
    }
  }
  return { width: plot, bars, axis, scaleLabel: `${millimetresText(max)} mm` };
}

/**
 * Draw rain bars and temperature lines for one forecast.
 *
 * Rain starts at zero. A null or zero reading draws no bar. Temperature
 * is padded around its own high and low, and a null reading breaks that
 * line. Dots are drawn when the chart has 16 points or fewer.
 *
 * @param labels - Axis text for each point. An empty string is not drawn.
 * @param rain - Millimetres. Null is a gap.
 * @param temperatures - One line per series. Null is a gap.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Bars, lines, and the two scale labels. `temperatureLabel` is null when no temperature was supplied.
 */
export function forecastChart(
  labels: readonly string[],
  rain: readonly (number | null)[],
  temperatures: readonly { color: string; values: readonly (number | null)[] }[],
  width: number = CHART_WIDTH,
): ForecastFigure {
  const plot = chartWidth(width);
  const tempCount = temperatures.reduce((longest, item) => Math.max(longest, item.values.length), 0);
  const count = Math.max(labels.length, rain.length, tempCount);
  if (count === 0) {
    return { width: plot, bars: [], paths: [], dots: [], axis: [], rainLabel: "—", temperatureLabel: null };
  }
  const suppliedRain = rain.filter((value): value is number => value !== null);
  const maxRain = suppliedRain.length === 0 ? 0 : Math.max(...suppliedRain, 0);
  const rainScale = maxRain > 0 ? maxRain : 1;
  const rainLabel = suppliedRain.length === 0 ? "—" : `${millimetresText(maxRain)} mm`;
  const slot = (plot - 36) / count;
  const barWidth = Math.min(Math.max(slot - (count > 16 ? 3 : 12), 3), 52);
  const bars: RainBar[] = [];
  const axis: AxisLabel[] = [];
  const centers: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const x = 8 + index * slot + (slot - barWidth) / 2;
    centers.push(x + barWidth / 2);
    const value = rain[index];
    if (value !== null && value !== undefined && value > 0) {
      const height = (value / rainScale) * PLOT;
      bars.push({ x, y: BASE - height, width: barWidth, height });
    }
    const text = labels[index] ?? "";
    if (text !== "") {
      axis.push({ x: x + barWidth / 2, text });
    }
  }
  const suppliedTemp = temperatures.flatMap((item) => item.values.filter((reading): reading is number => reading !== null));
  if (suppliedTemp.length === 0) {
    return { width: plot, bars, paths: [], dots: [], axis, rainLabel, temperatureLabel: null };
  }
  const bounds = fittedBounds(suppliedTemp);
  const yOf = (value: number) => BASE - ((value - bounds.min) / (bounds.max - bounds.min)) * PLOT;
  const low = Math.min(...suppliedTemp);
  const high = Math.max(...suppliedTemp);
  const temperatureLabel = low === high ? `${oneDecimal(low)}°C` : `${oneDecimal(low)}–${oneDecimal(high)}°C`;
  const paths: LinePath[] = [];
  const dots: LineDot[] = [];
  for (const item of temperatures) {
    let current = "";
    let open = false;
    item.values.forEach((reading, index) => {
      if (reading === null || index >= centers.length) {
        if (open) {
          paths.push({ color: item.color, d: current.trim() });
        }
        open = false;
        current = "";
        return;
      }
      const x = centers[index] ?? 0;
      current += `${open ? "L" : "M"} ${x.toFixed(1)} ${yOf(reading).toFixed(1)} `;
      open = true;
      if (count <= 16) {
        dots.push({ color: item.color, cx: x, cy: yOf(reading) });
      }
    });
    if (open) {
      paths.push({ color: item.color, d: current.trim() });
    }
  }
  return { width: plot, bars, paths, dots, axis, rainLabel, temperatureLabel };
}

/**
 * Keep a measured width, or the default when the host is not ready.
 *
 * @param width - CSS pixels offered by the chart slot.
 * @returns A figure width of at least 64.
 */
function chartWidth(width: number): number {
  if (!Number.isFinite(width) || width < 64) {
    return CHART_WIDTH;
  }
  return width;
}

/**
 * Pad a temperature or supply range so the line is not stuck to the edge.
 *
 * @param values - Readings that were supplied.
 * @returns The low and high of the scale, including the pad.
 */
function fittedBounds(values: readonly number[]): { min: number; max: number } {
  const min = Math.min(...values);
  const max = Math.max(...values, min + 1);
  const pad = Math.max((max - min) * 0.18, 1);
  return { min: min - pad, max: max + pad };
}

/**
 * Format one decimal place.
 *
 * @param value - A temperature or a rainfall total.
 * @returns A number with one decimal place.
 */
function oneDecimal(value: number): string {
  return value.toLocaleString("en-AU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/**
 * Format a rainfall scale label.
 *
 * @param value - Millimetres.
 * @returns A number with one decimal place.
 */
function millimetresText(value: number): string {
  return oneDecimal(value);
}

/**
 * Choose which dates are labelled.
 *
 * Every date is labelled when there are eight or fewer. Otherwise about
 * six labels are kept, and the last date is always labelled.
 *
 * @param dates - ISO dates.
 * @param centers - The x position of each date.
 * @returns The labels to draw.
 */
function axisLabels(dates: readonly string[], centers: readonly number[]): AxisLabel[] {
  if (dates.length === 0) {
    return [];
  }
  const first = dates[0] ?? "";
  const last = dates[dates.length - 1] ?? first;
  const withYear = first.slice(0, 4) !== last.slice(0, 4);
  const step = dates.length <= 8 ? 1 : Math.ceil(dates.length / 6);
  const labels: AxisLabel[] = [];
  dates.forEach((date, index) => {
    const show = index === dates.length - 1 || (index % step === 0 && dates.length - 1 - index >= step);
    const x = centers[index];
    if (!show || x === undefined) {
      return;
    }
    labels.push({ x, text: axisDay(date, withYear) });
  });
  return labels;
}

/**
 * Format one axis date.
 *
 * @param iso - `YYYY-MM-DD`.
 * @param withYear - True when the series crosses a year. The year is two digits.
 * @returns `6 Nov` or `6 Nov 25`.
 */
function axisDay(iso: string, withYear: boolean): string {
  const [, monthText, dayText] = iso.split("-");
  const month = Number(monthText);
  const day = Number(dayText);
  const name = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month - 1] ?? "";
  if (!withYear) {
    return `${day} ${name}`;
  }
  return `${day} ${name} ${iso.slice(2, 4)}`;
}
