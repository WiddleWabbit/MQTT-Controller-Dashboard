import { useEffect, useState } from "react";
import { scheduleColourHex } from "../schedules/colours";
import { anchorOf, type ScheduleRow } from "../schedules/form";
import { scheduleFilm, toggleRun, type FilmSchedule } from "../schedules/film";

/**
 * Bottom summary of the schedules.
 *
 * Three hours either side of now, in the site time zone. Whatever is
 * watering is one line under the film, and later runs sit on the right.
 * Click a run to show it and to tell the yard. Click it again to return
 * to whatever is watering. Editing stays on the Schedules page. A closed
 * bar renders nothing.
 *
 * An empty list says there are no schedules only after a read has finished.
 * Before that, the open bar stays quiet.
 *
 * @param props - The rows, the site clock, and whether the bar is open.
 * @param props.picked - The run chosen in the summary. Omit it to keep that choice here.
 * @param props.onPick - Called with the next choice when a run is clicked.
 * @returns The summary, or null.
 */
export function ScheduleBar(props: {
  open: boolean;
  schedules: ScheduleRow[];
  timeZone: string;
  /** False until the first successful read. Omitted means the list is already known. */
  loaded?: boolean;
  /** Fixed clock for tests. The bar uses the browser clock when this is omitted. */
  now?: Date;
  /** Run chosen in the summary. Omit it to keep that choice in this bar. */
  picked?: string | null;
  /** Called with the next choice when a run is clicked. */
  onPick?: (id: string | null) => void;
}) {
  const [localPicked, setLocalPicked] = useState<string | null>(null);
  const picked = props.picked !== undefined ? props.picked : localPicked;
  const choose = (id: string) => {
    const next = toggleRun(picked, id);
    if (props.picked === undefined) {
      setLocalPicked(next);
    }
    props.onPick?.(next);
  };
  const liveNow = useNow();
  const now = props.now ?? liveNow;
  if (!props.open) {
    return null;
  }
  const film =
    props.schedules.length === 0
      ? null
      : scheduleFilm(props.schedules.map(toFilm), now, props.timeZone, picked);
  return (
    <aside className="schedule-bar frost" aria-label="Schedule summary">
      {props.schedules.length === 0 && props.loaded !== false ? <p className="empty">No schedules yet.</p> : null}
      {film === null && props.schedules.length > 0 ? <p className="empty">The site time zone could not be read.</p> : null}
      {film === null ? null : (
        <>
          <div className="film" style={{ height: film.laneCount * 20 }}>
            {Array.from({ length: film.laneCount }, (_, lane) => (
              <span key={lane} className="lane" style={{ top: lane * 20 }} />
            ))}
            {film.bars.map((bar) => (
              <button
                key={bar.id}
                type="button"
                className={bar.covers ? "block-run run" : bar.past ? "block-run past" : "block-run"}
                data-run={bar.id}
                aria-label={bar.name}
                aria-pressed={bar.pressed}
                style={{
                  left: `${bar.left}%`,
                  width: `${bar.width}%`,
                  top: bar.lane * 20,
                  background: scheduleColourHex(bar.colour),
                  ["--run" as string]: scheduleColourHex(bar.colour),
                }}
                onClick={() => choose(bar.id)}
              />
            ))}
            <span className="needle" data-time={film.nowLabel} />
          </div>
          <div className="ticks">
            <span className="edge">{film.fromLabel}</span>
            {film.ticks.map((tick) => (
              <span key={tick.label} style={{ left: `${tick.left}%` }}>
                {tick.label}
              </span>
            ))}
            <span className="edge end">{film.toLabel}</span>
          </div>
          <div className="detail">
            <div className="shown">
              {film.shown.length === 0 ? <p className="idle">Nothing is watering</p> : null}
              {film.shown.map((chip) => (
                <Chip key={chip.id} chip={chip} onPick={() => choose(chip.id)} />
              ))}
            </div>
            {film.later.length === 0 ? null : (
              <div className="later-col">
                <p className="eyebrow">Later</p>
                {film.later.map((chip) => (
                  <Chip key={chip.id} chip={chip} mini onPick={() => choose(chip.id)} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

/**
 * One schedule line, in the run's colour.
 *
 * @param props - The chip and the click handler.
 * @returns The plate.
 */
function Chip(props: {
  chip: { id: string; name: string; colour: string; meta: string; minutesLeft: number | null; pressed: boolean; off: boolean };
  mini?: boolean;
  onPick: () => void;
}) {
  const { chip } = props;
  const paint = scheduleColourHex(chip.colour);
  const className = ["plate", props.mini ? "mini" : "", chip.off ? "off" : ""].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={className}
      data-run={chip.id}
      aria-pressed={chip.pressed}
      style={{ ["--run" as string]: paint }}
      onClick={props.onPick}
    >
      <strong>{chip.name}</strong>
      <span className="meta">{chip.meta}</span>
      {chip.minutesLeft === null ? null : <span className="left">{chip.minutesLeft} min left</span>}
    </button>
  );
}

/**
 * Copy a schedule row into the film's shape.
 *
 * @param row - One schedule from `GET /api/schedules`.
 * @returns The film input. Duration is whole minutes.
 */
function toFilm(row: ScheduleRow): FilmSchedule {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    days: row.days,
    startMinute: row.start_minute,
    durationMinutes: row.duration_seconds / 60,
    colour: row.colour,
    phase: row.phase,
    dayStarts: anchorOf(row.anchor) === "clock" ? null : (row.day_starts ?? null),
  };
}

/**
 * Remember the browser clock and refresh it once a minute.
 *
 * @returns The current instant.
 */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
