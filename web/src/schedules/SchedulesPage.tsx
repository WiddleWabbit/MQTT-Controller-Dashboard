import { useEffect, useRef, useState } from "react";
import type { SceneObject } from "../yard/types";
import { dayAgenda, weekdayForRun } from "./agenda";
import { sunDragPreview, weekdayInTimeZone } from "./board";
import { WeekBoard, type WeekRun } from "./WeekBoard";
import { SCHEDULE_COLOUR_TOKENS, SCHEDULE_COLOURS, scheduleColour, type ScheduleColour } from "./colours";
import {
  ANCHORS,
  ANCHOR_LABELS,
  RAIN_WINDOWS,
  RAIN_WINDOW_LABELS,
  WEEKDAY_LABELS,
  anchorOf,
  clockFromMinute,
  minuteFromClock,
  rainWindowLabel,
  rainWindowOf,
  scheduleFormError,
  scheduleRequest,
  signedSunOffset,
  sunOffsetLabel,
  sunParts,
  type RainWindow,
  type ScheduleRequest,
  type ScheduleRow,
  type SiteSettings,
  type SunAnchor,
  type SunSide,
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

/** A drag that has not been saved. The bar follows it until Save or Cancel. */
interface ScheduleDraft {
  id: string;
  startMinute: number;
  days: number[];
  durationMinutes: number;
  /** Signed minutes from the sun event. Set when a sun bar was dragged. */
  sunOffsetMinutes?: number;
  /** Weekday minutes after that drag. Null columns stay empty. */
  dayStarts?: (number | null)[] | null;
}

/**
 * Show the week, and edit or read a schedule in a card.
 *
 * The plus opens a card for a new schedule. A click on a run opens the
 * same card to edit it, or to read it when logged out. A drag moves the
 * bar, and the card opens when the pointer is released. Cancel puts the
 * bar back. The time zone is edited on Settings. Latitude and longitude
 * are not edited here.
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
  /** The schedule the yard should draw. Null when nothing is selected. */
  onFocus?: (id: string | null) => void;
}) {
  const first = props.schedules[0] ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(first?.id ?? null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const knownIds = useRef<string[]>(props.schedules.map((row) => row.id));
  const awaitingCreate = useRef(false);
  const awaitingEdit = useRef(false);
  const liveNow = useNow();
  const now = props.now ?? liveNow;
  const presentation = props.presentation ?? "board";
  const [agendaDay, setAgendaDay] = useState(() => weekdayInTimeZone(props.now ?? new Date(), props.site.timezone) ?? 0);
  const openedWithFocus = useRef(props.focusId != null);
  const appliedFocus = useRef<string | null>(null);
  const editingRow = props.schedules.find((row) => row.id === editingId) ?? null;
  const readingRow = props.schedules.find((row) => row.id === readingId) ?? null;
  const zones = props.objects.filter((object) => object.type === "zone");
  const pumps = props.objects.filter((object) => object.type === "pump");

  useEffect(() => {
    if (selectedId !== null) {
      return;
    }
    const row = props.schedules[0];
    if (row === undefined) {
      return;
    }
    setSelectedId(row.id);
  }, [props.schedules, selectedId]);

  useEffect(() => {
    const nextIds = props.schedules.map((row) => row.id);
    const previousIds = knownIds.current;
    knownIds.current = nextIds;
    if (awaitingCreate.current) {
      const adopted = adoptedScheduleId(previousIds, nextIds);
      if (adopted === null) {
        return;
      }
      awaitingCreate.current = false;
      setAdding(false);
      setEditingId(null);
      setReadingId(null);
      setDraft(null);
      setSelectedId(adopted);
      return;
    }
    if (awaitingEdit.current) {
      awaitingEdit.current = false;
      setEditingId(null);
      setReadingId(null);
      setDraft(null);
    }
    const added = adoptedScheduleId(previousIds, nextIds);
    if (added !== null && selectedId !== null && previousIds.includes(selectedId)) {
      const replacement = props.schedules.find((item) => item.id === added);
      if (replacement !== undefined) {
        setSelectedId(replacement.id);
        return;
      }
    }
    const kept = keptScheduleId(selectedId, nextIds);
    if (kept !== selectedId) {
      setSelectedId(kept);
    }
  }, [props.schedules, selectedId]);

  useEffect(() => {
    props.onFocus?.(selectedId);
  }, [selectedId, props.onFocus]);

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
    setAdding(false);
    setEditingId(null);
    setReadingId(null);
    setDraft(null);
    setSelectedId(row.id);
    setAgendaDay(weekdayForRun(row, now, props.site.timezone));
  }, [presentation, props.focusId, props.schedules, props.site.timezone, now, selectedId]);

  /**
   * Highlight a run and open its card.
   *
   * @param id - The schedule to show.
   */
  const openCard = (id: string) => {
    if (!props.schedules.some((row) => row.id === id)) {
      return;
    }
    setSelectedId(id);
    setAdding(false);
    setDraft((current) => (current?.id === id ? current : null));
    if (props.authenticated) {
      setReadingId(null);
      setEditingId(id);
    } else {
      setEditingId(null);
      setReadingId(id);
    }
  };

  /**
   * Open the card after the click that ended the press.
   *
   * The card covers the week. Opening it during pointer-up lets that
   * click land on the dimmed page and close the card at once.
   *
   * @param id - The schedule the pointer released.
   */
  const openAfterPointer = (id: string) => {
    window.setTimeout(() => openCard(id), 0);
  };

  const select = (id: string) => {
    if (!props.schedules.some((row) => row.id === id)) {
      return;
    }
    setSelectedId(id);
  };

  const startNew = () => {
    setAdding(true);
    setEditingId(null);
    setReadingId(null);
    setDraft(null);
  };

  const runs: WeekRun[] = props.schedules.map((row) => {
    const dragged = draft?.id === row.id ? draft : null;
    const sun = anchorOf(row.anchor) !== "clock";
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      days: dragged?.days ?? row.days,
      startMinute: dragged?.startMinute ?? row.start_minute,
      durationMinutes: dragged?.durationMinutes ?? row.duration_seconds / 60,
      colour: row.colour,
      dayStarts: sun ? (dragged?.dayStarts ?? row.day_starts ?? undefined) : undefined,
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
            onSelect={openCard}
          />
        ) : (
          <WeekBoard
            runs={runs}
            timeZone={props.site.timezone}
            now={now}
            selectedId={selectedId}
            interactive={props.authenticated}
            onSelect={select}
            onOpen={openAfterPointer}
            onMove={(id, startMinute, nextDays, originMinute, fromDay, toDay) => {
              const row = props.schedules.find((item) => item.id === id);
              if (row === undefined) {
                return;
              }
              setSelectedId(id);
              setDraft((current) => {
                const durationMinutes = current?.id === id ? current.durationMinutes : row.duration_seconds / 60;
                if (anchorOf(row.anchor) === "clock") {
                  return { id, startMinute, days: nextDays, durationMinutes };
                }
                const preview = sunDragPreview({
                  days: row.days,
                  dayStarts: row.day_starts ?? [null, null, null, null, null, null, null],
                  offset: row.sun_offset_minutes ?? 0,
                  originMinute,
                  fromDay,
                  toDay,
                  draggedMinute: startMinute,
                });
                return {
                  id,
                  startMinute: row.start_minute,
                  days: preview.days,
                  durationMinutes,
                  sunOffsetMinutes: preview.offset,
                  dayStarts: preview.dayStarts,
                };
              });
            }}
            onResize={(id, durationMinutes) => {
              const row = props.schedules.find((item) => item.id === id);
              if (row === undefined) {
                return;
              }
              setSelectedId(id);
              setDraft((current) => ({
                id,
                startMinute: current?.id === id ? current.startMinute : row.start_minute,
                days: current?.id === id ? current.days : [...row.days],
                durationMinutes,
                sunOffsetMinutes: current?.id === id ? current.sunOffsetMinutes : row.sun_offset_minutes,
                dayStarts: current?.id === id ? current.dayStarts : row.day_starts,
              }));
            }}
          />
        )}
      </div>
      {adding ? (
        <AddScheduleDialog
          zones={zones}
          pumps={pumps}
          minimumMm={props.site.weather_rain_mm}
          coordinatesSet={props.site.latitude !== null && props.site.longitude !== null}
          notice={props.notice}
          onCancel={() => {
            awaitingCreate.current = false;
            setAdding(false);
          }}
          onAdd={(body) => {
            awaitingCreate.current = true;
            props.onSave(body, null);
          }}
        />
      ) : null}
      {props.authenticated && editingRow !== null ? (
        <EditScheduleDialog
          row={editingRow}
          draft={draft?.id === editingRow.id ? draft : null}
          zones={zones}
          pumps={pumps}
          minimumMm={props.site.weather_rain_mm}
          coordinatesSet={props.site.latitude !== null && props.site.longitude !== null}
          notice={props.notice}
          onCancel={() => {
            awaitingEdit.current = false;
            setEditingId(null);
            setDraft(null);
          }}
          onSave={(body) => {
            awaitingEdit.current = true;
            props.onSave(body, editingRow.id);
          }}
          onDelete={() => {
            awaitingEdit.current = true;
            props.onDelete(editingRow.id);
          }}
        />
      ) : null}
      {!props.authenticated && readingRow !== null ? (
        <ReadScheduleDialog
          row={readingRow}
          objects={props.objects}
          minimumMm={props.site.weather_rain_mm}
          onClose={() => setReadingId(null)}
        />
      ) : null}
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
 * Weekday checks for stored day numbers. Monday is index 0.
 *
 * @param days - Weekday numbers.
 * @returns Seven booleans.
 */
function daysFromNumbers(days: readonly number[]): boolean[] {
  return WEEKDAY_LABELS.map((_, index) => days.includes(index));
}

/**
 * Read-only facts for one schedule.
 *
 * @param props - The row and the yard names.
 * @returns The summary.
 */
function Readout(props: { row: ScheduleRow; objects: SceneObject[]; minimumMm: number }) {
  const row = props.row;
  return (
    <article>
      <h2 id="read-schedule-title">{row.name}</h2>
      <p>{row.enabled ? "Enabled" : "Disabled"}</p>
      <p>{scheduleWhen(row.days, row.start_minute, row.duration_seconds, row.anchor, row.sun_offset_minutes)}</p>
      <p>Zones {objectNames(row.zone_ids, props.objects)}</p>
      <p>Pump {objectNames([row.pump_id], props.objects)}</p>
      <p>{rainWindowLabel(row.rain_window, props.minimumMm)}</p>
      <p className="meta">{row.phase}</p>
      <p>{row.next_edge === null ? "No next run" : `Next ${row.next_edge}`}</p>
    </article>
  );
}

/**
 * Fields shared by the add card and the edit card.
 *
 * @param props - The current values, the yard choices, and the change callbacks.
 * @returns The inputs. The parent form supplies the title and the buttons.
 */
function ScheduleFields(props: {
  name: string;
  enabled: boolean;
  days: boolean[];
  start: string;
  duration: string;
  zoneIds: string[];
  pumpId: string;
  colour: ScheduleColour;
  rainWindow: RainWindow;
  anchor: SunAnchor;
  sunMinutes: string;
  sunSide: SunSide;
  coordinatesSet: boolean;
  minimumMm: number;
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
  onRainWindow: (value: RainWindow) => void;
  onAnchor: (value: SunAnchor) => void;
  onSunMinutes: (value: string) => void;
  onSunSide: (value: SunSide) => void;
}) {
  const sun = props.anchor === "sunrise" || props.anchor === "sunset";
  const offset = Number(props.sunMinutes);
  const sunLabel =
    props.anchor === "clock" || !Number.isInteger(offset)
      ? ""
      : sunOffsetLabel(props.anchor, signedSunOffset(offset, props.sunSide));
  return (
    <>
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
        When
        <select
          aria-label="When"
          value={props.anchor}
          onChange={(event) => props.onAnchor(anchorOf(event.target.value))}
        >
          {ANCHORS.map((anchor) => (
            <option key={anchor} value={anchor}>
              {ANCHOR_LABELS[anchor]}
            </option>
          ))}
        </select>
      </label>
      {sun ? (
        <>
          <label>
            Minutes
            <input
              aria-label="Minutes from the sun"
              type="number"
              min={0}
              max={360}
              step={1}
              value={props.sunMinutes}
              onChange={(event) => props.onSunMinutes(event.target.value)}
            />
          </label>
          <label>
            Side
            <select
              aria-label="Before or after"
              value={props.sunSide}
              onChange={(event) => props.onSunSide(event.target.value === "after" ? "after" : "before")}
            >
              <option value="before">Before</option>
              <option value="after">After</option>
            </select>
          </label>
          <p className="meta">
            {sunLabel}
          </p>
          {props.coordinatesSet ? null : (
            <p className="warn">Set latitude and longitude on Settings before this run can start.</p>
          )}
        </>
      ) : (
        <label>
          Start
          <input aria-label="Start" type="time" value={props.start} onChange={(event) => props.onStart(event.target.value)} />
        </label>
      )}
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
      <label>
        Rain
        <select
          aria-label="Rain"
          value={props.rainWindow}
          onChange={(event) => props.onRainWindow(rainWindowOf(event.target.value))}
        >
          {RAIN_WINDOWS.map((window) => (
            <option key={window} value={window}>
              {RAIN_WINDOW_LABELS[window]}
            </option>
          ))}
        </select>
      </label>
      <p className="meta">{rainWindowLabel(props.rainWindow, props.minimumMm)}</p>
      {props.error !== "" ? <p className="warn">{props.error}</p> : null}
    </>
  );
}

/**
 * Lightbox that edits one stored schedule.
 *
 * Cancel and a click on the dimmed page close it without saving.
 * A draft from a drag fills the start, days, and duration.
 *
 * @param props - The stored run, any unsaved drag, and the actions.
 * @param props.row - The schedule being edited.
 * @param props.draft - Unsaved start, days, and duration. Null uses the stored run.
 * @param props.zones - Zone objects the operator can water.
 * @param props.pumps - Pump objects the operator can run.
 * @param props.minimumMm - Millimetres a day must reach before a skip.
 * @param props.notice - Server refusal already shown by the page, or omitted.
 * @param props.onCancel - Closes the card and restores the bar.
 * @param props.onSave - Called with a valid schedule body.
 * @param props.onDelete - Removes the schedule.
 * @returns The dialog.
 */
export function EditScheduleDialog(props: {
  row: ScheduleRow;
  draft: ScheduleDraft | null;
  zones: SceneObject[];
  pumps: SceneObject[];
  minimumMm: number;
  /** False when the site has no coordinates. Omitted treats them as set. */
  coordinatesSet?: boolean;
  notice?: string;
  onCancel: () => void;
  onSave: (body: ScheduleRequest) => void;
  onDelete: () => void;
}) {
  const seeded = props.draft ?? {
    id: props.row.id,
    startMinute: props.row.start_minute,
    days: props.row.days,
    durationMinutes: props.row.duration_seconds / 60,
  };
  const seededSun = sunParts(props.draft?.sunOffsetMinutes ?? props.row.sun_offset_minutes ?? 0);
  const [name, setName] = useState(props.row.name);
  const [enabled, setEnabled] = useState(props.row.enabled);
  const [days, setDays] = useState<boolean[]>(() => daysFromNumbers(seeded.days));
  const [start, setStart] = useState(clockFromMinute(seeded.startMinute));
  const [duration, setDuration] = useState(String(seeded.durationMinutes));
  const [zoneIds, setZoneIds] = useState<string[]>([...props.row.zone_ids]);
  const [pumpId, setPumpId] = useState(props.row.pump_id);
  const [colour, setColour] = useState<ScheduleColour>(scheduleColour(props.row.colour));
  const [rainWindow, setRainWindow] = useState<RainWindow>(rainWindowOf(props.row.rain_window));
  const [anchor, setAnchor] = useState<SunAnchor>(anchorOf(props.row.anchor));
  const [sunMinutes, setSunMinutes] = useState(String(seededSun.minutes));
  const [sunSide, setSunSide] = useState<SunSide>(seededSun.side);
  const [error, setError] = useState("");

  const save = () => {
    const message = scheduleFormError({ name, days, start, duration, zoneIds, pumpId, anchor, sunMinutes });
    if (message !== "") {
      setError(message);
      return;
    }
    const startMinute = minuteFromClock(start) ?? props.row.start_minute;
    setError("");
    props.onSave(
      scheduleRequest({
        name: name.trim(),
        enabled,
        days,
        startMinute,
        durationMinutes: Number(duration),
        zoneIds,
        pumpId,
        colour,
        rainWindow,
        anchor,
        sunOffsetMinutes: signedSunOffset(Number(sunMinutes), sunSide),
      }),
    );
  };

  return (
    <div className="schedule-lightbox" onClick={() => props.onCancel()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-schedule-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <h2 id="edit-schedule-title">Edit schedule</h2>
        <p className="meta">Deleting a running schedule turns it off and removes it after the pump stops.</p>
        <p className="meta">Every selected day uses this start and length.</p>
        <ScheduleFields
          name={name}
          enabled={enabled}
          days={days}
          start={start}
          duration={duration}
          zoneIds={zoneIds}
          pumpId={pumpId}
          colour={colour}
          rainWindow={rainWindow}
          anchor={anchor}
          sunMinutes={sunMinutes}
          sunSide={sunSide}
          coordinatesSet={props.coordinatesSet !== false}
          minimumMm={props.minimumMm}
          error={error}
          zones={props.zones}
          pumps={props.pumps}
          onName={setName}
          onEnabled={setEnabled}
          onDays={setDays}
          onStart={setStart}
          onDuration={setDuration}
          onZones={setZoneIds}
          onPump={setPumpId}
          onColour={setColour}
          onRainWindow={setRainWindow}
          onAnchor={setAnchor}
          onSunMinutes={setSunMinutes}
          onSunSide={setSunSide}
        />
        {props.notice ? <p className="notice">{props.notice}</p> : null}
        <div className="actions">
          <button type="button" className="ghost" onClick={() => props.onCancel()}>
            Cancel
          </button>
          <button type="button" onClick={() => props.onDelete()}>
            Delete
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Lightbox that shows one schedule without editing it.
 *
 * @param props - The run, the yard names, and the close action.
 * @param props.row - The schedule to read.
 * @param props.objects - Yard objects named by the run.
 * @param props.minimumMm - Millimetres a day must reach before a skip.
 * @param props.onClose - Closes the card.
 * @returns The dialog.
 */
export function ReadScheduleDialog(props: {
  row: ScheduleRow;
  objects: SceneObject[];
  minimumMm: number;
  onClose: () => void;
}) {
  return (
    <div className="schedule-lightbox" onClick={() => props.onClose()}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="read-schedule-title"
        onClick={(event) => event.stopPropagation()}
      >
        <Readout row={props.row} objects={props.objects} minimumMm={props.minimumMm} />
        <div className="actions">
          <button type="button" className="ghost" onClick={() => props.onClose()}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Lightbox that collects a new schedule.
 *
 * The card starts blank: royal, water anyway, 06:00, and 15 minutes.
 * Cancel and a click on the dimmed page close it without saving.
 *
 * @param props - Yard choices, the site rainfall minimum, and the two actions.
 * @param props.zones - Zone objects the operator can water.
 * @param props.pumps - Pump objects the operator can run.
 * @param props.minimumMm - Millimetres a day must reach before a skip.
 * @param props.notice - Server refusal already shown by the page, or omitted.
 * @param props.onCancel - Closes the lightbox without adding.
 * @param props.onAdd - Called with a valid schedule body.
 * @returns The dialog.
 */
export function AddScheduleDialog(props: {
  zones: SceneObject[];
  pumps: SceneObject[];
  minimumMm: number;
  /** False when the site has no coordinates. Omitted treats them as set. */
  coordinatesSet?: boolean;
  notice?: string;
  onCancel: () => void;
  onAdd: (body: ScheduleRequest) => void;
}) {
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState<boolean[]>(() => WEEKDAY_LABELS.map(() => false));
  const [start, setStart] = useState("06:00");
  const [duration, setDuration] = useState("15");
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [pumpId, setPumpId] = useState("");
  const [colour, setColour] = useState<ScheduleColour>("royal");
  const [rainWindow, setRainWindow] = useState<RainWindow>("off");
  const [anchor, setAnchor] = useState<SunAnchor>("clock");
  const [sunMinutes, setSunMinutes] = useState("30");
  const [sunSide, setSunSide] = useState<SunSide>("before");
  const [error, setError] = useState("");

  const save = () => {
    const message = scheduleFormError({ name, days, start, duration, zoneIds, pumpId, anchor, sunMinutes });
    if (message !== "") {
      setError(message);
      return;
    }
    const startMinute = minuteFromClock(start);
    if (anchor === "clock" && startMinute === null) {
      return;
    }
    setError("");
    props.onAdd(
      scheduleRequest({
        name: name.trim(),
        enabled,
        days,
        startMinute: startMinute ?? 6 * 60,
        durationMinutes: Number(duration),
        zoneIds,
        pumpId,
        colour,
        rainWindow,
        anchor,
        sunOffsetMinutes: signedSunOffset(Number(sunMinutes), sunSide),
      }),
    );
  };

  return (
    <div className="schedule-lightbox" onClick={() => props.onCancel()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-schedule-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <h2 id="add-schedule-title">Add schedule</h2>
        <p className="meta">Every selected day uses this start and length.</p>
        <ScheduleFields
          name={name}
          enabled={enabled}
          days={days}
          start={start}
          duration={duration}
          zoneIds={zoneIds}
          pumpId={pumpId}
          colour={colour}
          rainWindow={rainWindow}
          anchor={anchor}
          sunMinutes={sunMinutes}
          sunSide={sunSide}
          coordinatesSet={props.coordinatesSet !== false}
          minimumMm={props.minimumMm}
          error={error}
          zones={props.zones}
          pumps={props.pumps}
          onName={setName}
          onEnabled={setEnabled}
          onDays={setDays}
          onStart={setStart}
          onDuration={setDuration}
          onZones={setZoneIds}
          onPump={setPumpId}
          onColour={setColour}
          onRainWindow={setRainWindow}
          onAnchor={setAnchor}
          onSunMinutes={setSunMinutes}
          onSunSide={setSunSide}
        />
        {props.notice ? <p className="notice">{props.notice}</p> : null}
        <div className="actions">
          <button type="button" className="ghost" onClick={() => props.onCancel()}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Add
          </button>
        </div>
      </form>
    </div>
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
