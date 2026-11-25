import { rainText, temperatureText } from "./weather";
import { litresText } from "./window";

/** Width of a time-series chart, in viewBox units. */
export const CHART_WIDTH = 640;

/** Height of a time-series chart, including the date labels. */
export const CHART_HEIGHT = 210;

const PLOT = 136;
const BASE = 168;

/** Y of the plot top. The baseline is 168. */
export const PLOT_TOP = BASE - PLOT;

/** Height of the plot, from its top to the baseline. */
export const PLOT_HEIGHT = PLOT;

const GAINED_COLOR = "#178a4c";
const RAIN_COLOR = "#2f5bff";
const CALLOUT_CHAR = 7;
const CALLOUT_PAD_X = 8;
const CALLOUT_PAD_Y = 6;
const CALLOUT_LINE = 14;
const CALLOUT_SWATCH = 10;
const CALLOUT_INSET = 4;
const CALLOUT_GAP = 8;

/** Padding before the callout text, in viewBox units. */
export const CALLOUT_TEXT_X = CALLOUT_PAD_X;

/** Padding above the first callout row, in viewBox units. */
export const CALLOUT_TEXT_Y = CALLOUT_PAD_Y;

/** Distance from one callout row to the next. */
export const CALLOUT_ROW = CALLOUT_LINE;

/** Space reserved for a series dot before its text. */
export const CALLOUT_DOT = CALLOUT_SWATCH;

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
  columns: ChartColumn[];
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

/** One series inside a hover card. */
export interface ChartCalloutLine {
  color: string;
  name: string;
  text: string;
}

/** Where a hover card is drawn. */
export interface CalloutFrame {
  /** Left edge, in viewBox units. */
  x: number;
  /** Top edge. */
  y: number;
  width: number;
  height: number;
  /** Which side of the column the card is pinned to. */
  anchor: "start" | "middle" | "end";
}

/** One date or hour that can be hovered. */
export interface ChartColumn {
  /** Date or hour shown at the top of the card. */
  label: string;
  /** Centre of the column. */
  x: number;
  /** Width of the hit area. */
  width: number;
  /** Y of the highest mark in the column. */
  top: number;
  lines: ChartCalloutLine[];
  /** Heading and rows, one per line, for the hit area's title. */
  title: string;
  callout: CalloutFrame;
}

/** Gain / loss or Supply. */
export interface LineFigure {
  width: number;
  paths: LinePath[];
  dots: LineDot[];
  axis: AxisLabel[];
  scaleLabel: string;
  columns: ChartColumn[];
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
  columns: ChartColumn[];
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
 * @param stacks - One name, colour, and value per day, bottom of the stack first.
 * @param gained - Gained litres per day.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Marks in viewBox units. `line` is null when the scale is not shared.
 *   `columns` are the hover cards.
 */
export function usageChart(
  dates: readonly string[],
  stacks: readonly { name: string; color: string; values: readonly number[] }[],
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
    columns: usageColumns(dates, stacks, gained, shared, markGains, max, centers, slot, plot),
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
 * @param series - Names, colours, and values. Null is a gap.
 * @param scale - `zero` or `fit`.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @returns Paths, dots for a short series, the scale label, and one hover column per date that has a value.
 */
export function lineChart(
  dates: readonly string[],
  series: readonly { name: string; color: string; values: readonly (number | null)[] }[],
  scale: "zero" | "fit",
  width: number = CHART_WIDTH,
): LineFigure {
  const plot = chartWidth(width);
  const values = series.flatMap((item) => item.values.filter((value): value is number => value !== null));
  if (dates.length === 0 || values.length === 0) {
    return { width: plot, paths: [], dots: [], axis: [], scaleLabel: "—", columns: [] };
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
  const year = crossesYear(dates);
  const columns: ChartColumn[] = [];
  dates.forEach((date, index) => {
    const lines: ChartCalloutLine[] = [];
    let top = BASE;
    for (const item of series) {
      const value = item.values[index];
      if (value === null || value === undefined) {
        continue;
      }
      lines.push({ color: item.color, name: item.name, text: `${litresText(value)} L` });
      top = Math.min(top, yOf(value));
    }
    if (lines.length === 0) {
      return;
    }
    columns.push(chartColumn(axisDay(date, year), lines, centers[index] ?? 0, slot, top, plot));
  });
  return { width: plot, paths, dots, axis: axisLabels(dates, centers), scaleLabel, columns };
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
 * @param temperatures - One named line per series. Null is a gap.
 * @param width - Figure width in viewBox units. The default is {@link CHART_WIDTH}.
 * @param headings - Callout heading for each point. A blank heading uses the axis label.
 * @returns Bars, lines, and the two scale labels. `temperatureLabel` is null when no temperature was supplied.
 *   Every point has a hover column.
 */
export function forecastChart(
  labels: readonly string[],
  rain: readonly (number | null)[],
  temperatures: readonly { name: string; color: string; values: readonly (number | null)[] }[],
  width: number = CHART_WIDTH,
  headings?: readonly string[],
): ForecastFigure {
  const plot = chartWidth(width);
  const tempCount = temperatures.reduce((longest, item) => Math.max(longest, item.values.length), 0);
  const count = Math.max(labels.length, rain.length, tempCount);
  if (count === 0) {
    return { width: plot, bars: [], paths: [], dots: [], axis: [], rainLabel: "—", temperatureLabel: null, columns: [] };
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
  const columns = forecastColumns(labels, headings, rain, temperatures, count, centers, slot, rainScale, suppliedTemp, plot);
  if (suppliedTemp.length === 0) {
    return { width: plot, bars, paths: [], dots: [], axis, rainLabel, temperatureLabel: null, columns };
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
  return { width: plot, bars, paths, dots, axis, rainLabel, temperatureLabel, columns };
}

/**
 * Build one hover column for each usage day that has a drawn mark.
 *
 * A day of zeros is included when the gained line is drawn. A marked gain
 * includes that day even when the bar is absent. A day with neither is omitted.
 *
 * @param dates - ISO dates, oldest first.
 * @param stacks - Tank names, colours, and used litres.
 * @param gained - Gained litres per day.
 * @param shared - True when the gained line is drawn.
 * @param markGains - True when large gains are marked above the day.
 * @param max - The usage scale.
 * @param centers - The x position of each day.
 * @param slot - The hit width of one day.
 * @param plot - Figure width.
 * @returns The hover columns.
 */
function usageColumns(
  dates: readonly string[],
  stacks: readonly { name: string; color: string; values: readonly number[] }[],
  gained: readonly number[],
  shared: boolean,
  markGains: boolean,
  max: number,
  centers: readonly number[],
  slot: number,
  plot: number,
): ChartColumn[] {
  const year = crossesYear(dates);
  const columns: ChartColumn[] = [];
  dates.forEach((date, index) => {
    const values = stacks.map((stack) => stack.values[index] ?? 0);
    const gain = gained[index] ?? 0;
    const hasBar = values.some((value) => value > 0);
    const hasMark = markGains && gain > 0;
    if (!hasBar && !shared && !hasMark) {
      return;
    }
    const lines: ChartCalloutLine[] = stacks.map((stack, stackIndex) => ({
      color: stack.color,
      name: stack.name,
      text: `${litresText(values[stackIndex] ?? 0)} L`,
    }));
    if (shared || hasMark) {
      lines.push({ color: GAINED_COLOR, name: "Gained", text: `${litresText(gain)} L` });
    }
    let top = BASE;
    if (hasBar) {
      const total = values.reduce((sum, value) => sum + value, 0);
      top = BASE - (total / max) * PLOT;
    }
    if (shared) {
      top = Math.min(top, BASE - (gain / max) * PLOT);
    } else if (!hasBar && hasMark) {
      top = 30;
    }
    columns.push(chartColumn(axisDay(date, year), lines, centers[index] ?? 0, slot, top, plot));
  });
  return columns;
}

/**
 * Build one hover column for each forecast point.
 *
 * Rain is always listed. A temperature is listed only when that reading exists.
 *
 * @param labels - Axis text. An empty string is not used as the heading when a heading is supplied.
 * @param headings - Callout headings. A blank entry falls back to the axis label.
 * @param rain - Millimetres. Null is a missing reading.
 * @param temperatures - Named temperature series.
 * @param count - The number of points.
 * @param centers - The x position of each point.
 * @param slot - The hit width of one point.
 * @param rainScale - The rainfall scale. Zero rain uses 1.
 * @param suppliedTemp - Temperature readings that were supplied, used for the shared scale.
 * @param plot - Figure width.
 * @returns One column per point.
 */
function forecastColumns(
  labels: readonly string[],
  headings: readonly string[] | undefined,
  rain: readonly (number | null)[],
  temperatures: readonly { name: string; color: string; values: readonly (number | null)[] }[],
  count: number,
  centers: readonly number[],
  slot: number,
  rainScale: number,
  suppliedTemp: readonly number[],
  plot: number,
): ChartColumn[] {
  const bounds = suppliedTemp.length === 0 ? null : fittedBounds(suppliedTemp);
  const yOf = bounds === null
    ? null
    : (value: number) => BASE - ((value - bounds.min) / (bounds.max - bounds.min)) * PLOT;
  const columns: ChartColumn[] = [];
  for (let index = 0; index < count; index += 1) {
    const rainValue = rain[index] ?? null;
    const lines: ChartCalloutLine[] = [{ color: RAIN_COLOR, name: "Rain", text: rainText(rainValue) }];
    let top = BASE;
    if (rainValue !== null && rainValue > 0) {
      top = BASE - (rainValue / rainScale) * PLOT;
    }
    if (yOf !== null) {
      for (const item of temperatures) {
        const reading = item.values[index];
        if (reading === null || reading === undefined) {
          continue;
        }
        lines.push({ color: item.color, name: item.name, text: temperatureText(reading) });
        top = Math.min(top, yOf(reading));
      }
    }
    const heading = headings?.[index] || labels[index] || "";
    columns.push(chartColumn(heading, lines, centers[index] ?? 0, slot, top, plot));
  }
  return columns;
}

/**
 * Assemble one hover column.
 *
 * @param label - The date or hour.
 * @param lines - The series rows.
 * @param x - The column centre.
 * @param width - The hit width.
 * @param top - The highest mark.
 * @param plot - Figure width.
 * @returns The column and its card.
 */
function chartColumn(
  label: string,
  lines: ChartCalloutLine[],
  x: number,
  width: number,
  top: number,
  plot: number,
): ChartColumn {
  return {
    label,
    x,
    width,
    top,
    lines,
    title: columnTitle(label, lines),
    callout: calloutFrame(label, lines, x, top, plot),
  };
}

/**
 * Join a callout heading and its rows.
 *
 * @param label - The date or hour. An empty string is left out.
 * @param lines - The series rows.
 * @returns One line of text per row.
 */
function columnTitle(label: string, lines: readonly { name: string; text: string }[]): string {
  const rows = lines.map((line) => `${line.name} ${line.text}`);
  if (label === "") {
    return rows.join("\n");
  }
  return [label, ...rows].join("\n");
}

/**
 * Place the callout card above a mark, inside the plot.
 *
 * The card is centred on the column. It pins to the left or right inset
 * when centring would leave the figure, and to the top inset when it
 * would leave the top.
 *
 * @param label - The date or hour. An empty string draws no heading.
 * @param lines - The series rows.
 * @param x - The column centre.
 * @param top - The highest mark.
 * @param plotWidth - The figure width.
 * @returns The card rectangle and which edge it is pinned to.
 */
export function calloutFrame(
  label: string,
  lines: readonly { name: string; text: string }[],
  x: number,
  top: number,
  plotWidth: number,
): CalloutFrame {
  const content = Math.max(
    label.length * CALLOUT_CHAR,
    ...lines.map((line) => CALLOUT_SWATCH + `${line.name} ${line.text}`.length * CALLOUT_CHAR),
    0,
  );
  const width = content + CALLOUT_PAD_X * 2;
  const rows = (label === "" ? 0 : 1) + lines.length;
  const height = CALLOUT_PAD_Y * 2 + rows * CALLOUT_LINE;
  let anchor: CalloutFrame["anchor"] = "middle";
  let left = x - width / 2;
  if (left < CALLOUT_INSET) {
    anchor = "start";
    left = CALLOUT_INSET;
  } else if (left + width > plotWidth - CALLOUT_INSET) {
    anchor = "end";
    left = plotWidth - CALLOUT_INSET - width;
  }
  const rawY = top - CALLOUT_GAP - height;
  return { x: left, y: rawY < CALLOUT_INSET ? CALLOUT_INSET : rawY, width, height, anchor };
}

/**
 * Find the column whose slot contains a pointer.
 *
 * The shared edge between two columns belongs to the earlier column.
 *
 * @param columns - Columns in chart order. Each `x` is the centre.
 * @param pointerX - Pointer position in viewBox units.
 * @returns The column index, or null when the pointer is outside every slot.
 */
export function columnIndexAt(
  columns: readonly { x: number; width: number }[],
  pointerX: number,
): number | null {
  const index = columns.findIndex((column) => {
    const left = column.x - column.width / 2;
    return pointerX >= left && pointerX <= left + column.width;
  });
  return index === -1 ? null : index;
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
  const withYear = crossesYear(dates);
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
 * Report whether a series starts and ends in different years.
 *
 * @param dates - ISO dates.
 * @returns True when the first and last years differ.
 */
function crossesYear(dates: readonly string[]): boolean {
  const first = dates[0] ?? "";
  const last = dates[dates.length - 1] ?? first;
  return first.slice(0, 4) !== last.slice(0, 4);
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
