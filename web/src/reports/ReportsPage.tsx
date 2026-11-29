import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { onDurationText } from "./chart";
import {
  CALLOUT_DOT,
  CALLOUT_ROW,
  CALLOUT_TEXT_X,
  CALLOUT_TEXT_Y,
  CHART_HEIGHT,
  CHART_WIDTH,
  columnIndexAt,
  compareBars,
  forecastChart,
  lineChart,
  PLOT_HEIGHT,
  PLOT_TOP,
  usageChart,
  type ChartColumn,
  type ForecastFigure,
  type LineFigure,
  type UsageFigure,
} from "./charts";
import { scheduleColourHex } from "../schedules/colours";
import type { ScheduleRow } from "../schedules/form";
import { scheduleWhen } from "../schedules/summary";
import { COLOURS } from "../yard/colours";
import type { ColourToken } from "../yard/types";
import {
  BALANCE_CAPTION,
  COMPARE_CAPTION,
  SUPPLY_CAPTION,
  chosenRows,
  civilDate,
  civilIso,
  combineTanks,
  countText,
  dayLabel,
  groupedRows,
  litresText,
  manualNote,
  netText,
  parseCivil,
  presetRange,
  rangeInstants,
  reportPath,
  rowChoices,
  spanDays,
  spanText,
  usageCaption,
  type CivilDate,
  type DayTotal,
  type Preset,
  type RowSpan,
  type TankDay,
} from "./window";
import {
  NO_DAYS,
  NO_HOURS,
  forecastDayLabel,
  gradeLabel,
  hourAxisText,
  hourClock,
  rainText,
  rangeText,
  temperatureText,
  weatherCredit,
  weatherEmpty,
  type WeatherBody,
  type WeatherChart,
} from "./weather";

/** One day in a report response. */
export interface ReportDay {
  date: string;
  gained_l: number;
  used_l: number;
  end_l: number | null;
}

/** One tank in a report response. */
export interface ReportTank {
  id: string;
  name: string;
  colour: string;
  days: ReportDay[];
}

/** One finished run in a report response. */
export interface ReportRun {
  schedule_id: string;
  start: string;
  water_l: number;
  cycles: number;
  on_seconds: number;
}

/** `GET /api/reports`. Litres are already rounded. */
export interface ReportBody {
  timezone: string;
  tanks: ReportTank[];
  /** Live definitions, plus a superseded one that has a run in the window. */
  schedules?: ScheduleRow[];
  runs: ReportRun[];
  manual: { runs: number; water_l: number; cycles: number; on_seconds: number };
}

type ChartKind = "usage" | "balance" | "supply";
type ReportTab = "water" | "schedules" | "weather";

const WEATHER_CHARTS: { id: WeatherChart; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "days", label: "Coming days" },
];

/** Hourly temperature, and the high on a coming day. */
const TEMPERATURE = "#c2410c";

/** The low on a coming day. */
const TEMPERATURE_LOW = "#0e7490";

const CHARTS: { id: ChartKind; label: string }[] = [
  { id: "usage", label: "Usage" },
  { id: "balance", label: "Gain / loss" },
  { id: "supply", label: "Supply" },
];

const PRESETS: { id: Preset; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "Last week" },
  { id: "month", label: "Last month" },
  { id: "custom", label: "Custom" },
];

/**
 * Show water use and schedule runs for a window.
 *
 * The date control opens on last week. Tanks and schedules start ticked.
 * Leaving the page drops those choices. Pass `report` to draw a fixture
 * without fetching.
 *
 * @param props - The clock, the site zone, the schedules, and an optional fixture.
 * @returns The reports sheet.
 */
export function ReportsPage(props: {
  timeZone: string;
  now: Date;
  schedules: ScheduleRow[];
  report?: ReportBody | null;
  error?: string;
  /** Opens on Water usage. Tests pass `schedules` or `weather` to draw that tab. */
  initialTab?: ReportTab;
  /** Stored forecast. Passed by tests so the weather tab does not fetch. */
  weather?: WeatherBody;
  weatherError?: string;
  /** Opens the hourly chart. Tests pass `days` to draw the later days. */
  initialWeatherChart?: WeatherChart;
}) {
  const [tab, setTab] = useState<ReportTab>(props.initialTab ?? "water");
  const [preset, setPreset] = useState<Preset>("week");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [chart, setChart] = useState<ChartKind>("usage");
  const [rowChoice, setRowChoice] = useState<RowSpan | null>(null);
  const [hiddenTanks, setHiddenTanks] = useState<ReadonlySet<string>>(new Set());
  const [hiddenSchedules, setHiddenSchedules] = useState<ReadonlySet<string>>(new Set());
  const [loaded, setLoaded] = useState<ReportBody | null>(null);
  const [loadError, setLoadError] = useState("");
  const [weatherChart, setWeatherChart] = useState<WeatherChart>(props.initialWeatherChart ?? "today");
  const [weatherLoaded, setWeatherLoaded] = useState<WeatherBody | null>(null);
  const [weatherLoadError, setWeatherLoadError] = useState("");
  const whenRef = useRef<HTMLDivElement>(null);
  const today = civilDate(props.now, props.timeZone);
  const custom = preset === "custom" ? { start: parseCivil(customStart), end: parseCivil(customEnd) } : null;
  const dates = custom?.start && custom.end ? { start: custom.start, end: custom.end } : preset === "custom" ? null : presetRange(preset, props.now, props.timeZone);
  const invalid = dates !== null && civilIso(dates.end) < civilIso(dates.start);
  const instants = dates === null || invalid ? null : rangeInstants(preset, dates.start, dates.end, props.timeZone, props.now);
  const fromIso = instants?.from.toISOString() ?? "";
  const toIso = instants?.to.toISOString() ?? "";

  useEffect(() => {
    if (!menuOpen) {
      return undefined;
    }
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && whenRef.current !== null && !whenRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  useEffect(() => {
    if (props.report !== undefined || fromIso === "" || toIso === "") {
      return undefined;
    }
    const controller = new AbortController();
    setLoaded(null);
    setLoadError("");
    void fetch(reportPath(new Date(fromIso), new Date(toIso)), { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("load");
        }
        return (await response.json()) as ReportBody;
      })
      .then((body) => {
        setLoaded(body);
        setLoadError("");
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") {
          return;
        }
        setLoadError("The report could not be loaded.");
      });
    return () => controller.abort();
  }, [props.report, fromIso, toIso]);

  useEffect(() => {
    if (tab !== "weather" || props.weather !== undefined) {
      return undefined;
    }
    const controller = new AbortController();
    setWeatherLoaded(null);
    setWeatherLoadError("");
    void fetch("/api/weather", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("load");
        }
        return (await response.json()) as WeatherBody;
      })
      .then((body) => {
        setWeatherLoaded(body);
        setWeatherLoadError("");
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") {
          return;
        }
        setWeatherLoadError("The report could not be loaded.");
      });
    return () => controller.abort();
  }, [props.weather, tab]);

  const report = props.report !== undefined ? props.report : loaded;
  const error = props.error ?? (props.report !== undefined ? "" : loadError);
  const weatherReport = props.weather !== undefined ? props.weather : weatherLoaded;
  const weatherProblem = props.weatherError ?? (props.weather !== undefined ? "" : weatherLoadError);
  const label = PRESETS.find((item) => item.id === preset)?.label ?? "Custom";
  const dateLabel = dates === null ? "Choose dates" : spanText(dates.start, dates.end, today);

  const choosePreset = (next: Preset) => {
    if (next === "custom") {
      if (customStart === "" || customEnd === "") {
        const seed = dates ?? presetRange("week", props.now, props.timeZone);
        setCustomStart(civilIso(seed.start));
        setCustomEnd(civilIso(seed.end));
      }
      setPreset("custom");
      setMenuOpen(true);
      return;
    }
    setPreset(next);
    setMenuOpen(false);
  };

  let body = <p className="empty">Loading the report.</p>;
  if (tab === "weather") {
    body = weatherProblem !== "" ? (
      <p className="empty">{weatherProblem}</p>
    ) : weatherReport === null ? (
      <p className="empty">Loading the report.</p>
    ) : (
      <WeatherReport report={weatherReport} timeZone={props.timeZone} chart={weatherChart} onChart={setWeatherChart} />
    );
  } else if (invalid) {
    body = <p className="empty">The end is before the start.</p>;
  } else if (error !== "") {
    body = <p className="empty">{error}</p>;
  } else if (report !== null && dates !== null) {
    body = tab === "water" ? (
      <WaterReport
        report={report}
        dates={dates}
        hidden={hiddenTanks}
        chart={chart}
        rowChoice={rowChoice}
        onChart={setChart}
        onRows={setRowChoice}
        onToggleTank={(id) => setHiddenTanks((current) => toggleId(current, id))}
      />
    ) : (
      <ScheduleReport
        report={report}
        dates={dates}
        timeZone={props.timeZone}
        schedules={report.schedules ?? props.schedules}
        hidden={hiddenSchedules}
        onToggle={(id) => setHiddenSchedules((current) => toggleId(current, id))}
      />
    );
  }

  return (
    <section className="reports page">
      <div className="reports-head">
        <h1>Reports</h1>
        <div className="when" ref={whenRef}>
          <button
            type="button"
            className="when-btn"
            disabled={tab === "weather"}
            aria-expanded={menuOpen && tab !== "weather"}
            aria-haspopup="dialog"
            onClick={() => {
              if (tab === "weather") {
                return;
              }
              setMenuOpen((open) => !open);
            }}
          >
            <strong>{label}</strong>
            <span>{dateLabel}</span>
          </button>
          <div className="when-menu" role="dialog" aria-label="Date range" hidden={tab === "weather" || !menuOpen}>
            {PRESETS.map((item) => (
              <button key={item.id} type="button" aria-pressed={preset === item.id} onClick={() => choosePreset(item.id)}>
                {item.label}
              </button>
            ))}
            <div className="when-custom" hidden={preset !== "custom"}>
              <label>
                From
                <input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} />
              </label>
              <label>
                To
                <input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} />
              </label>
            </div>
          </div>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Report">
        <button type="button" role="tab" aria-selected={tab === "water"} onClick={() => setTab("water")}>
          Water usage
        </button>
        <button type="button" role="tab" aria-selected={tab === "schedules"} onClick={() => setTab("schedules")}>
          Schedules
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "weather"}
          onClick={() => {
            setTab("weather");
            setMenuOpen(false);
          }}
        >
          Weather
        </button>
      </div>
      {body}
    </section>
  );
}

/**
 * Add or remove an id.
 *
 * @param current - Ids that are hidden.
 * @param id - The id to flip.
 * @returns The next set.
 */
function toggleId(current: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

/**
 * Draw the water cards, the chart, the tank list, and the table.
 *
 * @param props - The report, the window, and the chart choices.
 * @returns The water usage report.
 */
function WaterReport(props: {
  report: ReportBody;
  dates: { start: CivilDate; end: CivilDate };
  hidden: ReadonlySet<string>;
  chart: ChartKind;
  rowChoice: RowSpan | null;
  onChart: (chart: ChartKind) => void;
  onRows: (span: RowSpan) => void;
  onToggleTank: (id: string) => void;
}) {
  const tanks = props.report.tanks.map((tank) => ({
    ...tank,
    hex: tankHex(tank.colour),
    days: tank.days.filter((day) => inDates(day.date, props.dates)).map(toTankDay),
  }));
  const included = new Set(tanks.filter((tank) => !props.hidden.has(tank.id)).map((tank) => tank.id));
  const days = combineTanks(tanks, included);
  const daysCount = spanDays(props.dates.start, props.dates.end);
  const span = chosenRows(daysCount, props.rowChoice);
  const crossesYear = props.dates.start.year !== props.dates.end.year;
  const groups = groupedRows(days, span, crossesYear).slice().reverse();
  const gained = days.reduce((sum, day) => sum + day.gainedL, 0);
  const used = days.reduce((sum, day) => sum + day.usedL, 0);
  const held = days.length === 0 ? null : days[days.length - 1]?.heldL ?? null;
  const blank = included.size === 0 || days.length === 0;
  const figure = blank || held === null ? "—" : `${litresText(held)} L`;
  const cards = [
    { value: figure, label: "Current", positive: false },
    { value: blank ? "—" : `${litresText(gained)} L`, label: "Gained", positive: false },
    { value: blank ? "—" : `${litresText(used)} L`, label: "Used", positive: false },
    { value: blank ? "—" : netText(gained, used), label: "Net", positive: !blank && gained - used > 0 },
  ];
  const empty = included.size === 0 ? "Choose a tank." : days.length === 0 ? "Nothing in this window." : null;
  return (
    <>
      <div className="stats">
        {cards.map((card) => (
          <div className="stat" key={card.label}>
            <b className={card.positive ? "pos" : undefined}>{card.value}</b>
            <span>{card.label}</span>
          </div>
        ))}
      </div>
      <div className="usage">
        <section>
          <div className="section-head">
            <MiniTabs label="Chart" selected={props.chart} choices={CHARTS} onSelect={props.onChart} />
          </div>
          {empty !== null ? <p className="empty">{empty}</p> : <WaterChart days={days} tanks={tanks.filter((tank) => included.has(tank.id))} chart={props.chart} />}
        </section>
        <section>
          <h2>Tanks</h2>
          <ul className="tanks">
            {tanks.map((tank) => {
              const on = included.has(tank.id);
              const end = tank.days[tank.days.length - 1]?.endL;
              const fell = tank.days.reduce((sum, day) => sum + day.usedL, 0);
              return (
                <li key={tank.id} className={on ? undefined : "is-off"}>
                  <label>
                    <input type="checkbox" checked={on} onChange={() => props.onToggleTank(tank.id)} />
                    <i className="swatch" style={{ background: tank.hex }} />
                    <span>
                      {tank.name}
                      <small>
                        {end == null ? "—" : `${litresText(end)} L`} · used {litresText(fell)} L
                      </small>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
      {days.length === 0 ? null : (
        <div className="table-wrap">
          <div className="section-head">
            <MiniTabs label="Table rows" selected={span} choices={rowChoices(daysCount)} onSelect={props.onRows} />
          </div>
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th className="num">Used</th>
                <th className="num">Gained</th>
                <th className="num">In the tanks</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td className="num">{litresText(row.usedL)} L</td>
                  <td className="num">{litresText(row.gainedL)} L</td>
                  <td className="num">{row.heldL === null ? "—" : `${litresText(row.heldL)} L`}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Window</td>
                <td className="num">{litresText(used)} L</td>
                <td className="num">{litresText(gained)} L</td>
                <td className="num">{figure}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

/**
 * Draw the selected chart.
 *
 * @param props - Combined days, the ticked tanks, and which chart is open.
 * @returns The figure and its note.
 */
function WaterChart(props: {
  days: DayTotal[];
  tanks: { id: string; name: string; hex: string; days: TankDay[] }[];
  chart: ChartKind;
}) {
  const dates = props.days.map((day) => day.date);
  if (props.chart === "balance") {
    return (
      <ChartSlot>
        {(width) => {
          const figure = lineChart(
            dates,
            [
              { name: "Gained", color: "#178a4c", values: props.days.map((day) => day.gainedL) },
              { name: "Used", color: "#1b1d22", values: props.days.map((day) => day.usedL) },
            ],
            "zero",
            width,
          );
          return (
            <>
              <LineSvg label="Gain and loss" figure={figure} />
              <div className="legend">
                <span><i className="swatch" style={{ background: "#178a4c" }} />Gained</span>
                <span><i className="swatch" style={{ background: "#1b1d22" }} />Used</span>
              </div>
              <p className="note">{BALANCE_CAPTION}</p>
            </>
          );
        }}
      </ChartSlot>
    );
  }
  if (props.chart === "supply") {
    const color = props.tanks.length === 1 ? props.tanks[0]?.hex ?? "#2f5bff" : "#2f5bff";
    return (
      <ChartSlot>
        {(width) => {
          const figure = lineChart(dates, [{ name: "Held", color, values: props.days.map((day) => day.heldL) }], "fit", width);
          return (
            <>
              <LineSvg label="Water in the tanks" figure={figure} />
              <div className="legend">
                <span><i className="swatch" style={{ background: color }} />Held at the end of the day</span>
              </div>
              <p className="note">{SUPPLY_CAPTION}</p>
            </>
          );
        }}
      </ChartSlot>
    );
  }
  const stacks = props.tanks.map((tank) => ({
    name: tank.name,
    color: tank.hex,
    values: props.days.map((day) => tank.days.find((item) => item.date === day.date)?.usedL ?? 0),
  }));
  return (
    <ChartSlot>
      {(width) => {
        const figure = usageChart(dates, stacks, props.days.map((day) => day.gainedL), width);
        return (
          <>
            <UsageSvg figure={figure} />
            <div className="legend">
              <span>Bars are water used, in tank colours</span>
              {figure.shared ? (
                <span><i className="swatch" style={{ background: "#178a4c" }} />Gained</span>
              ) : figure.markGains ? (
                <span className="gain-key">+ numbers are litres gained</span>
              ) : null}
            </div>
            <p className="note">{usageCaption(figure.shared, figure.markGains)}</p>
          </>
        );
      }}
    </ChartSlot>
  );
}

/**
 * Draw the usage chart.
 *
 * @param props - Geometry from `usageChart`.
 * @returns The svg.
 */
function UsageSvg(props: { figure: UsageFigure }) {
  const figure = props.figure;
  return (
    <HoverChart label="Water used and gained" width={figure.width} columns={figure.columns}>
      <line x1="8" y1="168" x2={figure.width - 8} y2="168" stroke="#e6e8ee" />
      {figure.bars.map((bar, index) => (
        <rect key={index} x={bar.x.toFixed(1)} y={bar.y.toFixed(1)} width={bar.width.toFixed(1)} height={bar.height.toFixed(1)} fill={bar.color} />
      ))}
      {figure.line === null ? null : <path d={figure.line} fill="none" stroke="#178a4c" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
      {figure.gainLabels.map((label) => (
        <text key={label.text + label.x} x={label.x.toFixed(1)} y="30" textAnchor="middle" fill="#178a4c" fontSize="11">
          {label.text}
        </text>
      ))}
      {figure.axis.map((label) => (
        <text key={label.text + label.x} x={label.x.toFixed(1)} y="192" textAnchor="middle" fill="#8b909a" fontSize="11">
          {label.text}
        </text>
      ))}
      <text x="8" y="16" fill="#8b909a" fontSize="11">{figure.scaleLabel}</text>
    </HoverChart>
  );
}

/**
 * Draw a line chart.
 *
 * @param props - The accessible name and the geometry.
 * @returns The svg.
 */
function LineSvg(props: { label: string; figure: LineFigure }) {
  return (
    <HoverChart label={props.label} width={props.figure.width} columns={props.figure.columns}>
      <line x1="8" y1="168" x2={props.figure.width - 8} y2="168" stroke="#e6e8ee" />
      {props.figure.paths.map((path) => (
        <path key={path.d} d={path.d} fill="none" stroke={path.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {props.figure.dots.map((dot, index) => (
        <circle key={index} cx={dot.cx.toFixed(1)} cy={dot.cy.toFixed(1)} r="2.5" fill={dot.color} />
      ))}
      {props.figure.axis.map((label) => (
        <text key={label.text + label.x} x={label.x.toFixed(1)} y="192" textAnchor="middle" fill="#8b909a" fontSize="11">
          {label.text}
        </text>
      ))}
      <text x="8" y="16" fill="#8b909a" fontSize="11">{props.figure.scaleLabel}</text>
    </HoverChart>
  );
}

/**
 * Draw the schedule averages, the bars, and the runs.
 *
 * @param props - The report, the schedules, and which ones are ticked.
 * @returns The schedules report.
 */
function ScheduleReport(props: {
  report: ReportBody;
  dates: { start: CivilDate; end: CivilDate };
  timeZone: string;
  schedules: ScheduleRow[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const crossesYear = props.dates.start.year !== props.dates.end.year;
  const selected = props.schedules.filter((schedule) => !props.hidden.has(schedule.id));
  const runs = props.report.runs
    .filter((run) => selected.some((schedule) => schedule.id === run.schedule_id))
    .filter((run) => inDates(civilIso(civilDate(new Date(run.start), props.timeZone)), props.dates))
    .slice()
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const cards = runCards(runs);
  const rows = selected.map((schedule) => {
    const own = runs.filter((run) => run.schedule_id === schedule.id);
    const avg = own.length === 0 ? 0 : own.reduce((sum, run) => sum + run.water_l, 0) / own.length;
    return { name: scheduleBarName(schedule, selected), color: scheduleColourHex(schedule.colour), avgWater: avg };
  });
  const note = manualNote(props.report.manual.runs, props.report.manual.water_l, props.report.manual.cycles);
  return (
    <>
      <div className="stats">
        {cards.map((card) => (
          <div className="stat" key={card.label}>
            <b>{card.value}</b>
            <span>{card.label}</span>
          </div>
        ))}
      </div>
      <div className="compare">
        <section>
          <h2>Schedules</h2>
          <ul className="picks">
            {props.schedules.map((schedule) => {
              const on = !props.hidden.has(schedule.id);
              return (
                <li key={schedule.id} className={on ? undefined : "is-off"}>
                  <label>
                    <input type="checkbox" checked={on} onChange={() => props.onToggle(schedule.id)} />
                    <i className="swatch" style={{ background: scheduleColourHex(schedule.colour) }} />
                    <span>
                      {schedule.name}
                      <small>
                        {scheduleWhen(
                          schedule.days,
                          schedule.start_minute,
                          schedule.duration_seconds,
                          schedule.anchor,
                          schedule.sun_offset_minutes,
                        )}
                      </small>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
        <section>
          {selected.length === 0 ? <p className="empty">Choose a schedule.</p> : (
            <>
              <h2>Average water per run</h2>
              <ChartSlot>
                {(width) => {
                  const bars = compareBars(rows, width);
                  return (
                    <svg className="bars" style={{ height: bars.height }} viewBox={`0 0 ${bars.width} ${bars.height}`} role="img" aria-label="Average water per run">
                      {bars.bars.map((bar) => (
                        <g key={bar.name}>
                          <text x="0" y={bar.y + 14} fill="#1b1d22" fontSize="13">{bar.name}</text>
                          <rect x={bar.x} y={bar.y} width={bar.width.toFixed(1)} height="18" rx="4" fill={bar.color} />
                          <text x={(136 + bar.width).toFixed(1)} y={bar.y + 14} fill="#8b909a" fontSize="12">{bar.label}</text>
                        </g>
                      ))}
                    </svg>
                  );
                }}
              </ChartSlot>
            </>
          )}
        </section>
      </div>
      <p className="note">{COMPARE_CAPTION}</p>
      <div className="table-wrap">
        <div className="section-head">
          <h2>Runs</h2>
        </div>
        {selected.length === 0 ? <p className="empty">Choose a schedule.</p> : runs.length === 0 ? <p className="empty">No finished runs in this window.</p> : (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Schedule</th>
                <th className="num">Water</th>
                <th className="num">Cycles</th>
                <th className="num">Pump on</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const schedule = props.schedules.find((item) => item.id === run.schedule_id);
                const when = dayLabel(civilDate(new Date(run.start), props.timeZone), crossesYear);
                return (
                  <tr key={run.schedule_id + run.start}>
                    <td>{when}</td>
                    <td>
                      <i className="swatch" style={{ background: scheduleColourHex(schedule?.colour ?? "royal") }} />
                      {schedule?.name ?? run.schedule_id}
                    </td>
                    <td className="num">{litresText(run.water_l)} L</td>
                    <td className="num">{countText(run.cycles, "cycle", "cycles")}</td>
                    <td className="num">{onDurationText(run.on_seconds)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {note === null ? null : <p className="note">{note}</p>}
    </>
  );
}

/**
 * Name one bar so two versions of a schedule stay apart.
 *
 * @param schedule - The definition this bar draws.
 * @param schedules - The definitions on the chart.
 * @returns The schedule name, with the duration when another bar shares it.
 */
function scheduleBarName(schedule: ScheduleRow, schedules: readonly ScheduleRow[]): string {
  const sameName = schedules.filter((item) => item.name === schedule.name);
  if (sameName.length < 2) {
    return schedule.name;
  }
  const minutes = schedule.duration_seconds / 60;
  const labelled = `${schedule.name} (${minutes} min)`;
  const sameLength = sameName.filter((item) => item.duration_seconds === schedule.duration_seconds);
  if (sameLength.length < 2) {
    return labelled;
  }
  return `${labelled} ${schedule.id.slice(0, 4)}`;
}

/**
 * Average every selected run into the four cards.
 *
 * A schedule with more runs counts more. No runs leaves the cards blank.
 *
 * @param runs - Finished runs of the ticked schedules.
 * @returns Four card values and labels.
 */
function runCards(runs: readonly ReportRun[]): { value: string; label: string }[] {
  if (runs.length === 0) {
    return [
      { value: "—", label: "Runs" },
      { value: "—", label: "Avg water per run" },
      { value: "—", label: "Avg cycles per run" },
      { value: "—", label: "Avg pump on per run" },
    ];
  }
  const water = runs.reduce((sum, run) => sum + run.water_l, 0) / runs.length;
  const cycles = runs.reduce((sum, run) => sum + run.cycles, 0) / runs.length;
  const seconds = runs.reduce((sum, run) => sum + run.on_seconds, 0) / runs.length;
  return [
    { value: String(runs.length), label: runs.length === 1 ? "Run" : "Runs" },
    { value: `${litresText(water)} L`, label: "Avg water per run" },
    { value: countText(cycles, "cycle", "cycles"), label: "Avg cycles per run" },
    { value: onDurationText(Math.round(seconds)), label: "Avg pump on per run" },
  ];
}

/**
 * Draw the forecast cards, the rain and temperature chart, and the matching table.
 *
 * The chart opens on today's hours. Coming days are the days after today.
 * The rain totals are the ones the server summed. Temperature uses its own scale.
 *
 * @param props - The forecast, the site zone, and which chart is open.
 * @returns The weather report.
 */
function WeatherReport(props: {
  report: WeatherBody;
  timeZone: string;
  chart: WeatherChart;
  onChart: (chart: WeatherChart) => void;
}) {
  const empty = weatherEmpty(props.report.reason);
  if (empty !== null) {
    return <p className="empty">{empty}</p>;
  }
  const now = props.report.now;
  const today = props.report.today;
  const cards = [
    {
      value: now === null ? "—" : temperatureText(now.temperature_c),
      label: now === null ? "Now" : `Now · ${gradeLabel(now.grade)}`,
    },
    {
      value: today === null ? "—" : rangeText(today.temperature_max_c, today.temperature_min_c),
      label: "Temperature Today",
    },
    { value: rainText(today?.precipitation_mm ?? null), label: "Rain today" },
    { value: rainText(props.report.rain_ahead_mm), label: "Rain ahead" },
  ];
  const hourly = props.chart === "today";
  const rows = hourly ? props.report.hours : props.report.days;
  const blank = rows.length === 0;
  const labels = hourly
    ? props.report.hours.map((hour) => hourAxisText(hour.time))
    : props.report.days.map((day) => forecastDayLabel(day.date));
  const rain = hourly
    ? props.report.hours.map((hour) => hour.precipitation_mm)
    : props.report.days.map((day) => day.precipitation_mm);
  const temperatures = hourly
    ? [{ name: "Temperature", color: TEMPERATURE, values: props.report.hours.map((hour) => hour.temperature_c) }]
    : [
        { name: "Low", color: TEMPERATURE_LOW, values: props.report.days.map((day) => day.temperature_min_c) },
        { name: "High", color: TEMPERATURE, values: props.report.days.map((day) => day.temperature_max_c) },
      ];
  const headings = hourly ? props.report.hours.map((hour) => hourClock(hour.time)) : undefined;
  return (
    <>
      <div className="stats">
        {cards.map((card) => (
          <div className="stat" key={card.label}>
            <b>{card.value}</b>
            <span>{card.label}</span>
          </div>
        ))}
      </div>
      <section className="forecast">
        <div className="section-head">
          <MiniTabs label="Forecast" selected={props.chart} choices={WEATHER_CHARTS} onSelect={props.onChart} />
        </div>
        {blank ? <p className="empty">{hourly ? NO_HOURS : NO_DAYS}</p> : (
          <ChartSlot>
            {(width) => {
              const figure = forecastChart(labels, rain, temperatures, width, headings);
              const hasTemperature = figure.temperatureLabel !== null;
              const title = hourly
                ? hasTemperature ? "Rain and temperature through today" : "Rain through today"
                : hasTemperature ? "Rain and temperature on coming days" : "Rain on coming days";
              const rainNote = hourly ? "Each bar is the rain in that hour." : "Each bar is the rain on that day.";
              const temperatureNote = hasTemperature
                ? hourly ? " The line is the temperature." : " The lines are the low and the high."
                : "";
              return (
                <>
                  <ForecastSvg label={title} figure={figure} />
                  <div className="legend">
                    <span><i className="swatch" style={{ background: "#2f5bff" }} />Rain</span>
                    {hourly && hasTemperature ? (
                      <span><i className="swatch" style={{ background: TEMPERATURE }} />Temperature</span>
                    ) : null}
                    {!hourly && hasTemperature ? (
                      <>
                        <span><i className="swatch" style={{ background: TEMPERATURE_LOW }} />Low</span>
                        <span><i className="swatch" style={{ background: TEMPERATURE }} />High</span>
                      </>
                    ) : null}
                  </div>
                  <p className="note">{rainNote}{temperatureNote}</p>
                </>
              );
            }}
          </ChartSlot>
        )}
      </section>
      {blank ? null : hourly ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Weather</th>
                <th className="num">Temperature</th>
                <th className="num">Rain</th>
              </tr>
            </thead>
            <tbody>
              {props.report.hours.map((hour) => (
                <tr key={hour.time}>
                  <td>{hourClock(hour.time)}</td>
                  <td>{gradeLabel(hour.grade)}</td>
                  <td className="num">{temperatureText(hour.temperature_c)}</td>
                  <td className="num">{rainText(hour.precipitation_mm)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Today</td>
                <td />
                <td />
                <td className="num">{rainText(props.report.hour_rain_mm)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Weather</th>
                <th className="num">Low</th>
                <th className="num">High</th>
                <th className="num">Rain</th>
              </tr>
            </thead>
            <tbody>
              {props.report.days.map((day) => (
                <tr key={day.date}>
                  <td>{forecastDayLabel(day.date)}</td>
                  <td>{gradeLabel(day.grade)}</td>
                  <td className="num">{temperatureText(day.temperature_min_c)}</td>
                  <td className="num">{temperatureText(day.temperature_max_c)}</td>
                  <td className="num">{rainText(day.precipitation_mm)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Coming days</td>
                <td />
                <td />
                <td />
                <td className="num">{rainText(props.report.coming_rain_mm)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="note">{weatherCredit(props.report.fetched_at, props.timeZone)}</p>
    </>
  );
}

/**
 * Draw the rainfall bars and the temperature lines.
 *
 * Rain is labelled on the left. Temperature is labelled on the right.
 *
 * @param props - The accessible name and the geometry.
 * @returns The svg.
 */
function ForecastSvg(props: { label: string; figure: ForecastFigure }) {
  const figure = props.figure;
  return (
    <HoverChart label={props.label} width={figure.width} columns={figure.columns}>
      <line x1="8" y1="168" x2={figure.width - 8} y2="168" stroke="#e6e8ee" />
      {figure.bars.map((bar, index) => (
        <rect key={index} x={bar.x.toFixed(1)} y={bar.y.toFixed(1)} width={bar.width.toFixed(1)} height={bar.height.toFixed(1)} fill="#2f5bff" />
      ))}
      {figure.paths.map((path, index) => (
        <path key={index} d={path.d} fill="none" stroke={path.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {figure.dots.map((dot, index) => (
        <circle key={index} cx={dot.cx.toFixed(1)} cy={dot.cy.toFixed(1)} r="2.5" fill={dot.color} />
      ))}
      {figure.axis.map((label) => (
        <text key={label.text + label.x} x={label.x.toFixed(1)} y="192" textAnchor="middle" fill="#8b909a" fontSize="11">
          {label.text}
        </text>
      ))}
      <text x="8" y="16" fill="#8b909a" fontSize="11">{figure.rainLabel}</text>
      {figure.temperatureLabel === null ? null : (
        <text x={figure.width - 8} y="16" textAnchor="end" fill="#8b909a" fontSize="11">{figure.temperatureLabel}</text>
      )}
    </HoverChart>
  );
}

/**
 * Draw a chart and the hover card for the column under the pointer.
 *
 * The card is chosen from the pointer's x, so a card that covers the next
 * column does not switch to that column.
 *
 * @param props - The accessible name, the figure width, the columns, and the marks.
 * @returns The svg.
 */
function HoverChart(props: { label: string; width: number; columns: readonly ChartColumn[]; children: ReactNode }) {
  const [hot, setHot] = useState<number | null>(null);
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const next = bounds.width <= 0
      ? null
      : columnIndexAt(props.columns, ((event.clientX - bounds.left) / bounds.width) * props.width);
    setHot((current) => (current === next ? current : next));
  };
  return (
    <svg
      className="chart"
      viewBox={`0 0 ${props.width} ${CHART_HEIGHT}`}
      role="img"
      aria-label={props.label}
      onPointerMove={move}
      onPointerLeave={() => setHot(null)}
    >
      {props.children}
      {props.columns.map((column, index) => (
        <g key={index} className={index === hot ? "column is-hot" : "column"}>
          <rect
            className="hit"
            x={(column.x - column.width / 2).toFixed(1)}
            y={PLOT_TOP}
            width={column.width.toFixed(1)}
            height={PLOT_HEIGHT}
            fill="transparent"
          >
            <title>{column.title}</title>
          </rect>
          <CalloutCard column={column} />
        </g>
      ))}
    </svg>
  );
}

/**
 * Draw one hidden hover card.
 *
 * The card becomes visible while its column is under the pointer.
 *
 * @param props - The column, including the card rectangle.
 * @returns The card.
 */
function CalloutCard(props: { column: ChartColumn }) {
  const column = props.column;
  const card = column.callout;
  const heading = column.label === "" ? 0 : 1;
  const rowY = (index: number) => card.y + CALLOUT_TEXT_Y + 11 + index * CALLOUT_ROW;
  return (
    <g className="callout" pointerEvents="none">
      <rect
        x={card.x.toFixed(1)}
        y={card.y.toFixed(1)}
        width={card.width.toFixed(1)}
        height={card.height.toFixed(1)}
        rx="8"
        fill="#ffffff"
        stroke="#e6e8ee"
      />
      {column.label === "" ? null : (
        <text x={(card.x + CALLOUT_TEXT_X).toFixed(1)} y={rowY(0).toFixed(1)} fill="#8b909a" fontSize="11">
          {column.label}
        </text>
      )}
      {column.lines.map((line, index) => {
        const y = rowY(heading + index);
        return (
          <g key={`${line.name}-${index}`}>
            <circle cx={(card.x + CALLOUT_TEXT_X + 3).toFixed(1)} cy={(y - 3).toFixed(1)} r="2.5" fill={line.color} />
            <text x={(card.x + CALLOUT_TEXT_X + CALLOUT_DOT).toFixed(1)} y={y.toFixed(1)} fill="#1b1d22" fontSize="11">
              {line.name} {line.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/**
 * Measure the width offered to a chart and draw into it.
 *
 * The first render uses {@link CHART_WIDTH}. After layout, the figure
 * matches the slot, so the plot fills the column and the type stays the same size.
 *
 * @param props - A render of the figure at the measured width.
 * @returns The full-width slot.
 */
function ChartSlot(props: { children: (width: number) => ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(CHART_WIDTH);
  useLayoutEffect(() => {
    const node = host.current;
    if (node === null) {
      return;
    }
    const apply = () => {
      const next = Math.round(node.clientWidth);
      if (next > 0) {
        setWidth(next);
      }
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="chart-slot" ref={host}>
      {props.children(width)}
    </div>
  );
}

/**
 * Draw a small tab row.
 *
 * @param props - The accessible name, the choices, and the selected id.
 * @returns The tab list.
 */
function MiniTabs<T extends string>(props: {
  label: string;
  selected: T;
  choices: readonly { id: T; label: string }[];
  onSelect: (id: T) => void;
}) {
  return (
    <div className="mini" role="tablist" aria-label={props.label}>
      {props.choices.map((choice) => (
        <button key={choice.id} type="button" role="tab" aria-selected={choice.id === props.selected} onClick={() => props.onSelect(choice.id)}>
          {choice.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Map a yard colour token to a hex colour.
 *
 * @param token - Stored tank colour.
 * @returns A `#rrggbb` colour. An unknown token is slate.
 */
function tankHex(token: string): string {
  if (token in COLOURS) {
    return COLOURS[token as ColourToken];
  }
  return COLOURS.slate;
}

/**
 * Keep a wire day whose date sits in the window.
 *
 * @param iso - `YYYY-MM-DD`.
 * @param dates - Inclusive civil dates.
 * @returns True when the date is inside.
 */
function inDates(iso: string, dates: { start: CivilDate; end: CivilDate }): boolean {
  return iso >= civilIso(dates.start) && iso <= civilIso(dates.end);
}

/**
 * Copy a wire day into the tank series.
 *
 * @param day - One response day.
 * @returns The day the chart adds up.
 */
function toTankDay(day: ReportDay): TankDay {
  return { date: day.date, gainedL: day.gained_l, usedL: day.used_l, endL: day.end_l };
}
