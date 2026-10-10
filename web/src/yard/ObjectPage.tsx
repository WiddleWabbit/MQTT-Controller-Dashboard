import { useEffect, useState } from "react";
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

/**
 * Front-face page for one tank, zone, pump, or controller.
 *
 * Arrows move through the objects of this type. Command buttons use the
 * same routes as the hardware page and are omitted until the operator is
 * signed in. A zone command does not start or stop the pump.
 *
 * @param props - The object, its link, and the live rows that describe it.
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
  onCommand?: CommandSender;
  onStep: (direction: 1 | -1) => void;
  onSave?: (object: SceneObject) => void;
}) {
  const { object } = props;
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
      </div>
      {object === null ? (
        <p className="meta">No {props.type}s in the yard.</p>
      ) : (
        <ObjectBody {...props} object={object} />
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
  onCommand?: CommandSender;
  onSave?: (object: SceneObject) => void;
}) {
  const { object } = props;
  const channel = reportedFor(object, props.binding, props.reported);
  const wanted = wantedState(object, props.binding, props.desired);
  const manualHold = held(object, props.binding, props.desired);
  return (
    <div className="inspector">
      {props.authenticated && props.onSave !== undefined ? (
        <DetailForm object={object} onSave={props.onSave} />
      ) : (
        <Details object={object} levels={props.levels} />
      )}
      {object.type === "tank" ? <LevelLine objectId={object.id} levels={props.levels} /> : null}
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
      {object.type === "tank" || object.type === "zone" || object.type === "pump" ? (
        <HistoryChart key={object.id} objectId={object.id} />
      ) : null}
    </div>
  );
}

function Details(props: { object: SceneObject; levels: TankLevelView[] }) {
  const { object } = props;
  return (
    <>
      <h3>{object.name}</h3>
      {object.type === "tank" ? (
        <>
          <p>Capacity {object.capacity_litres ?? "not set"} L</p>
          <p>Empty raw {object.raw_empty ?? "not set"}</p>
          <p>Full raw {object.raw_full ?? "not set"}</p>
        </>
      ) : null}
    </>
  );
}

function LevelLine(props: { objectId: string; levels: TankLevelView[] }) {
  const level = props.levels.find((item) => item.object_id === props.objectId);
  if (level === undefined) {
    return <p className="meta">No reading.</p>;
  }
  if (level.litres === null) {
    return <p className="meta">Raw {level.raw ?? "missing"}. Not calibrated.</p>;
  }
  return <p className="meta">{level.litres} L</p>;
}

function DetailForm(props: { object: SceneObject; onSave: (object: SceneObject) => void }) {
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
      <button type="submit">Save</button>
    </form>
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
