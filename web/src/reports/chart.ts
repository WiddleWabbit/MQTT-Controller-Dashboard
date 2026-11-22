import { litresText } from "./window";

/** How far back a history chart looks. */
export type HistorySpan = "24h" | "7d" | "30d" | "1y";

/** One point from `GET /api/history`. Litres are already computed. */
export interface HistoryPoint {
  received_at: string;
  payload: string;
  litres: number | null;
  fill_fraction: number | null;
}

/** A history response. The points are already the series to plot. */
export interface HistoryResponse {
  object_id: string;
  kind: string;
  from: string;
  to: string;
  on_seconds: number | null;
  points: HistoryPoint[];
}

const SPANS: Record<HistorySpan, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "1y": 365 * 24 * 60 * 60 * 1000,
};

/**
 * Build the history request for one object and one span.
 *
 * @param objectId - Yard object id.
 * @param span - Window length.
 * @param now - Current instant in milliseconds.
 * @returns A path beginning with `/api/history`.
 */
export function historyPath(objectId: string, span: HistorySpan, now: number): string {
  const params = new URLSearchParams({
    object_id: objectId,
    from: new Date(now - SPANS[span]).toISOString(),
    to: new Date(now).toISOString(),
  });
  return `/api/history?${params.toString()}`;
}

/**
 * Turn a history response into the arrays a chart plots.
 *
 * The points are used in order. A tank plots litres. A zone or pump plots
 * 1 while the payload is `on` and 0 otherwise.
 *
 * @param history - Response from `GET /api/history`.
 * @returns Parallel time and value arrays.
 */
export function chartSeries(history: HistoryResponse): { x: number[]; y: Array<number | null> } {
  const x: number[] = [];
  const y: Array<number | null> = [];
  for (const point of history.points) {
    x.push(Date.parse(point.received_at));
    y.push(history.kind === "tank" ? point.litres : point.payload === "on" ? 1 : 0);
  }
  return { x, y };
}

/**
 * Whole-litre labels for a tank chart's value axis.
 *
 * The plotted series stays at full precision. Only the tick text is rounded.
 *
 * @param splits - Tick values in litres.
 * @returns One grouped integer per tick. `148.798` is `149`.
 */
export function litreAxisLabels(splits: readonly number[]): string[] {
  return splits.map((split) => litresText(split));
}

/**
 * Format a zone or pump on-time.
 *
 * @param seconds - Whole seconds from the history response.
 * @returns A short label such as `2 h 5 min`.
 */
export function onDurationText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  if (hours > 0) {
    return `${hours} h ${minutes} min`;
  }
  if (minutes > 0) {
    return `${minutes} min`;
  }
  return `${whole} s`;
}
