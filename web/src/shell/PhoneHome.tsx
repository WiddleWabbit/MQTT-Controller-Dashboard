import type { ReportedChannel } from "../live/types";
import { litresText } from "../reports/window";
import { clockFromMinute, type ScheduleRow } from "../schedules/form";
import type { BindingItem, SceneObject } from "../yard/types";
import { phoneHome } from "./phone";

/** A row or a schedule the home can open. */
export type PhoneOpen =
  | { kind: "schedule"; id: string }
  | { kind: "tank" | "zone" | "pump"; id: string };

/**
 * Whole litres, or an em dash when the value is unset.
 *
 * @param value - Litres or capacity.
 * @returns Text for the row. `148.798` is `149`.
 */
function digits(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return litresText(value);
}

/**
 * The Rows home: On now, Later, then tanks, pumps, and zones.
 *
 * A tank row is whole litres and percent. It does not draw a level bar.
 * Tapping a run opens that schedule. Tapping a block opens its page.
 *
 * @param props - The yard, the live rows, and the open handler.
 * @returns The home list.
 */
export function PhoneHome(props: {
  objects: readonly SceneObject[];
  bindings: readonly BindingItem[];
  reported: readonly ReportedChannel[];
  levels: readonly { object_id: string; litres: number | null }[];
  schedules: readonly ScheduleRow[];
  now: Date;
  timeZone: string;
  onOpen: (target: PhoneOpen) => void;
}) {
  const home = phoneHome(props);
  return (
    <div className="phone-home">
      {home.onNow.length === 0 ? (
        <section className="phone-hero">
          <p className="phone-kicker">On now</p>
          <p>Nothing is watering</p>
        </section>
      ) : (
        home.onNow.map((run) => (
          <section className="phone-hero" key={run.id}>
            <button type="button" className="phone-hero-open" onClick={() => props.onOpen({ kind: "schedule", id: run.id })}>
              <p className="phone-kicker">On now</p>
              <h3>{run.name}</h3>
              {run.minutesLeft === null ? null : <p className="phone-mins">{run.minutesLeft} min left</p>}
              {run.progress === null ? null : (
                <span className="phone-track" aria-hidden="true">
                  <i style={{ width: `${run.progress * 100}%` }} />
                </span>
              )}
            </button>
          </section>
        ))
      )}
      {home.pumpsOn.map((pump) => (
        <button
          key={pump.id}
          type="button"
          className="phone-pump-line"
          onClick={() => props.onOpen({ kind: "pump", id: pump.id })}
        >
          {pump.name} is on
        </button>
      ))}
      {home.later === null ? null : (
        <button type="button" className="phone-row" onClick={() => props.onOpen({ kind: "schedule", id: home.later!.id })}>
          <span className="phone-kicker">Later</span>
          <strong>{home.later.name}</strong>
          <span className="phone-end">
            {clockFromMinute(home.later.startMinute)} · {home.later.durationMinutes} min
          </span>
        </button>
      )}
      <section className="phone-section">
        <p className="phone-kicker">Tanks</p>
        {home.tanks.length === 0 ? <p className="phone-empty">None</p> : null}
        {home.tanks.map((tank) => (
          <button key={tank.id} type="button" className="phone-row" onClick={() => props.onOpen({ kind: "tank", id: tank.id })}>
            <span>
              <strong>{tank.name}</strong>
              <small>
                {digits(tank.litres)}
                {tank.capacity === null ? "" : ` of ${digits(tank.capacity)} L`}
              </small>
            </span>
            <b>{tank.percent === null ? "—" : `${tank.percent}%`}</b>
          </button>
        ))}
      </section>
      <section className="phone-section">
        <p className="phone-kicker">Pumps</p>
        {home.pumps.length === 0 ? <p className="phone-empty">None</p> : null}
        {home.pumps.map((pump) => (
          <button key={pump.id} type="button" className="phone-row" onClick={() => props.onOpen({ kind: "pump", id: pump.id })}>
            {pump.on ? <i className="phone-pip" /> : null}
            <span>
              <strong>{pump.name}</strong>
              {pump.sources === "" ? null : <small>{pump.sources}</small>}
            </span>
            <span className="phone-end">{pump.on ? "On" : "Off"}</span>
          </button>
        ))}
      </section>
      <section className="phone-section">
        <p className="phone-kicker">Zones</p>
        {home.zones.length === 0 ? <p className="phone-empty">None</p> : null}
        {home.zones.map((zone) => (
          <button key={zone.id} type="button" className="phone-row" onClick={() => props.onOpen({ kind: "zone", id: zone.id })}>
            {zone.on ? <i className="phone-pip" /> : null}
            <strong>{zone.name}</strong>
            <span className="phone-end">{zone.label}</span>
          </button>
        ))}
      </section>
    </div>
  );
}
