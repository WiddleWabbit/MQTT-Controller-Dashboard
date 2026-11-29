import { useEffect, useRef } from "react";
import {
  DAY_MINUTES,
  HOUR_PX,
  barBox,
  draggedMinute,
  minuteInTimeZone,
  moveStart,
  moveWeekday,
  placeRuns,
  resizeDuration,
  scrollTopForMinute,
  snappedDelta,
  weekDateNumbers,
  weekdayInTimeZone,
  type BoardRun,
} from "./board";
import { scheduleColourHex } from "./colours";
import { clockFromMinute } from "./form";

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const HEAD_PX = 40;

/** A schedule drawn on the week. */
export interface WeekRun extends BoardRun {
  name: string;
  enabled: boolean;
  /** Palette token stored on the schedule. */
  colour: string;
}

/**
 * Draw one full day for each weekday, zoomed so a short run stays readable.
 *
 * The board scrolls. Empty time is not a control. A signed-in drag moves the
 * start, moves the grabbed weekday, or changes the length from the bottom edge.
 * Releasing the pointer opens the schedule. A piece that continues past
 * midnight cannot be dragged, and a click still opens it.
 *
 * @param props - Runs, the site clock, and edit callbacks.
 * @returns The scrolling week.
 */
export function WeekBoard(props: {
  runs: readonly WeekRun[];
  timeZone: string;
  now: Date;
  selectedId: string | null;
  interactive: boolean;
  onSelect: (id: string) => void;
  /** Called when a press on a run ends, including a drag. */
  onOpen: (id: string) => void;
  onMove: (
    id: string,
    startMinute: number,
    days: number[],
    originMinute: number,
    fromDay: number,
    toDay: number,
  ) => void;
  onResize: (id: string, durationMinutes: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    mode: "move" | "resize";
    fromDay: number;
    originY: number;
    originStart: number;
    originDuration: number;
    originDays: number[];
  } | null>(null);
  const scrolled = useRef(false);
  const nowMinute = minuteInTimeZone(props.now, props.timeZone);
  const today = weekdayInTimeZone(props.now, props.timeZone);
  const dates = weekDateNumbers(props.now, props.timeZone);
  const bars = placeRuns(props.runs);
  const byId = new Map(props.runs.map((run) => [run.id, run]));

  useEffect(() => {
    const node = scrollRef.current;
    if (scrolled.current || node === null || nowMinute === null || node.clientHeight === 0) {
      return;
    }
    node.scrollTop = scrollTopForMinute(nowMinute, HOUR_PX, node.clientHeight, HEAD_PX);
    scrolled.current = true;
  }, [nowMinute]);

  return (
    <div
      className="week-scroll"
      aria-label="Week"
      ref={scrollRef}
      onPointerDown={(event) => {
        if (!props.interactive) {
          return;
        }
        const target = event.target;
        if (!(target instanceof Element)) {
          return;
        }
        const bar = target.closest<HTMLElement>("[data-run]");
        if (bar === null) {
          return;
        }
        const id = bar.dataset.run ?? "";
        const run = byId.get(id);
        if (run === undefined) {
          return;
        }
        props.onSelect(id);
        if (bar.dataset.continues === "true") {
          return;
        }
        const fromDay = Number(bar.closest<HTMLElement>("[data-day]")?.dataset.day);
        const placed = bars.find((item) => item.id === id && item.day === fromDay && !item.continues);
        drag.current = {
          id,
          mode: target.closest("[data-grip]") ? "resize" : "move",
          fromDay,
          originY: event.clientY,
          originStart: placed?.startMinute ?? run.startMinute,
          originDuration: run.durationMinutes,
          originDays: [...run.days],
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active === null) {
          return;
        }
        const delta = snappedDelta(event.clientY - active.originY, HOUR_PX);
        if (active.mode === "resize") {
          if (delta === 0) {
            return;
          }
          props.onResize(active.id, resizeDuration(active.originDuration, delta));
          return;
        }
        const under = document.elementFromPoint(event.clientX, event.clientY);
        const dayValue = under?.closest<HTMLElement>("[data-day]")?.dataset.day;
        const day = dayValue === undefined ? active.fromDay : Number(dayValue);
        if (delta === 0 && day === active.fromDay) {
          return;
        }
        const run = byId.get(active.id);
        const sun = run?.dayStarts != null && run.dayStarts.length === 7;
        props.onMove(
          active.id,
          sun ? draggedMinute(active.originStart, delta) : moveStart(active.originStart, delta),
          moveWeekday(active.originDays, active.fromDay, day),
          active.originStart,
          active.fromDay,
          day,
        );
      }}
      onPointerUp={() => {
        const active = drag.current;
        drag.current = null;
        if (active !== null) {
          props.onOpen(active.id);
        }
      }}
    >
      <div className="week-cal">
        <div className="week-gutter">
          <div className="week-headspace" />
          <div className="week-hours" style={{ height: HOUR_PX * 24 }}>
            {Array.from({ length: 25 }, (_, hour) => {
              const edge = hour === 0 ? " edge-start" : hour === 24 ? " edge-end" : "";
              const top = hour === 24 ? undefined : (hour / 24) * 100;
              return (
                <span key={hour} className={`tick${edge}`} style={top === undefined ? undefined : { top: `${top}%` }}>
                  {hour === 24 ? "24:00" : clockFromMinute(hour * 60)}
                </span>
              );
            })}
            {nowMinute === null ? null : (
              <span className="now-pill" style={{ top: `${(nowMinute / DAY_MINUTES) * 100}%` }}>
                {clockFromMinute(nowMinute)}
              </span>
            )}
          </div>
        </div>
        <div className="week-main">
          <div className="week-heads">
            {DAY_SHORT.map((label, day) => (
              <div key={label} data-today={day === today ? "true" : undefined}>
                {label}
                {dates === null ? null : <small>{dates[day]}</small>}
              </div>
            ))}
          </div>
          <div className="week-tracks" style={{ height: HOUR_PX * 24, ["--hour" as string]: `${HOUR_PX}px` }}>
            {nowMinute === null ? null : <div className="now-line" style={{ top: `${(nowMinute / DAY_MINUTES) * 100}%` }} />}
            {DAY_SHORT.map((label, day) => (
              <div key={label} className="week-track" data-day={day} data-today={day === today ? "true" : undefined}>
                {bars
                  .filter((bar) => bar.day === day)
                  .map((bar) => {
                    const run = byId.get(bar.id);
                    if (run === undefined) {
                      return null;
                    }
                    const box = barBox(bar);
                    const paint = scheduleColourHex(run.colour);
                    const live =
                      run.enabled &&
                      today === day &&
                      nowMinute !== null &&
                      bar.startMinute <= nowMinute &&
                      nowMinute < bar.startMinute + bar.durationMinutes;
                    return (
                      <button
                        key={`${bar.id}-${bar.continues ? "next" : "start"}`}
                        type="button"
                        className={run.enabled ? "week-bar" : "week-bar off"}
                        data-run={bar.id}
                        data-continues={bar.continues ? "true" : "false"}
                        aria-pressed={props.selectedId === bar.id}
                        onClick={() => props.onOpen(bar.id)}
                        style={{
                          top: `${box.top}%`,
                          height: `${box.height}%`,
                          left: `${box.left}%`,
                          width: `${box.width}%`,
                          zIndex: bar.lane + 1,
                          background: run.enabled ? paint : undefined,
                          borderLeftColor: paint,
                        }}
                      >
                        <span className={bar.durationMinutes >= 20 ? "nm" : "nm clip"}>{run.name}</span>
                        <span className="tm">
                          {clockFromMinute(bar.continues ? 0 : run.startMinute)} · {Math.round(run.durationMinutes)}m
                          {live ? " · on" : ""}
                        </span>
                        {props.interactive && !bar.continues ? <i className="grip" data-grip="true" /> : null}
                      </button>
                    );
                  })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
