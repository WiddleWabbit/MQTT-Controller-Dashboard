import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { CommandSender } from "../StatusPage";
import {
  desiredFor,
  pumpCommandBody,
  pumpId,
  resetAvailable,
  zoneCommandBody,
  zoneId,
} from "../live/commands";
import type { DesiredBit, ReportedChannel } from "../live/types";
import type { BindingItem, SceneObject } from "./types";
import { HistoryChart } from "../reports/HistoryChart";
import { applyObjectDetails, type WalkType } from "./walk";
import type { TankLevelView } from "./YardView";

const TITLE: Record<WalkType, string> = {
  tank: "Tanks",
  zone: "Zones",
  pump: "Pumps",
  controller: "Controllers",
};

const EDIT_LABEL: Record<WalkType, string> = {
  tank: "Edit tank",
  zone: "Edit zone",
  pump: "Edit pump",
  controller: "Edit controller",
};

/**
 * Close-up page for one tank, zone, pump, or controller.
 *
 * Arrows move through the objects of this type. Command buttons use the
 * same routes as the hardware page and are omitted until the operator is
 * signed in. A zone command does not start or stop the pump.
 *
 * The page opens on its readings. Signed in, the pencil switches to the
 * name. A tank's form also has capacity and the two raw points. Cancel
 * returns to the readings. While the form is open, the readings, commands,
 * and history stay hidden.
 *
 * @param props - The object, its link, and the live rows that describe it.
 * @param props.startEditing - Open the form on the first paint. Stepping to another block returns to the readings.
 * @returns The object card.
 */
export function ObjectPage(props: {
  type: WalkType;
  object: SceneObject | null;
  binding: BindingItem | undefined;
  reported: ReportedChannel[];
  desired: DesiredBit[];
  levels: TankLevelView[];
  cutoff: boolean;
  authenticated: boolean;
  startEditing?: boolean;
  onCommand?: CommandSender;
  onStep: (direction: 1 | -1) => void;
  onSave?: (object: SceneObject) => void;
}) {
  const { object } = props;
  const [editing, setEditing] = useState(props.startEditing === true);
  const [seenId, setSeenId] = useState(object?.id ?? "");
  const objectId = object?.id ?? "";
  if (seenId !== objectId) {
    setSeenId(objectId);
    setEditing(false);
  }
  const canEdit = object !== null && props.authenticated && props.onSave !== undefined;
  return (
    <section className="object-page" aria-label={TITLE[props.type]}>
      <div className="stepper">
        <button type="button" aria-label="Previous" onClick={() => props.onStep(-1)}>
          Previous
        </button>
        <h2>{TITLE[props.type]}</h2>
        <button type="button" aria-label="Next" onClick={() => props.onStep(1)}>
          Next
        </button>
        {canEdit ? (
          <button
            type="button"
            className="sheet-pencil"
            aria-label={editing ? "Close edit" : EDIT_LABEL[props.type]}
            aria-pressed={editing}
            onClick={() => setEditing((current) => !current)}
          >
            <PencilIcon />
          </button>
        ) : null}
      </div>
      {object === null ? (
        <p className="meta">No {props.type}s in the yard.</p>
      ) : (
        <ObjectBody
          object={object}
          binding={props.binding}
          reported={props.reported}
          desired={props.desired}
          levels={props.levels}
          cutoff={props.cutoff}
          authenticated={props.authenticated}
          editing={editing}
          onCommand={props.onCommand}
          onSave={props.onSave}
          onCloseEdit={() => setEditing(false)}
        />
      )}
    </section>
  );
}

function ObjectBody(props: {
  object: SceneObject;
  binding: BindingItem | undefined;
  reported: ReportedChannel[];
  desired: DesiredBit[];
  levels: TankLevelView[];
  cutoff: boolean;
  authenticated: boolean;
  editing: boolean;
  onCommand?: CommandSender;
  onSave?: (object: SceneObject) => void;
  onCloseEdit: () => void;
}) {
  const { object } = props;
  const channel = reportedFor(object, props.binding, props.reported);
  const wanted = wantedState(object, props.binding, props.desired);
  const manualHold = held(object, props.binding, props.desired);
  const onSave = props.onSave;
  const showingForm = props.editing && onSave !== undefined;
  return (
    <div className="inspector">
      {showingForm ? (
        <DetailForm
          object={object}
          onSave={onSave}
          onCancel={props.onCloseEdit}
          onDone={props.onCloseEdit}
        />
      ) : object.type === "tank" ? (
        <TankReadout object={object} binding={props.binding} levels={props.levels} />
      ) : (
        <Details object={object} />
      )}
      {showingForm ? null : (
        <>
          {channel !== undefined ? (
            <p className="meta">
              Reported {channel.payload}
              {channel.stale ? ", stale" : ""}
            </p>
          ) : null}
          {wanted !== null ? <p className="meta">Wanted {wanted}{manualHold ? ", held" : ""}</p> : null}
          {object.type === "controller" ? (
            <p className="meta">{props.binding === undefined ? "Not linked." : props.binding.prefix}</p>
          ) : null}
          {object.type === "zone" ? (
            <p>Turning this zone on or off does not start or stop the pump.</p>
          ) : null}
          {props.binding === undefined && (object.type === "zone" || object.type === "pump") ? (
            <p className="meta">Not linked.</p>
          ) : null}
          {props.cutoff && object.type === "zone" ? (
            <p className="warn">
              This slot cannot be commanded yet. Its output count is not confirmed, so the 15-minute cutoff is not protecting it.
            </p>
          ) : (
            <Commands
              object={object}
              binding={props.binding}
              channel={channel}
              authenticated={props.authenticated}
              manualHold={manualHold}
              onCommand={props.onCommand}
            />
          )}
          {object.type === "zone" || object.type === "pump" || object.type === "tank" ? (
            <HistoryChart key={object.id} objectId={object.id} />
          ) : null}
        </>
      )}
    </div>
  );
}

function Details(props: { object: SceneObject }) {
  return <h3>{props.object.name}</h3>;
}

/**
 * Readings for one tank: litres, how full it is, capacity, the raw sample, and the link.
 *
 * @param props - The tank, its binding, and the live levels.
 * @returns The reading block.
 */
function TankReadout(props: { object: SceneObject; binding: BindingItem | undefined; levels: TankLevelView[] }) {
  const level = props.levels.find((item) => item.object_id === props.object.id);
  const litres = level?.litres ?? null;
  const capacity = props.object.capacity_litres ?? null;
  const percent = litres !== null && capacity !== null && capacity > 0 ? Math.round((litres / capacity) * 100) : null;
  const width = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <>
      <h3>{props.object.name}</h3>
      <div className="tank-hero">
        <p className="litres">
          {digits(litres)} <span>L</span>
        </p>
        <p className="pct">{percent === null ? "—" : <>{percent}<span>%</span></>}</p>
      </div>
      <div className="tank-bar" aria-hidden="true">
        <i style={{ width: `${width}%` }} />
      </div>
      <dl className="tank-facts">
        <div>
          <dt>Capacity</dt>
          <dd>{digits(capacity)} L</dd>
        </div>
        <div>
          <dt>Raw</dt>
          <dd>{level?.raw ?? "—"}</dd>
        </div>
        <div>
          <dt>Sensor</dt>
          <dd>{sensorLabel(props.binding)}</dd>
        </div>
      </dl>
      {level === undefined ? <p className="meta">No reading.</p> : null}
      {level !== undefined && litres === null ? <p className="meta">Not calibrated.</p> : null}
    </>
  );
}

function DetailForm(props: {
  object: SceneObject;
  onSave: (object: SceneObject) => void;
  onCancel?: () => void;
  onDone?: () => void;
}) {
  const { object } = props;
  const [name, setName] = useState(object.name);
  const [capacity, setCapacity] = useState(text(object.capacity_litres));
  const [rawEmpty, setRawEmpty] = useState(text(object.raw_empty));
  const [rawFull, setRawFull] = useState(text(object.raw_full));
  const [error, setError] = useState("");
  useEffect(() => {
    setName(object.name);
    setCapacity(text(object.capacity_litres));
    setRawEmpty(text(object.raw_empty));
    setRawFull(text(object.raw_full));
    setError("");
  }, [object.id, object.name, object.capacity_litres, object.raw_empty, object.raw_full]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const result = applyObjectDetails(object, { name, capacity, rawEmpty, rawFull });
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setError("");
        props.onSave(result.object);
        props.onDone?.();
      }}
    >
      <label>
        Name
        <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {object.type === "tank" ? (
        <>
          <label>
            Capacity
            <input aria-label="Capacity" value={capacity} onChange={(event) => setCapacity(event.target.value)} />
          </label>
          <label>
            Empty raw
            <input aria-label="Empty raw" value={rawEmpty} onChange={(event) => setRawEmpty(event.target.value)} />
          </label>
          <label>
            Full raw
            <input aria-label="Full raw" value={rawFull} onChange={(event) => setRawFull(event.target.value)} />
          </label>
        </>
      ) : null}
      {error !== "" ? <p className="warn">{error}</p> : null}
      <div className="actions">
        {props.onCancel !== undefined ? (
          <button type="button" onClick={props.onCancel}>
            Cancel
          </button>
        ) : null}
        <button type="submit">Save</button>
      </div>
    </form>
  );
}

/**
 * Grouped digits, or an em dash when the value is unset.
 *
 * @param value - A litre reading or a capacity.
 * @returns Text for the card.
 */
function digits(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return value.toLocaleString("en-AU");
}

/**
 * Hardware line for a tank's sensor.
 *
 * @param binding - The tank's link. Undefined when the tank is not linked.
 * @returns A short label.
 */
function sensorLabel(binding: BindingItem | undefined): string {
  if (binding === undefined) {
    return "Not linked.";
  }
  const slot = binding.slot === null ? "" : ` · slot ${binding.slot}`;
  const channel = binding.channel === null ? "" : ` · channel ${binding.channel}`;
  return `${binding.prefix}${slot}${channel}`;
}

/**
 * Pencil used to open the name form.
 *
 * @returns The icon.
 */
function PencilIcon(): ReactNode {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M11.2 3.4l3.4 3.4L7 14.4 3.2 15l.6-3.8 7.4-7.8z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Commands(props: {
  object: SceneObject;
  binding: BindingItem | undefined;
  channel: ReportedChannel | undefined;
  authenticated: boolean;
  manualHold: boolean;
  onCommand?: CommandSender;
}) {
  if (!props.authenticated || props.onCommand === undefined || props.binding === undefined) {
    return null;
  }
  const { binding, onCommand } = props;
  if (props.object.type === "zone" && binding.slot !== null && binding.channel !== null) {
    const id = zoneId(binding.prefix, binding.slot, binding.channel);
    return (
      <span className="controls">
        <button type="button" onClick={() => onCommand(`/api/zones/${id}/command`, zoneCommandBody("on"))}>
          On
        </button>
        <button type="button" onClick={() => onCommand(`/api/zones/${id}/command`, zoneCommandBody("off"))}>
          Off
        </button>
        {props.manualHold ? (
          <button type="button" onClick={() => onCommand(`/api/zones/${id}/command`, zoneCommandBody("schedule"))}>
            Return to schedule
          </button>
        ) : null}
      </span>
    );
  }
  if (props.object.type === "pump" && binding.slot !== null) {
    const id = pumpId(binding.prefix, binding.slot);
    return (
      <span className="controls">
        <button type="button" onClick={() => onCommand(`/api/pumps/${id}/command`, pumpCommandBody("on"))}>
          On
        </button>
        <button type="button" onClick={() => onCommand(`/api/pumps/${id}/command`, pumpCommandBody("off"))}>
          Off
        </button>
        {resetAvailable(props.channel?.payload ?? "") ? (
          <button
            type="button"
            onClick={() => {
              if (window.confirm("Reset the pump? It stays off until you turn it on.")) {
                onCommand(`/api/pumps/${id}/command`, pumpCommandBody("reset"));
              }
            }}
          >
            Reset
          </button>
        ) : null}
        {props.manualHold ? (
          <button type="button" onClick={() => onCommand(`/api/pumps/${id}/command`, pumpCommandBody("schedule"))}>
            Return to schedule
          </button>
        ) : null}
      </span>
    );
  }
  return null;
}

function reportedFor(
  object: SceneObject,
  binding: BindingItem | undefined,
  reported: ReportedChannel[],
): ReportedChannel | undefined {
  if (binding === undefined || (object.type !== "zone" && object.type !== "pump" && object.type !== "tank")) {
    return undefined;
  }
  const kind = object.type === "zone" ? "solenoid" : object.type === "pump" ? "pump" : "sensor";
  return reported.find((item) => {
    if (item.prefix !== binding.prefix || item.slot !== binding.slot || item.kind !== kind) {
      return false;
    }
    if (kind === "pump") {
      return true;
    }
    return item.channel === binding.channel;
  });
}

function wantedState(
  object: SceneObject,
  binding: BindingItem | undefined,
  desired: DesiredBit[],
): string | null {
  const row = desiredRow(object, binding, desired);
  return row === undefined ? null : row.on ? "on" : "off";
}

function held(
  object: SceneObject,
  binding: BindingItem | undefined,
  desired: DesiredBit[],
): boolean {
  return desiredRow(object, binding, desired)?.manual_hold === true;
}

function desiredRow(
  object: SceneObject,
  binding: BindingItem | undefined,
  desired: DesiredBit[],
): DesiredBit | undefined {
  if (binding === undefined || binding.slot === null) {
    return undefined;
  }
  if (object.type === "zone" && binding.channel !== null) {
    return desiredFor(desired, binding.prefix, binding.slot, "solenoid", binding.channel);
  }
  if (object.type === "pump") {
    return desiredFor(desired, binding.prefix, binding.slot, "pump", null);
  }
  return undefined;
}

function text(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}
