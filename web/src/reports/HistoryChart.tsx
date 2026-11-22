import { useEffect, useRef, useState } from "react";
import {
  chartSeries,
  historyPath,
  litreAxisLabels,
  onDurationText,
  type HistoryResponse,
  type HistorySpan,
} from "./chart";

const RANGES: { span: HistorySpan; label: string }[] = [
  { span: "24h", label: "24 hours" },
  { span: "7d", label: "7 days" },
  { span: "30d", label: "30 days" },
  { span: "1y", label: "1 year" },
];

/**
 * Chart of one tank, zone, or pump.
 *
 * The request runs after paint, so the object page does not wait on it.
 * The plotted arrays are the ones `GET /api/history` already returned.
 *
 * @param props - The yard object id.
 * @returns Range buttons, the on-time line, and the plot host.
 */
export function HistoryChart(props: { objectId: string }) {
  const [span, setSpan] = useState<HistorySpan>("24h");
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState("");
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setHistory(null);
    setError("");
    void fetch(historyPath(props.objectId, span, Date.now()), {
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("history");
        }
        return (await response.json()) as HistoryResponse;
      })
      .then((body) => {
        if (!controller.signal.aborted) {
          setHistory(body);
        }
      })
      .catch((reason: unknown) => {
        if (isAbort(reason) || controller.signal.aborted) {
          return;
        }
        setError("History could not be loaded.");
      });
    return () => controller.abort();
  }, [props.objectId, span]);

  useEffect(() => {
    const node = host.current;
    if (node === null || history === null || history.points.length === 0) {
      return;
    }
    let cancelled = false;
    let plot: { destroy: () => void; setSize: (size: { width: number; height: number }) => void } | null = null;
    const series = chartSeries(history);
    const kind = history.kind;
    const observer = new ResizeObserver(() => {
      const width = node.clientWidth;
      if (plot !== null && width > 0) {
        plot.setSize({ width, height: 220 });
      }
    });
    observer.observe(node);
    void import("uplot").then((mod) => {
      if (cancelled || host.current !== node) {
        return;
      }
      const Chart = mod.default;
      const stepped = Chart.paths.stepped;
      plot = new Chart(
        {
          width: node.clientWidth > 0 ? node.clientWidth : 280,
          height: 220,
          legend: { show: false },
          cursor: { drag: { x: false, y: false } },
          axes: [
            {},
            kind === "tank" ? { values: (_self, splits) => litreAxisLabels(splits) } : {},
          ],
          series: [
            {},
            {
              label: kind === "tank" ? "Litres" : "On",
              stroke: "#4f7cff",
              width: 2,
              spanGaps: false,
              paths: stepped === undefined ? undefined : stepped({ align: 1 }),
            },
          ],
        },
        [series.x, series.y],
        node,
      );
    });
    return () => {
      cancelled = true;
      observer.disconnect();
      plot?.destroy();
    };
  }, [history]);

  const onLabel =
    history !== null && history.on_seconds !== null ? `On for ${onDurationText(history.on_seconds)}` : null;
  return (
    <section className="history" aria-label="History">
      <div className="history-ranges">
        {RANGES.map((range) => (
          <button
            key={range.span}
            type="button"
            aria-pressed={span === range.span}
            onClick={() => setSpan(range.span)}
          >
            {range.label}
          </button>
        ))}
      </div>
      {error !== "" ? <p className="warn">{error}</p> : null}
      {onLabel !== null ? <p className="meta">{onLabel}</p> : null}
      {history !== null && history.points.length === 0 ? (
        <p className="meta">No samples yet. History starts from the next report.</p>
      ) : null}
      <div className="history-plot" ref={host} />
    </section>
  );
}

/**
 * Report whether a fetch failure is the abort from leaving the page.
 *
 * @param reason - Value caught from `fetch`.
 * @returns True when the request was aborted.
 */
function isAbort(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "AbortError";
}
