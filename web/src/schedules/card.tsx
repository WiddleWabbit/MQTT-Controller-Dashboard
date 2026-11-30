import type { ReactNode } from "react";
import type { SceneObject } from "../yard/types";
import { SCHEDULE_COLOURS, SCHEDULE_COLOUR_TOKENS, type ScheduleColour } from "./colours";
import {
  ANCHORS,
  ANCHOR_LABELS,
  WEEKDAY_LABELS,
  WEEKDAY_STAMPS,
  applySunPlace,
  dayLine,
  lengthLine,
  pumpLine,
  rainWindowLabel,
  startLine,
  stepClock,
  stepWhole,
  zoneLine,
  type RainWindow,
  type SunAnchor,
  type SunPlace,
  type SunSide,
} from "./form";

/** Icon drawn on a schedule stamp. */
type MarkName =
  | "clock"
  | "sunrise"
  | "sunset"
  | "before"
  | "after"
  | "at"
  | "clear"
  | "drop"
  | "window"
  | "week"
  | "power"
  | "zone"
  | "pump";

/** Rain marks, in wire order. The caption is short. The label is the product word. */
const RAIN_MARKS: readonly { window: RainWindow; icon: MarkName; caption: string; label: string }[] = [
  { window: "off", icon: "clear", caption: "Anyway", label: "Water anyway" },
  { window: "day", icon: "drop", caption: "That day", label: "That day" },
  { window: "three_days", icon: "window", caption: "3 days", label: "Three days" },
  { window: "week", icon: "week", caption: "Week", label: "Week ahead" },
];

/**
 * Draw one line icon.
 *
 * @param props - Which mark.
 * @param props.name - Icon name.
 * @returns A 24 by 24 stroke icon.
 */
function Mark(props: { name: MarkName }) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      {props.name === "clock" ? (
        <>
          <circle cx="12" cy="12" r="7.2" {...common} />
          <path d="M12 8.1V12l2.7 1.7" {...common} />
        </>
      ) : null}
      {props.name === "sunrise" ? (
        <>
          <path d="M4 17h16" {...common} />
          <path d="M7.2 17a4.8 4.8 0 0 1 9.6 0" {...common} />
          <path d="M12 5.4v2.4M6.7 9.2l1.6 1.5M17.3 9.2l-1.6 1.5" {...common} />
        </>
      ) : null}
      {props.name === "sunset" ? (
        <>
          <path d="M4 11h16" {...common} />
          <path d="M7.2 11a4.8 4.8 0 0 1 9.6 0" {...common} />
          <path d="M12 16.2v2.4M6.7 15.4l1.6 1.5M17.3 15.4l-1.6 1.5" {...common} />
        </>
      ) : null}
      {props.name === "before" ? (
        <>
          <path d="M15 6.5 8.2 12 15 17.5" {...common} />
          <path d="M8.2 12H19" {...common} />
        </>
      ) : null}
      {props.name === "after" ? (
        <>
          <path d="M9 6.5 15.8 12 9 17.5" {...common} />
          <path d="M5 12h10.8" {...common} />
        </>
      ) : null}
      {props.name === "at" ? (
        <>
          <circle cx="12" cy="12" r="2.3" fill="currentColor" />
          <path d="M12 4.6v3M12 16.4v3" {...common} />
        </>
      ) : null}
      {props.name === "clear" ? (
        <>
          <circle cx="12" cy="12" r="3.1" {...common} />
          <path
            d="M12 4.4v2M12 17.6v2M4.4 12h2M17.6 12h2M6.5 6.5l1.4 1.4M16.1 16.1l1.4 1.4M17.5 6.5l-1.4 1.4M7.9 16.1 6.5 17.5"
            {...common}
          />
        </>
      ) : null}
      {props.name === "drop" ? <path d="M12 4.2c2.1 3.1 4.5 5.5 4.5 8.5a4.5 4.5 0 0 1-9 0c0-3 2.4-5.4 4.5-8.5z" {...common} /> : null}
      {props.name === "window" ? (
        <>
          <path d="M12 3.5c1.6 2.3 3.2 4 3.2 6.2a3.2 3.2 0 0 1-6.4 0c0-2.2 1.6-3.9 3.2-6.2z" {...common} strokeWidth="1.6" />
          <path d="M5.6 19.2h2.6M10.7 19.2h2.6M15.8 19.2h2.6" {...common} />
        </>
      ) : null}
      {props.name === "week" ? (
        <>
          <path d="M7.4 14.4h8.6a2.9 2.9 0 0 0 .2-5.8 3.9 3.9 0 0 0-7.4-.7 2.7 2.7 0 0 0-1.4 6.5z" {...common} strokeWidth="1.6" />
          <g fill="currentColor">
            <circle cx="4.3" cy="19.2" r="0.85" />
            <circle cx="7.2" cy="19.2" r="0.85" />
            <circle cx="10.1" cy="19.2" r="0.85" />
            <circle cx="13" cy="19.2" r="0.85" />
            <circle cx="15.9" cy="19.2" r="0.85" />
            <circle cx="18.8" cy="19.2" r="0.85" />
            <circle cx="21.5" cy="19.2" r="0.85" />
          </g>
        </>
      ) : null}
      {props.name === "power" ? (
        <>
          <path d="M12 4.4v6" {...common} />
          <path d="M8.2 6.8a6 6 0 1 0 7.6 0" {...common} />
        </>
      ) : null}
      {props.name === "zone" ? (
        <>
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.4" {...common} strokeWidth="1.6" />
          <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.4" {...common} strokeWidth="1.6" />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.4" {...common} strokeWidth="1.6" />
          <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.4" {...common} strokeWidth="1.6" />
        </>
      ) : null}
      {props.name === "pump" ? (
        <>
          <circle cx="12" cy="12" r="3.3" {...common} />
          <path d="M12 4.3v2.5M12 17.2v2.5M4.3 12h2.5M17.2 12h2.5" {...common} />
        </>
      ) : null}
    </svg>
  );
}

/**
 * A field heading and the sentence that follows the current choice.
 *
 * @param props - The heading and the line under it.
 * @param props.label - Field name.
 * @param props.line - Sentence for the current choice.
 * @returns The heading block.
 */
function FieldHeading(props: { label: string; line: string }) {
  return (
    <div className="section">
      <p className="k">{props.label}</p>
      <p className="lead-in">{props.line}</p>
    </div>
  );
}

/**
 * Minus, an exact value, and plus.
 *
 * @param props - The step buttons and the value control.
 * @param props.downLabel - Accessible name of the minus button.
 * @param props.upLabel - Accessible name of the plus button.
 * @param props.onDown - Steps down.
 * @param props.onUp - Steps up.
 * @param props.children - The exact-value input.
 * @returns The stepper.
 */
function Stepper(props: {
  downLabel: string;
  upLabel: string;
  onDown: () => void;
  onUp: () => void;
  children: ReactNode;
}) {
  return (
    <span className="stepper">
      <button type="button" aria-label={props.downLabel} onClick={props.onDown}>
        −
      </button>
      {props.children}
      <button type="button" aria-label={props.upLabel} onClick={props.onUp}>
        +
      </button>
    </span>
  );
}

/**
 * Symbol card shared by the add dialog and the edit dialog.
 *
 * The header is a light tint of the chosen colour, with the power mark,
 * the title, the name, and the colour dots. Each field has a line that
 * follows the current choice, then stamps or named chips. The minute and
 * time inputs still accept an exact value. Before or After from zero jumps
 * to five minutes. At stores zero.
 *
 * @param props - The current values, the yard choices, and the change callbacks.
 * @param props.title - Eyebrow text, such as "Add schedule".
 * @param props.titleId - Id the dialog labels itself with.
 * @param props.children - Note and actions, drawn under the fields.
 * @returns The header and the field body.
 */
export function ScheduleCard(props: {
  title: string;
  titleId: string;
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
  children: ReactNode;
}) {
  const sun = props.anchor === "sunrise" || props.anchor === "sunset";
  const sunCount = Number(props.sunMinutes);
  const atEvent = Number.isInteger(sunCount) && sunCount === 0;
  const zoneNames = props.zones.filter((object) => props.zoneIds.includes(object.id)).map((object) => object.name);
  const pumpName = props.pumps.find((object) => object.id === props.pumpId)?.name ?? "";
  const place = (choice: SunPlace) => {
    const next = applySunPlace(props.sunMinutes, props.sunSide, choice);
    props.onSunMinutes(next.minutes);
    props.onSunSide(next.side);
  };

  return (
    <>
      <header className="band-head">
        <button
          type="button"
          className="power"
          aria-label="Enabled"
          aria-pressed={props.enabled}
          onClick={() => props.onEnabled(!props.enabled)}
        >
          <Mark name="power" />
        </button>
        <div className="band-copy">
          <h2 id={props.titleId} className="eyebrow">
            {props.title}
            {props.enabled ? "" : " · Off"}
          </h2>
          <input
            className="band-name"
            aria-label="Schedule name"
            value={props.name}
            autoComplete="off"
            onChange={(event) => props.onName(event.target.value)}
          />
          <div className="dots band-dots" role="group" aria-label="Colour">
            {SCHEDULE_COLOUR_TOKENS.map((token) => (
              <button
                key={token}
                type="button"
                className="swatch"
                aria-label={token}
                aria-pressed={props.colour === token}
                style={{ background: SCHEDULE_COLOURS[token] }}
                onClick={() => props.onColour(token)}
              />
            ))}
          </div>
        </div>
      </header>
      <div className="body">
        <FieldHeading label="Days" line={dayLine(props.days)} />
        <div className="day-stamps" role="group" aria-label="Days">
          {WEEKDAY_LABELS.map((label, index) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-pressed={props.days[index] === true}
              onClick={() => {
                props.onDays(props.days.map((value, item) => (item === index ? value !== true : value)));
              }}
            >
              {WEEKDAY_STAMPS[index]}
            </button>
          ))}
        </div>
        <FieldHeading
          label="When"
          line={startLine(props.anchor, props.start, props.sunMinutes, props.sunSide)}
        />
        <div className="when-stamps" role="group" aria-label="When">
          {ANCHORS.map((anchor) => (
            <button
              key={anchor}
              type="button"
              aria-label={ANCHOR_LABELS[anchor]}
              aria-pressed={props.anchor === anchor}
              onClick={() => props.onAnchor(anchor)}
            >
              <Mark name={anchor} />
              <span>{ANCHOR_LABELS[anchor]}</span>
            </button>
          ))}
        </div>
        {sun ? (
          <>
            <div className="glyphs" role="group" aria-label="Before or after">
              <button type="button" aria-label="Before" aria-pressed={!atEvent && props.sunSide === "before"} onClick={() => place("before")}>
                <span className="face">
                  <Mark name="before" />
                </span>
                <span>Before</span>
              </button>
              <button type="button" aria-label="At the event" aria-pressed={atEvent} onClick={() => place("at")}>
                <span className="face">
                  <Mark name="at" />
                </span>
                <span>At</span>
              </button>
              <button type="button" aria-label="After" aria-pressed={!atEvent && props.sunSide === "after"} onClick={() => place("after")}>
                <span className="face">
                  <Mark name="after" />
                </span>
                <span>After</span>
              </button>
            </div>
            <Stepper
              downLabel="Fewer minutes"
              upLabel="More minutes"
              onDown={() => props.onSunMinutes(stepWhole(props.sunMinutes, -5, 0, 360))}
              onUp={() => props.onSunMinutes(stepWhole(props.sunMinutes, 5, 0, 360))}
            >
              <input
                aria-label="Minutes from the sun"
                type="number"
                min={0}
                max={360}
                step={1}
                value={props.sunMinutes}
                onChange={(event) => props.onSunMinutes(event.target.value)}
              />
            </Stepper>
            {props.coordinatesSet ? null : (
              <p className="warn">Set latitude and longitude on Settings before this run can start.</p>
            )}
          </>
        ) : (
          <Stepper
            downLabel="15 minutes earlier"
            upLabel="15 minutes later"
            onDown={() => props.onStart(stepClock(props.start, -15))}
            onUp={() => props.onStart(stepClock(props.start, 15))}
          >
            <input
              aria-label="Start"
              type="time"
              value={props.start}
              onChange={(event) => props.onStart(event.target.value)}
            />
          </Stepper>
        )}
        <FieldHeading label="Length" line={lengthLine(props.duration)} />
        <Stepper
          downLabel="Shorter"
          upLabel="Longer"
          onDown={() => props.onDuration(stepWhole(props.duration, -5, 1, 240))}
          onUp={() => props.onDuration(stepWhole(props.duration, 5, 1, 240))}
        >
          <input
            aria-label="Duration"
            type="number"
            min={1}
            max={240}
            step={1}
            value={props.duration}
            onChange={(event) => props.onDuration(event.target.value)}
          />
        </Stepper>
        <FieldHeading label="Zones" line={zoneLine(zoneNames)} />
        <span className="chips" role="group" aria-label="Zones">
          {props.zones.map((object) => {
            const on = props.zoneIds.includes(object.id);
            return (
              <button
                key={object.id}
                type="button"
                className="chip"
                aria-pressed={on}
                onClick={() => {
                  props.onZones(on ? props.zoneIds.filter((id) => id !== object.id) : [...props.zoneIds, object.id]);
                }}
              >
                <Mark name="zone" />
                <span>{object.name}</span>
              </button>
            );
          })}
        </span>
        <FieldHeading label="Pump" line={pumpLine(pumpName)} />
        <span className="chips" role="group" aria-label="Pump">
          {props.pumps.map((object) => (
            <button
              key={object.id}
              type="button"
              className="chip"
              aria-pressed={props.pumpId === object.id}
              onClick={() => props.onPump(object.id)}
            >
              <Mark name="pump" />
              <span>{object.name}</span>
            </button>
          ))}
        </span>
        <FieldHeading label="Rain" line={rainWindowLabel(props.rainWindow, props.minimumMm)} />
        <div className="meter" role="group" aria-label="Rain">
          {RAIN_MARKS.map((mark) => (
            <button
              key={mark.window}
              type="button"
              aria-label={mark.label}
              aria-pressed={props.rainWindow === mark.window}
              onClick={() => props.onRainWindow(mark.window)}
            >
              <Mark name={mark.icon} />
              <span>{mark.caption}</span>
            </button>
          ))}
        </div>
        {props.error !== "" ? <p className="warn">{props.error}</p> : null}
        {props.children}
      </div>
    </>
  );
}
