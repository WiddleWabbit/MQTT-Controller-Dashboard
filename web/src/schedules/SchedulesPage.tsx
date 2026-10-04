import { useEffect, useState } from "react";
import type { SceneObject } from "../yard/types";
import {
  WEEKDAY_LABELS,
  clockFromMinute,
  minuteFromClock,
  scheduleRequest,
  type ScheduleRequest,
  type ScheduleRow,
  type SiteSettings,
} from "./form";

/**
 * List schedules and, once signed in, edit them and the site time zone.
 *
 * Logged-out visitors can read the list. The time zone field is the control
 * that clears the UTC banner. Latitude and longitude are not edited here.
 *
 * @param props - Schedules, site, yard objects, and write callbacks.
 * @returns The schedules card.
 */
export function SchedulesPage(props: {
  schedules: ScheduleRow[];
  site: SiteSettings;
  objects: SceneObject[];
  authenticated: boolean;
  notice?: string;
  onSave: (body: ScheduleRequest, id: string | null) => void;
  onDelete: (id: string) => void;
  onSite: (timezone: string) => void;
}) {
  const zones = props.objects.filter((object) => object.type === "zone");
  const pumps = props.objects.filter((object) => object.type === "pump");
  return (
    <main className="page">
      <header className="top">
        <h1>Schedules</h1>
      </header>
      {props.site.timezone === "UTC" ? (
        <p className="banner">Watering times are UTC until a time zone is set.</p>
      ) : null}
      {props.notice ? <p className="notice">{props.notice}</p> : null}
      {props.authenticated ? (
        <TimeZoneForm timezone={props.site.timezone} onSite={props.onSite} />
      ) : null}
      {props.schedules.length === 0 ? <p className="empty">No schedules yet.</p> : null}
      <div className="schedule-list">
        {props.schedules.map((row) => (
          <article key={row.id} className="slot">
            <div className="slot-head">
              <h2>{row.name}</h2>
              <p>{row.enabled ? "Enabled" : "Disabled"}</p>
              <p className="meta">{row.phase}</p>
            </div>
            <p>
              {dayNames(row.days)} at {clockFromMinute(row.start_minute)} for {minutesLabel(row.duration_seconds)}
            </p>
            <p className="meta">Zones {names(row.zone_ids, props.objects)}</p>
            <p className="meta">Pump {names([row.pump_id], props.objects)}</p>
            <p className="meta">{row.next_edge === null ? "No next run" : `Next ${row.next_edge}`}</p>
          </article>
        ))}
      </div>
      {props.authenticated ? (
        <ScheduleForm
          schedules={props.schedules}
          zones={zones}
          pumps={pumps}
          onSave={props.onSave}
          onDelete={props.onDelete}
        />
      ) : null}
    </main>
  );
}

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

function ScheduleForm(props: {
  schedules: ScheduleRow[];
  zones: SceneObject[];
  pumps: SceneObject[];
  onSave: (body: ScheduleRequest, id: string | null) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState<boolean[]>(() => WEEKDAY_LABELS.map(() => false));
  const [start, setStart] = useState("06:00");
  const [duration, setDuration] = useState("15");
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [pumpId, setPumpId] = useState("");
  const [error, setError] = useState("");

  const load = (row: ScheduleRow) => {
    setEditingId(row.id);
    setName(row.name);
    setEnabled(row.enabled);
    setDays(WEEKDAY_LABELS.map((_, index) => row.days.includes(index)));
    setStart(clockFromMinute(row.start_minute));
    setDuration(String(row.duration_seconds / 60));
    setZoneIds([...row.zone_ids]);
    setPumpId(row.pump_id);
    setError("");
  };

  const clear = () => {
    setEditingId(null);
    setName("");
    setEnabled(true);
    setDays(WEEKDAY_LABELS.map(() => false));
    setStart("06:00");
    setDuration("15");
    setZoneIds([]);
    setPumpId("");
    setError("");
  };

  return (
    <form
      className="schedule-form"
      onSubmit={(event) => {
        event.preventDefault();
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
        props.onSave(
          scheduleRequest({
            name: name.trim(),
            enabled,
            days,
            startMinute,
            durationMinutes,
            zoneIds,
            pumpId,
          }),
          editingId,
        );
      }}
    >
      <h2>{editingId === null ? "New schedule" : "Edit schedule"}</h2>
      <p className="meta">Deleting a running schedule turns it off and removes it after the pump stops.</p>
      <label>
        Name
        <input aria-label="Schedule name" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="check">
        <input
          aria-label="Enabled"
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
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
              checked={days[index] === true}
              onChange={(event) => {
                setDays((current) => current.map((value, item) => (item === index ? event.target.checked : value)));
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <label>
        Start
        <input aria-label="Start" type="time" value={start} onChange={(event) => setStart(event.target.value)} />
      </label>
      <label>
        Duration (minutes)
        <input
          aria-label="Duration"
          type="number"
          min={1}
          max={240}
          step={1}
          value={duration}
          onChange={(event) => setDuration(event.target.value)}
        />
      </label>
      <label>
        Zones
        <select
          aria-label="Zones"
          multiple
          value={zoneIds}
          onChange={(event) => {
            setZoneIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value));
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
        <select aria-label="Pump" value={pumpId} onChange={(event) => setPumpId(event.target.value)}>
          <option value="">Choose a pump</option>
          {props.pumps.map((object) => (
            <option key={object.id} value={object.id}>
              {object.name}
            </option>
          ))}
        </select>
      </label>
      {error !== "" ? <p className="warn">{error}</p> : null}
      <span className="controls">
        <button type="submit">Save</button>
        <button type="button" onClick={clear}>
          Clear
        </button>
      </span>
      {props.schedules.length > 0 ? (
        <ul>
          {props.schedules.map((row) => (
            <li key={row.id}>
              <span>{row.name}</span>
              <span className="controls">
                <button type="button" onClick={() => load(row)}>
                  Edit
                </button>
                <button type="button" onClick={() => props.onDelete(row.id)}>
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}

/**
 * Join weekday numbers as names. Unknown numbers are skipped.
 *
 * @param days - Weekday numbers, Monday = 0.
 * @returns A comma-separated list, or "no days".
 */
function dayNames(days: readonly number[]): string {
  const labels = days
    .filter((day) => day >= 0 && day < WEEKDAY_LABELS.length)
    .map((day) => WEEKDAY_LABELS[day]);
  return labels.length === 0 ? "no days" : labels.join(", ");
}

/**
 * Name the objects a schedule stores, falling back to the id.
 *
 * @param ids - Object ids.
 * @param objects - Yard objects.
 * @returns A comma-separated list.
 */
function names(ids: readonly string[], objects: readonly SceneObject[]): string {
  if (ids.length === 0) {
    return "none";
  }
  return ids.map((id) => objects.find((object) => object.id === id)?.name ?? id).join(", ");
}

/**
 * Show a duration in minutes when it divides evenly.
 *
 * @param durationSeconds - Stored duration.
 * @returns A short label.
 */
function minutesLabel(durationSeconds: number): string {
  if (durationSeconds % 60 === 0) {
    return `${durationSeconds / 60} min`;
  }
  return `${durationSeconds} s`;
}
