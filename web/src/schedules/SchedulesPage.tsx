import { useEffect, useRef, useState } from "react";
import type { SceneObject } from "../yard/types";
import { dayAgenda, weekdayForRun } from "./agenda";
import { weekdayInTimeZone } from "./board";
import { WeekBoard, type WeekRun } from "./WeekBoard";
import { SCHEDULE_COLOUR_TOKENS, SCHEDULE_COLOURS, scheduleColour, type ScheduleColour } from "./colours";
import {
  WEEKDAY_LABELS,
  clockFromMinute,
  minuteFromClock,
  scheduleRequest,
  type ScheduleRequest,
  type ScheduleRow,
  type SiteSettings,
} from "./form";
import { adoptedScheduleId, keptScheduleId } from "./selection";
import { objectNames, scheduleWhen } from "./summary";

/**
 * Whether a focus id should move the day list onto that run.
 *
 * Opening Week reports the schedule the page already selected. That echo
 * leaves the day on today. A focus id passed in with the page is a request,
 * including when it names that same schedule.
 *
 * @param focusId - The schedule the parent wants shown. Null when none.
 * @param openedWithFocus - True when the first render already had a focus id.
 * @param selectedId - The schedule the page is already showing.
 * @param appliedId - The focus id already applied. Null until one is.
 * @returns True when the day list should move to this run.
 */
export function shouldApplyAgendaFocus(
  focusId: string | null,
  openedWithFocus: boolean,
  selectedId: string | null,
  appliedId: string | null,
): boolean {
  if (focusId == null || focusId === appliedId) {
    return false;
  }
  if (!openedWithFocus && focusId === selectedId) {
    return false;
  }
  return true;
}

/**
 * Show the week and, once signed in, edit a schedule from its bar.
 *
 * A new schedule starts from the plus. Clicking an empty time does nothing.
 * Logged-out visitors can read the selected run. The time zone field clears
 * the UTC banner. Latitude and longitude are not edited here.
 *
 * @param props - Schedules, site, yard objects, and write callbacks.
 * @returns The schedules page.
 */
export function SchedulesPage(props: {
  schedules: ScheduleRow[];
  site: SiteSettings;
  objects: SceneObject[];
  authenticated: boolean;
  notice?: string;
  /** Fixed clock for tests. The page uses the browser clock when this is omitted. */
  now?: Date;
  /**
   * `day` lists one weekday instead of the week board. The wide window
   * omits this and keeps the board.
   */
  presentation?: "board" | "day";
  /** Schedule to show on the day list. Omitted on the week board. */
  focusId?: string | null;
  onSave: (body: ScheduleRequest, id: string | null) => void;
  onDelete: (id: string) => void;
  onSite: (timezone: string) => void;
  /** The schedule the yard should draw. Null while a new run is unsaved. */
  onFocus?: (id: string | null) => void;
}) {
  const first = props.schedules[0] ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(first?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(first?.name ?? "");
  const [enabled, setEnabled] = useState(first?.enabled ?? true);
  const [days, setDays] = useState<boolean[]>(() => daysFrom(first));
  const [start, setStart] = useState(first ? clockFromMinute(first.start_minute) : "06:00");
  const [duration, setDuration] = useState(first ? String(first.duration_seconds / 60) : "15");
  const [zoneIds, setZoneIds] = useState<string[]>(first ? [...first.zone_ids] : []);
  const [pumpId, setPumpId] = useState(first?.pump_id ?? "");
  const [colour, setColour] = useState<ScheduleColour>(scheduleColour(first?.colour ?? "royal"));
  const [error, setError] = useState("");
  const loadedId = useRef<string | null>(first?.id ?? null);
  const knownIds = useRef<string[]>(props.schedules.map((row) => row.id));
  const awaitingCreate = useRef(false);
  const liveNow = useNow();
  const now = props.now ?? liveNow;
  const presentation = props.presentation ?? "board";
  const [agendaDay, setAgendaDay] = useState(() => weekdayInTimeZone(props.now ?? new Date(), props.site.timezone) ?? 0);
  const openedWithFocus = useRef(props.focusId != null);
  const appliedFocus = useRef<string | null>(null);
  const selected = props.schedules.find((row) => row.id === selectedId) ?? null;

  const applyRow = (row: ScheduleRow) => {
    loadedId.current = row.id;
    setName(row.name);
    setEnabled(row.enabled);
    setDays(daysFrom(row));
    setStart(clockFromMinute(row.start_minute));
    setDuration(String(row.duration_seconds / 60));
    setZoneIds([...row.zone_ids]);
    setPumpId(row.pump_id);
    setColour(scheduleColour(row.colour));
    setError("");
  };

  /** Reset the inspector to an unsaved blank run. */
  const blankFields = () => {
    setName("");
    setEnabled(true);
    setDays(WEEKDAY_LABELS.map(() => false));
    setStart("06:00");
    setDuration("15");
    setZoneIds([]);
    setPumpId("");
    setColour("royal");
    setError("");
  };

  useEffect(() => {
    if (creating || selectedId !== null) {
      return;
    }
    const row = props.schedules[0];
    if (row === undefined) {
      return;
    }
    setSelectedId(row.id);
    applyRow(row);
  }, [props.schedules, creating, selectedId]);

  useEffect(() => {
    const nextIds = props.schedules.map((row) => row.id);
    const previousIds = knownIds.current;
    knownIds.current = nextIds;
    if (creating && awaitingCreate.current) {
      const adopted = adoptedScheduleId(previousIds, nextIds);
      if (adopted === null) {
        return;
      }
      awaitingCreate.current = false;
      const row = props.schedules.find((item) => item.id === adopted);
      if (row === undefined) {
        return;
      }
      setCreating(false);
      setSelectedId(row.id);
      applyRow(row);
      return;
    }
    if (creating) {
      return;
    }
    const added = adoptedScheduleId(previousIds, nextIds);
    if (added !== null && selectedId !== null && previousIds.includes(selectedId)) {
      const replacement = props.schedules.find((item) => item.id === added);
      if (replacement !== undefined) {
        setSelectedId(replacement.id);
        applyRow(replacement);
        return;
      }
    }
    const kept = keptScheduleId(selectedId, nextIds);
    if (kept === selectedId) {
      return;
    }
    setSelectedId(kept);
    const row = kept === null ? undefined : props.schedules.find((item) => item.id === kept);
    if (row !== undefined) {
      applyRow(row);
      return;
    }
    blankFields();
  }, [props.schedules, creating, selectedId]);

  useEffect(() => {
    props.onFocus?.(creating ? null : selectedId);
  }, [creating, selectedId, props.onFocus]);

  useEffect(() => {
    if (
      presentation !== "day" ||
      !shouldApplyAgendaFocus(props.focusId ?? null, openedWithFocus.current, selectedId, appliedFocus.current)
    ) {
      return;
    }
    const row = props.schedules.find((item) => item.id === props.focusId);
    if (row === undefined) {
      return;
    }
    appliedFocus.current = row.id;
    setCreating(false);
    setSelectedId(row.id);
    applyRow(row);
    setAgendaDay(weekdayForRun(row, now, props.site.timezone));
  }, [presentation, props.focusId, props.schedules, props.site.timezone, now, selectedId]);

  const select = (id: string) => {
    const row = props.schedules.find((item) => item.id === id);
    if (row === undefined) {
      return;
    }
    awaitingCreate.current = false;
    setCreating(false);
    setSelectedId(id);
    if (loadedId.current !== id) {
      applyRow(row);
    }
  };

  const startNew = () => {
    awaitingCreate.current = false;
    setCreating(true);
    setSelectedId(null);
    loadedId.current = null;
    blankFields();
  };

  const runs: WeekRun[] = props.schedules.map((row) => {
    const editing = props.authenticated && !creating && row.id === selectedId;
    const startMinute = editing ? minuteFromClock(start) ?? row.start_minute : row.start_minute;
    const typed = Number(duration);
    const durationMinutes =
      editing && Number.isInteger(typed) && typed >= 1 && typed <= 240 ? typed : row.duration_seconds / 60;
    return {
      id: row.id,
      name: editing ? name : row.name,
      enabled: editing ? enabled : row.enabled,
      days: editing ? checkedDays(days) : row.days,
      startMinute,
      durationMinutes,
      colour: editing ? colour : row.colour,
    };
  });

  return (
    <main className="page schedule-page">
      <header className="top">
        <div>
          <h1>Schedules</h1>
          {props.site.timezone === "UTC" ? (
            <p className="banner">Watering times are UTC until a time zone is set.</p>
          ) : null}
        </div>
        {props.authenticated ? (
          <button type="button" className="add-btn" aria-label="New run" onClick={startNew}>
            <PlusIcon />
          </button>
        ) : null}
      </header>
      {props.notice ? <p className="notice">{props.notice}</p> : null}
      {props.schedules.length === 0 ? <p className="empty">No schedules yet.</p> : null}
      <div className="schedule-split">
        {presentation === "day" ? (
          <DayList
            schedules={props.schedules}
            day={agendaDay}
            now={now}
            timeZone={props.site.timezone}
            onDay={setAgendaDay}
            onSelect={select}
          />
        ) : (
          <WeekBoard
            runs={runs}
            timeZone={props.site.timezone}
            now={now}
            selectedId={creating ? null : selectedId}
            interactive={props.authenticated}
            onSelect={select}
            onMove={(id, startMinute, nextDays) => {
              select(id);
              setStart(clockFromMinute(startMinute));
              setDays(WEEKDAY_LABELS.map((_, index) => nextDays.includes(index)));
            }}
            onResize={(id, durationMinutes) => {
              select(id);
              setDuration(String(durationMinutes));
            }}
          />
        )}
        <aside className="schedule-inspector">
          {props.authenticated ? <TimeZoneForm timezone={props.site.timezone} onSite={props.onSite} /> : null}
          {!props.authenticated && selected !== null ? <Readout row={selected} objects={props.objects} /> : null}
          {props.authenticated ? (
            <ScheduleForm
              creating={creating || selectedId === null}
              name={name}
              enabled={enabled}
              days={days}
              start={start}
              duration={duration}
              zoneIds={zoneIds}
              pumpId={pumpId}
              colour={colour}
              error={error}
              zones={props.objects.filter((object) => object.type === "zone")}
              pumps={props.objects.filter((object) => object.type === "pump")}
              onName={setName}
              onEnabled={setEnabled}
              onDays={setDays}
              onStart={setStart}
              onDuration={setDuration}
              onZones={setZoneIds}
              onPump={setPumpId}
              onColour={setColour}
              onDelete={selectedId === null || creating ? undefined : () => props.onDelete(selectedId)}
              onSave={() => {
                const startMinute = minuteFromClock(start);
                const durationMinutes = Number(duration);
                if (name.trim() === "") {
                  setError("Give the schedule a name.");
                  return;
                }
                if (!days.some(Boolean)) {
                  setError("Choose at least one day.");
                  return;
                }
                if (startMinute === null) {
                  setError("Choose a start time.");
                  return;
                }
                if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 240) {
                  setError("Duration is 1 to 240 minutes.");
                  return;
                }
                if (zoneIds.length === 0 || pumpId === "") {
                  setError("Choose at least one zone and a pump.");
                  return;
                }
                setError("");
                if (creating || selectedId === null) {
                  awaitingCreate.current = true;
                }
                props.onSave(
                  scheduleRequest({
                    name: name.trim(),
                    enabled,
                    days,
                    startMinute,
                    durationMinutes,
                    zoneIds,
                    pumpId,
                    colour,
                  }),
                  creating ? null : selectedId,
                );
              }}
            />
          ) : null}
        </aside>
      </div>
    </main>
  );
}

/**
 * One weekday and the runs on it.
 *
 * @param props - The schedules, the selected day, and the clock.
 * @returns The day strip and that day's runs.
 */
function DayList(props: {
  schedules: readonly ScheduleRow[];
  day: number;
  now: Date;
  timeZone: string;
  onDay: (day: number) => void;
  onSelect: (id: string) => void;
}) {
  const runs = dayAgenda(props.schedules, props.day, props.now, props.timeZone);
  return (
    <div className="phone-agenda">
      <div className="phone-days">
        {WEEKDAY_LABELS.map((label, day) => (
          <button
            key={label}
            type="button"
            data-agenda-day={day}
            aria-pressed={day === props.day}
            onClick={() => props.onDay(day)}
          >
            {label.slice(0, 3)}
          </button>
        ))}
      </div>
      {runs.length === 0 ? <p className="empty">Nothing on this day.</p> : null}
      {runs.map((run) => (
        <button
          key={`${run.id}-${run.startMinute}`}
          type="button"
          className={run.live ? "phone-run live" : "phone-run"}
          data-run={run.id}
          onClick={() => props.onSelect(run.id)}
        >
          <time>{clockFromMinute(run.startMinute)}</time>
          <span>
            <strong>{run.name}</strong>
            <small>{run.live && run.minutesLeft !== null ? `${run.minutesLeft} min left` : `${run.durationMinutes} min`}</small>
          </span>
        </button>
      ))}
    </div>
  );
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

/**
 * Weekday checks for a stored schedule. Monday is index 0.
 *
 * @param row - The schedule, or null for a blank form.
 * @returns Seven booleans.
 */
function daysFrom(row: ScheduleRow | null): boolean[] {
  return WEEKDAY_LABELS.map((_, index) => row?.days.includes(index) ?? false);
}

/**
 * Weekday numbers for the checked boxes.
 *
 * @param days - Seven booleans, Monday first.
 * @returns The checked indexes.
 */
function checkedDays(days: readonly boolean[]): number[] {
  const checked: number[] = [];
  days.forEach((value, index) => {
    if (value) {
      checked.push(index);
    }
  });
  return checked;
}

/**
 * Read-only facts for the selected schedule.
 *
 * @param props - The row and the yard names.
 * @returns The summary.
 */
function Readout(props: { row: ScheduleRow; objects: SceneObject[] }) {
  const row = props.row;
  return (
    <article>
      <h2>{row.name}</h2>
      <p>{row.enabled ? "Enabled" : "Disabled"}</p>
      <p>{scheduleWhen(row.days, row.start_minute, row.duration_seconds)}</p>
      <p>Zones {objectNames(row.zone_ids, props.objects)}</p>
      <p>Pump {objectNames([row.pump_id], props.objects)}</p>
      <p className="meta">{row.phase}</p>
      <p>{row.next_edge === null ? "No next run" : `Next ${row.next_edge}`}</p>
    </article>
  );
}

/**
 * Save an IANA time zone without touching the coordinates.
 *
 * @param props - The stored name and the save callback.
 * @returns The time zone form.
 */
function TimeZoneForm(props: { timezone: string; onSite: (timezone: string) => void }) {
  const [timezone, setTimezone] = useState(props.timezone);
  useEffect(() => {
    setTimezone(props.timezone);
  }, [props.timezone]);
  return (
    <form
      className="schedule-form"
      onSubmit={(event) => {
        event.preventDefault();
        const next = timezone.trim();
        if (next !== "") {
          props.onSite(next);
        }
      }}
    >
      <label>
        Time zone
        <input
          aria-label="Time zone"
          placeholder="Australia/Sydney"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
        />
      </label>
      <button type="submit">Save time zone</button>
    </form>
  );
}

/**
 * Edit the selected schedule, or a new one.
 *
 * @param props - Form values and the yard's zones and pumps.
 * @returns The schedule form.
 */
function ScheduleForm(props: {
  creating: boolean;
  name: string;
  enabled: boolean;
  days: boolean[];
  start: string;
  duration: string;
  zoneIds: string[];
  pumpId: string;
  colour: ScheduleColour;
  error: string;
  zones: SceneObject[];
  pumps: SceneObject[];
  onName: (value: string) => void;
  onEnabled: (value: boolean) => void;
  onDays: (value: boolean[]) => void;
  onStart: (value: string) => void;
  onDuration: (value: string) => void;
  onZones: (value: string[]) => void;
  onPump: (value: string) => void;
  onColour: (value: ScheduleColour) => void;
  onDelete?: () => void;
  onSave: () => void;
}) {
  return (
    <form
      className="schedule-form"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSave();
      }}
    >
      <h2>{props.creating ? "New schedule" : "Edit schedule"}</h2>
      <p className="meta">Deleting a running schedule turns it off and removes it after the pump stops.</p>
      <p className="meta">Every selected day uses this start and length.</p>
      <label>
        Name
        <input aria-label="Schedule name" value={props.name} onChange={(event) => props.onName(event.target.value)} />
      </label>
      <label className="check">
        <input
          aria-label="Enabled"
          type="checkbox"
          checked={props.enabled}
          onChange={(event) => props.onEnabled(event.target.checked)}
        />
        Enabled
      </label>
      <fieldset className="days">
        <legend>Days</legend>
        {WEEKDAY_LABELS.map((label, index) => (
          <label key={label}>
            <input
              aria-label={label}
              type="checkbox"
              checked={props.days[index] === true}
              onChange={(event) => {
                props.onDays(props.days.map((value, item) => (item === index ? event.target.checked : value)));
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <label>
        Start
        <input aria-label="Start" type="time" value={props.start} onChange={(event) => props.onStart(event.target.value)} />
      </label>
      <label>
        Duration (minutes)
        <input
          aria-label="Duration"
          type="number"
          min={1}
          max={240}
          step={1}
          value={props.duration}
          onChange={(event) => props.onDuration(event.target.value)}
        />
      </label>
      <div className="swatches" role="group" aria-label="Colour">
        {SCHEDULE_COLOUR_TOKENS.map((token) => (
          <button
            key={token}
            type="button"
            aria-label={token}
            aria-pressed={props.colour === token}
            style={{ background: SCHEDULE_COLOURS[token] }}
            onClick={() => props.onColour(token)}
          />
        ))}
      </div>
      <label>
        Zones
        <select
          aria-label="Zones"
          multiple
          value={props.zoneIds}
          onChange={(event) => {
            props.onZones(Array.from(event.currentTarget.selectedOptions, (option) => option.value));
          }}
        >
          {props.zones.map((object) => (
            <option key={object.id} value={object.id}>
              {object.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Pump
        <select aria-label="Pump" value={props.pumpId} onChange={(event) => props.onPump(event.target.value)}>
          <option value="">Choose a pump</option>
          {props.pumps.map((object) => (
            <option key={object.id} value={object.id}>
              {object.name}
            </option>
          ))}
        </select>
      </label>
      {props.error !== "" ? <p className="warn">{props.error}</p> : null}
      <span className="controls">
        <button type="submit">Save</button>
        {props.onDelete ? (
          <button type="button" onClick={props.onDelete}>
            Delete
          </button>
        ) : null}
      </span>
    </form>
  );
}

/**
 * Plus used to start a schedule.
 *
 * @returns The icon.
 */
function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
