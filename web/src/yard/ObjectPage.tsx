import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { CommandSender } from "../StatusPage";
import {
  desiredFor,
  pumpCommandBody,
  pumpId,
  resetAvailable,
  sensorCommandBody,
  faultReasonLabel,
  sensorStatusWord,
  tankZeroBody,
  zoneCommandBody,
  zoneId,
} from "../live/commands";
import { DirectionMarks, SlotStrip } from "../live/LogMarks";
import { controllerLogPath, logPlaceholder, objectLogPath, useMqttLog, type LogDirection } from "../live/mqttLog";
import { faultSentence, phaseLabel, pumpStatGroups } from "../live/pumpStats";
import {
  isSolenoidStats,
  solenoidFaultSentence,
  solenoidLiveLabel,
  solenoidStatGroups,
} from "../live/solenoidStats";
import type { DesiredBit, MqttLogLine, ReportedChannel, SlotView } from "../live/types";
import { controllerBoard } from "./controllerBoard";
import type { BindingItem, SceneObject } from "./types";
import { HistoryChart } from "../reports/HistoryChart";
import { litresText } from "../reports/window";
import { applyObjectDetails, orderedOfType, type WalkType } from "./walk";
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

type ObjectPane = "history" | "log";

const logClock = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Close-up page for one tank, zone, pump, or controller.
 *
 * Arrows move through the objects of this type. Command rings use the
 * same routes as the hardware page and are omitted until the operator is
 * signed in. A zone command does not start or stop the pump.
 *
 * The page opens on its readings. History and the MQTT log are header
 * icons; opening one replaces the other. A controller has history only:
 * every MQTT line for its prefix. Signed in, the name is
 * click-to-rename on a zone or a controller. A tank's pencil opens
 * capacity and the two raw points. A pump's pencil opens the name and
 * the source tanks. Cancel returns to the readings. While that form is
 * open, the readings, commands, and panes stay hidden.
 *
 * @param props - The object, its link, and the live rows that describe it.
 * @param props.startEditing - Open the tank or pump form, or the name
 *   field on a zone or a controller, on the first paint. Stepping to
 *   another block returns to the readings.
 * @param props.openPane - Open history or the log on the first paint.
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
  /** Slots from the live snapshot. Used by a controller page. */
  slots?: SlotView[];
  /** Yard blocks, so a bay and a log line can show a name. */
  objects?: SceneObject[];
  /** Links, so a controller bay can name what sits on it. */
  bindings?: BindingItem[];
  /** Slots whose solenoid count is not confirmed. */
  cutoffs?: { prefix: string; slot: number }[];
  authenticated: boolean;
  startEditing?: boolean;
  openPane?: ObjectPane;
  onCommand?: CommandSender;
  onStep: (direction: 1 | -1) => void;
  onSave?: (object: SceneObject) => void;
}) {
  const { object } = props;
  const formType = props.type === "tank" || props.type === "pump";
  const [editing, setEditing] = useState(props.startEditing === true && formType);
  const [renaming, setRenaming] = useState(props.startEditing === true && !formType);
  const [pane, setPane] = useState<ObjectPane | null>(openedPane(props.type, props.openPane));
  const [seenId, setSeenId] = useState(object?.id ?? "");
  const objectId = object?.id ?? "";
  if (seenId !== objectId) {
    setSeenId(objectId);
    setEditing(false);
    setRenaming(false);
    setPane(null);
  }
  const canEdit = object !== null && props.authenticated && props.onSave !== undefined;
  const showLog = props.type !== "controller";
  return (
    <section className="object-page" aria-label={TITLE[props.type]}>
      <div className="top">
        <div className="stepper">
          <button type="button" className="icon-btn" aria-label="Previous" onClick={() => props.onStep(-1)}>
            <ChevronLeftIcon />
          </button>
          <h2>{TITLE[props.type]}</h2>
          <button type="button" className="icon-btn" aria-label="Next" onClick={() => props.onStep(1)}>
            <ChevronRightIcon />
          </button>
        </div>
        {object !== null ? (
          <div className="tools">
            <button
              type="button"
              className="icon-btn"
              aria-label={`History for ${object.name}`}
              aria-pressed={pane === "history"}
              onClick={() => {
                setEditing(false);
                setPane((current) => (current === "history" ? null : "history"));
              }}
            >
              {props.type === "controller" ? <LogIcon /> : <HistoryIcon />}
            </button>
            {showLog ? (
              <button
                type="button"
                className="icon-btn"
                aria-label={`Log for ${object.name}`}
                aria-pressed={pane === "log"}
                onClick={() => {
                  setEditing(false);
                  setPane((current) => (current === "log" ? null : "log"));
                }}
              >
                <LogIcon />
              </button>
            ) : null}
            {canEdit ? (
              <button
                type="button"
                className="icon-btn"
                aria-label={editing ? "Close edit" : EDIT_LABEL[props.type]}
                aria-pressed={editing}
                onClick={() => {
                  if (props.type === "tank" || props.type === "pump") {
                    setPane(null);
                    setRenaming(false);
                    setEditing((current) => !current);
                    return;
                  }
                  setRenaming(true);
                }}
              >
                <PencilIcon />
              </button>
            ) : null}
          </div>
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
          slots={props.slots ?? []}
          objects={props.objects ?? []}
          bindings={props.bindings ?? []}
          cutoffs={props.cutoffs ?? []}
          authenticated={props.authenticated}
          editing={editing}
          renaming={renaming}
          pane={props.type === "controller" && pane === "log" ? null : pane}
          onCommand={props.onCommand}
          onSave={props.onSave}
          onCloseEdit={() => setEditing(false)}
          onStartRename={() => setRenaming(true)}
          onStopRename={() => setRenaming(false)}
          onClosePane={() => setPane(null)}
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
  slots: SlotView[];
  objects: SceneObject[];
  bindings: BindingItem[];
  cutoffs: { prefix: string; slot: number }[];
  authenticated: boolean;
  editing: boolean;
  renaming: boolean;
  pane: ObjectPane | null;
  onCommand?: CommandSender;
  onSave?: (object: SceneObject) => void;
  onCloseEdit: () => void;
  onStartRename: () => void;
  onStopRename: () => void;
  onClosePane: () => void;
}) {
  const { object } = props;
  const channel = reportedFor(object, props.binding, props.reported);
  const wanted = wantedState(object, props.binding, props.desired);
  const manualHold = held(object, props.binding, props.desired);
  const onSave = props.onSave;
  const showingForm =
    props.editing && (object.type === "tank" || object.type === "pump") && onSave !== undefined;
  if (showingForm) {
    return (
      <DetailForm
        object={object}
        objects={props.objects}
        onSave={onSave}
        onCancel={props.onCloseEdit}
        onDone={props.onCloseEdit}
      />
    );
  }
  const staleChip = channel?.stale === true ? <span className="stale">Stale</span> : null;
  const linked = props.binding !== undefined;
  return (
    <div className="inspector">
      <div className="head-block">
        <div className="identity">
          <NameBlock
            name={object.name}
            canRename={onSave !== undefined && props.authenticated}
            renaming={props.renaming}
            onStart={props.onStartRename}
            onCommit={(raw) => {
              if (onSave === undefined) {
                props.onStopRename();
                return;
              }
              const result = applyObjectDetails(object, {
                name: raw,
                capacity: text(object.capacity_litres),
                rawEmpty: text(object.raw_empty),
                rawFull: text(object.raw_full),
              });
              if ("object" in result) {
                onSave(result.object);
              }
              props.onStopRename();
            }}
            onCancel={props.onStopRename}
          />
          <p className="prefix">{linked ? linkLabel(object, props.binding) : "Not linked."}</p>
        </div>
        {object.type === "tank" ? (
          <TankHero
            object={object}
            levels={props.levels}
            channel={channel}
            held={manualHold}
            staleChip={staleChip}
          />
        ) : object.type === "controller" ? null : (
          <StatusHero
            object={object}
            binding={props.binding}
            channel={channel}
            held={manualHold}
            cutoff={props.cutoff}
            authenticated={props.authenticated}
            staleChip={staleChip}
            onReturn={
              props.authenticated && props.onCommand !== undefined && props.binding !== undefined
                ? () => sendSchedule(object, props.binding, props.onCommand)
                : undefined
            }
          />
        )}
        {props.cutoff && object.type === "zone" ? null : (
          <Commands
            object={object}
            binding={props.binding}
            channel={channel}
            authenticated={props.authenticated}
            manualHold={manualHold}
            onCommand={props.onCommand}
          />
        )}
      </div>
      {object.type === "controller" ? (
        props.binding === undefined ? null : (
          <ControllerBays
            prefix={props.binding.prefix}
            slots={props.slots}
            objects={props.objects}
            bindings={props.bindings}
            reported={props.reported}
            cutoffs={props.cutoffs}
          />
        )
      ) : object.type === "tank" ? (
        <TankFacts object={object} binding={props.binding} levels={props.levels} staleChip={staleChip} />
      ) : (
        <>
          <dl className="facts">
            <div>
              <dt>Reported</dt>
              <dd>
                {channel === undefined ? "—" : channel.payload}
                {staleChip}
              </dd>
            </div>
            <div>
              <dt>Wanted</dt>
              <dd>{wanted ?? "—"}</dd>
            </div>
            <div>
              <dt>Link</dt>
              <dd>{linked ? linkLabel(object, props.binding) : "Not linked."}</dd>
            </div>
          </dl>
          {object.type === "pump" ? <PumpReadout stats={channel?.stats} /> : null}
          {object.type === "zone" ? <SolenoidReadout stats={channel?.stats} /> : null}
        </>
      )}
      {props.pane === "history" && object.type === "controller" ? (
        <ControllerHistory
          prefix={props.binding?.prefix ?? null}
          objects={props.objects}
          onClose={props.onClosePane}
        />
      ) : null}
      {props.pane === "history" && object.type !== "controller" ? (
        <section className="object-pane" aria-label="History">
          <div className="log-head">
            <div>
              <h3>History</h3>
            </div>
            <button type="button" className="icon-btn" aria-label="Close history" onClick={props.onClosePane}>
              <CloseIcon />
            </button>
          </div>
          <HistoryChart key={object.id} objectId={object.id} />
        </section>
      ) : null}
      {props.pane === "log" ? (
        <ObjectLog objectId={object.id} name={object.name} onClose={props.onClosePane} />
      ) : null}
    </div>
  );
}

/**
 * First pane, ignoring a log request on a controller.
 *
 * A controller's history is the prefix log, so the object log is not a
 * second pane.
 *
 * @param type - The open page.
 * @param open - Pane requested on the first paint.
 * @returns The pane to show, or null.
 */
function openedPane(type: WalkType, open: ObjectPane | undefined): ObjectPane | null {
  if (open === undefined || (type === "controller" && open === "log")) {
    return null;
  }
  return open;
}

/**
 * Four bays for a linked controller.
 *
 * @param props - The prefix and the live rows.
 * @returns The summary and the bay list.
 */
function ControllerBays(props: {
  prefix: string;
  slots: SlotView[];
  objects: SceneObject[];
  bindings: BindingItem[];
  reported: ReportedChannel[];
  cutoffs: { prefix: string; slot: number }[];
}) {
  const board = controllerBoard(props);
  return (
    <>
      <p className="summary">{board.summary}</p>
      <div className="bays">
        {board.bays.map((bay) => (
          <article key={bay.slot} className="bay">
            <p className="slot-label">Slot {bay.slot}</p>
            <h3 className={bay.quiet ? "is-quiet" : undefined}>{bay.title}</h3>
            {bay.links.map((link) => (
              <p key={link.text} className="meta">
                {link.text}
                {link.stale ? <span className="stale">Stale</span> : null}
              </p>
            ))}
            {bay.notes.length > 0 ? (
              <div className="notices">
                {bay.notes.map((note) => (
                  <p key={note} className="warn">
                    {note}
                  </p>
                ))}
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </>
  );
}

/**
 * Every MQTT line for one controller, newest first.
 *
 * No bay cell reads the prefix. A cell reads that bay's newest lines, and
 * pressing it again clears it. Side marks hide inbound or outbound lines
 * in the list already loaded. The pane repeats the read every 30 seconds
 * while it is open.
 *
 * @param props - The linked prefix, or null when the block is not linked.
 * @returns The history pane.
 */
function ControllerHistory(props: {
  prefix: string | null;
  objects: SceneObject[];
  onClose: () => void;
}) {
  const [slot, setSlot] = useState<number | null>(null);
  const [direction, setDirection] = useState<LogDirection>("all");
  const log = useMqttLog(props.prefix === null ? null : controllerLogPath(props.prefix, slot));
  const view = logPlaceholder(log.messages, direction, slot !== null, log.error);
  return (
    <section className="object-pane" aria-label="History">
      <div className="log-head">
        <div>
          <h3>History</h3>
          <p className="prefix">
            {props.prefix === null
              ? "Link this block to a controller to read its MQTT history."
              : `Every line for ${props.prefix}. Newest first.`}
          </p>
        </div>
        <div className="log-tools">
          {props.prefix === null ? null : <DirectionMarks direction={direction} onChange={setDirection} />}
          <button type="button" className="icon-btn" aria-label="Close history" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </div>
      </div>
      {props.prefix === null ? null : <SlotStrip slot={slot} onChange={setSlot} />}
      {props.prefix === null ? null : (
        <div className="rows">
          {log.error !== "" ? <p className="warn">{log.error}</p> : null}
          {view.empty !== null ? <p className="meta">{view.empty}</p> : null}
          {view.shown.map((message, index) => (
            <ControllerLine
              key={`${message.received_at}-${message.topic}-${index}`}
              message={message}
              objects={props.objects}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * One controller history row.
 *
 * @param props - The stored line and the current yard, for the object name.
 * @returns The row. A line with no linked object has no name.
 */
function ControllerLine(props: { message: MqttLogLine; objects: SceneObject[] }) {
  const { message } = props;
  const name =
    message.object_id === null
      ? ""
      : (props.objects.find((object) => object.id === message.object_id)?.name ?? "");
  return (
    <div className="msg">
      <span>{logClock.format(new Date(message.received_at))}</span>
      <span className={message.direction === "out" ? "dir out" : "dir"}>{message.direction}</span>
      <span className="topic">{message.topic}</span>
      <b className="body">{message.payload}</b>
      {name === "" ? null : <span className="extra">{name}</span>}
    </div>
  );
}

/**
 * Click-to-rename name, or a heading when signed out.
 *
 * @param props - The current name and the edit callbacks.
 * @returns The title block.
 */
function NameBlock(props: {
  name: string;
  canRename: boolean;
  renaming: boolean;
  onStart: () => void;
  onCommit: (raw: string) => void;
  onCancel: () => void;
}) {
  if (props.renaming && props.canRename) {
    return (
      <input
        className="name-field"
        aria-label="Name"
        defaultValue={props.name}
        autoFocus
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.dataset.skip = "1";
            props.onCancel();
          }
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          if (event.currentTarget.dataset.skip === "1") {
            return;
          }
          props.onCommit(event.currentTarget.value);
        }}
      />
    );
  }
  if (props.canRename) {
    return (
      <button type="button" className="name-btn" aria-label={`Rename ${props.name}`} onClick={props.onStart}>
        {props.name}
      </button>
    );
  }
  return <h3 className="name-btn">{props.name}</h3>;
}

/**
 * Litres headline, fill bar, and sensor status for one tank.
 *
 * @param props - The tank, live levels, and the linked sensor report.
 * @returns The reading block.
 */
function TankHero(props: {
  object: SceneObject;
  levels: TankLevelView[];
  channel: ReportedChannel | undefined;
  held: boolean;
  staleChip: ReactNode;
}) {
  const level = props.levels.find((item) => item.object_id === props.object.id);
  const litres = level?.litres ?? null;
  const capacity = props.object.capacity_litres ?? null;
  const percent = litres !== null && capacity !== null && capacity > 0 ? Math.round((litres / capacity) * 100) : null;
  const width = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  const status = props.channel === undefined ? null : sensorStatusWord(props.channel.payload);
  const wordClass =
    status === null
      ? ""
      : `status-word${status.tone === "on" ? " is-on" : status.tone === "fault" ? " is-fault" : ""}`;
  return (
    <div className="hero">
      <div className="tank-hero">
        <p className="litres">
          {digits(litres)} <span>L</span>
        </p>
        <p className="pct">{percent === null ? "—" : <>{percent}<span>%</span></>}</p>
      </div>
      <div className="tank-bar" aria-hidden="true">
        <i style={{ width: `${width}%` }} />
      </div>
      {status !== null || props.held ? (
        <div className="chips">
          {status === null ? null : (
            <p className={wordClass}>
              {status.word}
              {props.staleChip}
            </p>
          )}
          <FaultReasonChip payload={props.channel?.payload} reason={props.channel?.fault_reason} />
          {props.held ? <span className="overridden">Overridden</span> : null}
        </div>
      ) : null}
      {level === undefined ? <p className="meta">No reading.</p> : null}
      {level !== undefined && litres === null ? <p className="meta">Not calibrated.</p> : null}
    </div>
  );
}

/**
 * Capacity, raw sample, and the linked sensor.
 *
 * @param props - The tank, its binding, and the live levels.
 * @returns The facts list.
 */
function TankFacts(props: {
  object: SceneObject;
  binding: BindingItem | undefined;
  levels: TankLevelView[];
  staleChip: ReactNode;
}) {
  const level = props.levels.find((item) => item.object_id === props.object.id);
  const capacity = props.object.capacity_litres ?? null;
  return (
    <dl className="facts">
      <div>
        <dt>Capacity</dt>
        <dd>{digits(capacity)} L</dd>
      </div>
      <div>
        <dt>Raw</dt>
        <dd>
          {level?.raw ?? "—"}
          {props.staleChip}
        </dd>
      </div>
      <div>
        <dt>Sensor</dt>
        <dd>{linkLabel(props.object, props.binding)}</dd>
      </div>
    </dl>
  );
}

/**
 * Supply, the last cycle, and lifetime totals for one pump.
 *
 * A group appears once that topic has been seen. The stale chip sits on
 * the first group. The edit form returns before this is drawn.
 *
 * @param props - The pump sample from the live channel.
 * @returns The groups, or null when no sample is stored.
 */
function PumpReadout(props: { stats: ReportedChannel["stats"] }) {
  if (props.stats === undefined || isSolenoidStats(props.stats)) {
    return null;
  }
  const stats = props.stats;
  const groups = pumpStatGroups(stats);
  if (groups.length === 0) {
    return null;
  }
  return (
    <>
      {groups.map((group, index) => (
        <div key={group.title}>
          <p className="stats-label">
            {group.title}
            {index === 0 && stats.stale ? <span className="stale">Stale</span> : null}
          </p>
          <dl className="facts stats">
            {group.rows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </>
  );
}

/**
 * This hold and the lifetime totals for one zone.
 *
 * A group appears once that topic has been seen. The stale chip sits on
 * the first group. Renaming the zone leaves these readings in place.
 *
 * @param props - The solenoid sample from the live channel.
 * @returns The groups, or null when no sample is stored.
 */
function SolenoidReadout(props: { stats: ReportedChannel["stats"] }) {
  if (props.stats === undefined || !isSolenoidStats(props.stats)) {
    return null;
  }
  const stats = props.stats;
  const groups = solenoidStatGroups(stats);
  if (groups.length === 0) {
    return null;
  }
  return (
    <>
      {groups.map((group, index) => (
        <div key={group.title}>
          <p className="stats-label">
            {group.title}
            {index === 0 && stats.stale ? <span className="stale">Stale</span> : null}
          </p>
          <dl className="facts stats">
            {group.rows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </>
  );
}

/**
 * Status chip, slot eyebrow, and the overridden mark.
 *
 * @param props - Live state for a zone or pump.
 * @returns The chip block.
 */
function StatusHero(props: {
  object: SceneObject;
  binding: BindingItem | undefined;
  channel: ReportedChannel | undefined;
  held: boolean;
  cutoff: boolean;
  authenticated: boolean;
  staleChip: ReactNode;
  onReturn?: () => void;
}) {
  const linked = props.binding !== undefined;
  const fault = props.channel?.payload === "fault";
  const on = props.channel?.payload === "on";
  const word = !linked ? "Unlinked" : fault ? "Fault" : on ? "On" : "Off";
  const wordClass = `status-word${fault ? " is-fault" : on ? " is-on" : ""}`;
  const stats = props.channel?.stats;
  const pumpStats = stats !== undefined && !isSolenoidStats(stats) ? stats : undefined;
  const zoneStats = stats !== undefined && isSolenoidStats(stats) ? stats : undefined;
  const phase =
    props.object.type === "pump"
      ? phaseLabel(props.channel?.payload, pumpStats)
      : props.object.type === "zone"
        ? solenoidLiveLabel(props.channel?.payload, zoneStats)
        : null;
  const sentence =
    props.object.type === "pump"
      ? faultSentence(props.channel?.payload, props.channel?.fault_reason, pumpStats)
      : props.object.type === "zone"
        ? solenoidFaultSentence(props.channel?.payload, props.channel?.fault_reason, zoneStats)
        : null;
  const holdChip = props.held ? (
    props.authenticated && props.onReturn !== undefined ? (
      <button type="button" className="overridden" title="Return to schedule" onClick={props.onReturn}>
        Overridden
      </button>
    ) : (
      <span className="overridden">Overridden</span>
    )
  ) : null;
  return (
    <div className="hero">
      <p className="eyebrow">{linked ? slotEyebrow(props.object, props.binding) : "Not linked"}</p>
      <div className="chips">
        <p className={wordClass}>
          {word}
          {props.staleChip}
        </p>
        {phase === null ? null : <p className="status-word is-on">{phase}</p>}
        <FaultReasonChip payload={props.channel?.payload} reason={props.channel?.fault_reason} />
        {holdChip}
      </div>
      {sentence === null ? null : <p className="note">{sentence}</p>}
      {props.cutoff && props.object.type === "zone" ? (
        <div className="notices">
          <p className="warn">
            This slot cannot be commanded yet. Its output count is not confirmed, so the 15-minute cutoff is not protecting it.
          </p>
        </div>
      ) : null}
      {props.object.type === "zone" ? (
        <p className="note">Turning this zone on or off does not start or stop the pump.</p>
      ) : null}
    </div>
  );
}

/**
 * Reason chip shown beside Fault.
 *
 * @param props - The channel payload and the firmware reason word.
 * @returns The chip, or null when the channel is not faulted or the reason is empty.
 */
function FaultReasonChip(props: { payload: string | undefined; reason: string | null | undefined }) {
  if (props.payload !== "fault") {
    return null;
  }
  const label = faultReasonLabel(props.reason);
  if (label === null) {
    return null;
  }
  return <p className="status-word is-fault">{label}</p>;
}

function DetailForm(props: {
  object: SceneObject;
  objects: SceneObject[];
  onSave: (object: SceneObject) => void;
  onCancel?: () => void;
  onDone?: () => void;
}) {
  const { object } = props;
  const tanks = orderedOfType(props.objects, "tank");
  const sourceKey = (object.source_tank_ids ?? []).join("\0");
  const [name, setName] = useState(object.name);
  const [capacity, setCapacity] = useState(text(object.capacity_litres));
  const [rawEmpty, setRawEmpty] = useState(text(object.raw_empty));
  const [rawFull, setRawFull] = useState(text(object.raw_full));
  const [zero, setZero] = useState(offsetText(object.zero_litres));
  const [sources, setSources] = useState<string[]>(object.source_tank_ids ?? []);
  const [error, setError] = useState("");
  useEffect(() => {
    setName(object.name);
    setCapacity(text(object.capacity_litres));
    setRawEmpty(text(object.raw_empty));
    setRawFull(text(object.raw_full));
    setZero(offsetText(object.zero_litres));
    setSources(object.source_tank_ids ?? []);
    setError("");
  }, [object.id, object.name, object.capacity_litres, object.raw_empty, object.raw_full, object.zero_litres, sourceKey]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const sourceTankIds = tanks.map((tank) => tank.id).filter((id) => sources.includes(id));
        const result = applyObjectDetails(object, {
          name,
          capacity,
          rawEmpty,
          rawFull,
          sourceTankIds: object.type === "pump" ? sourceTankIds : undefined,
          zero: object.type === "tank" ? zero : undefined,
        });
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
      {object.type === "pump" ? (
        <fieldset className="sources">
          <legend>Source tanks</legend>
          {tanks.length === 0 ? <p className="meta">No tanks in the yard.</p> : null}
          {tanks.map((tank) => (
            <label key={tank.id} className="check">
              <input
                type="checkbox"
                checked={sources.includes(tank.id)}
                onChange={(event) => {
                  const on = event.target.checked;
                  setSources((current) => (on ? [...current, tank.id] : current.filter((id) => id !== tank.id)));
                }}
              />
              {tank.name}
            </label>
          ))}
        </fieldset>
      ) : null}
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
          <label>
            Zero
            <input aria-label="Zero offset" value={zero} onChange={(event) => setZero(event.target.value)} />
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
 * MQTT lines that named this yard object, newest first.
 *
 * Side marks hide inbound or outbound lines in the list already loaded.
 * The pane reads on open and again every 30 seconds until it closes.
 *
 * @param props - The object id and a close handler.
 * @returns The log pane.
 */
function ObjectLog(props: { objectId: string; name: string; onClose: () => void }) {
  const [direction, setDirection] = useState<LogDirection>("all");
  const log = useMqttLog(objectLogPath(props.objectId));
  const view = logPlaceholder(log.messages, direction, false, log.error);
  return (
    <section className="object-pane" aria-label="MQTT log">
      <div className="log-head">
        <div>
          <h3>{props.name} · log</h3>
          <p className="prefix">Newest first. Follows this object across slots.</p>
        </div>
        <div className="log-tools">
          <DirectionMarks direction={direction} onChange={setDirection} />
          <button type="button" className="icon-btn" aria-label="Close log" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </div>
      </div>
      <div className="rows">
        {log.error !== "" ? <p className="warn">{log.error}</p> : null}
        {view.empty !== null ? <p className="meta">{view.empty}</p> : null}
        {view.shown.map((message, index) => (
          <div key={`${message.received_at}-${message.topic}-${index}`} className="msg">
            <span>{logClock.format(new Date(message.received_at))}</span>
            <span className={message.direction === "out" ? "dir out" : "dir"}>{message.direction}</span>
            <span className="body">
              <span className="topic">{message.topic} </span>
              <b>{message.payload}</b>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Whole litres, or an em dash when the value is unset.
 *
 * @param value - A litre reading or a capacity.
 * @returns Grouped text for the card. `148.798` is `149`.
 */
function digits(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return litresText(value);
}

/**
 * Hardware line for a linked object.
 *
 * @param object - Yard block.
 * @param binding - The link. Undefined when the block is not linked.
 * @returns A short label.
 */
function linkLabel(object: SceneObject, binding: BindingItem | undefined): string {
  if (binding === undefined) {
    return "Not linked.";
  }
  if (object.type === "controller") {
    return binding.prefix;
  }
  const slot = binding.slot === null ? "" : ` · slot ${binding.slot}`;
  const channel = binding.channel === null || object.type === "pump" ? "" : ` · channel ${binding.channel}`;
  return `${binding.prefix}${slot}${channel}`;
}

/**
 * Slot line shown above the status chip.
 *
 * @param object - Yard block.
 * @param binding - The link.
 * @returns Uppercased by CSS.
 */
function slotEyebrow(object: SceneObject, binding: BindingItem | undefined): string {
  if (binding === undefined || binding.slot === null) {
    return "Not linked";
  }
  if (object.type === "pump") {
    return `Slot ${binding.slot}`;
  }
  if (object.type === "zone" && binding.channel !== null) {
    return `Slot ${binding.slot} · solenoid ${binding.channel}`;
  }
  if (binding.channel !== null) {
    return `Slot ${binding.slot} · channel ${binding.channel}`;
  }
  return `Slot ${binding.slot}`;
}

/**
 * On, Off, Reset, and Return rings for a linked zone or pump, and the
 * sensor rings for a linked tank.
 *
 * @param props - The object, its link, and the command sender.
 * @returns The control row, or null when signed out or unlinked.
 */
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
  const reportedOn = props.channel?.payload === "on";
  const fault = resetAvailable(props.channel?.payload ?? "");
  if (props.object.type === "zone" && binding.slot !== null && binding.channel !== null) {
    const id = zoneId(binding.prefix, binding.slot, binding.channel);
    return (
      <div className="controls">
        <CmdButton
          label="On"
          kind="go"
          live={reportedOn && !props.manualHold}
          pressed={reportedOn}
          onClick={() => onCommand(`/api/zones/${id}/command`, zoneCommandBody("on"))}
        >
          <PlayIcon />
        </CmdButton>
        <CmdButton
          label="Off"
          kind="stop"
          live={false}
          pressed={!reportedOn && !fault}
          onClick={() => onCommand(`/api/zones/${id}/command`, zoneCommandBody("off"))}
        >
          <HaltIcon />
        </CmdButton>
        {fault ? (
          <CmdButton
            label="Reset"
            kind="reset"
            live
            pressed
            onClick={() => {
              if (window.confirm("Reset this zone? It keeps its on or off choice.")) {
                onCommand(`/api/zones/${id}/command`, zoneCommandBody("reset"));
              }
            }}
          >
            <ResetIcon />
          </CmdButton>
        ) : null}
        {props.manualHold ? (
          <CmdButton
            label="Return to schedule"
            kind="cal"
            live
            pressed
            onClick={() => onCommand(`/api/zones/${id}/command`, zoneCommandBody("schedule"))}
          >
            <CalendarIcon />
          </CmdButton>
        ) : null}
      </div>
    );
  }
  if (props.object.type === "pump" && binding.slot !== null) {
    const id = pumpId(binding.prefix, binding.slot);
    return (
      <div className="controls">
        <CmdButton
          label="On"
          kind="go"
          live={reportedOn && !props.manualHold}
          pressed={reportedOn}
          onClick={() => onCommand(`/api/pumps/${id}/command`, pumpCommandBody("on"))}
        >
          <PlayIcon />
        </CmdButton>
        <CmdButton
          label="Off"
          kind="stop"
          live={false}
          pressed={!reportedOn && !fault}
          onClick={() => onCommand(`/api/pumps/${id}/command`, pumpCommandBody("off"))}
        >
          <HaltIcon />
        </CmdButton>
        {fault ? (
          <CmdButton
            label="Reset"
            kind="reset"
            live
            pressed
            onClick={() => {
              if (window.confirm("Reset the pump? It stays off until you turn it on.")) {
                onCommand(`/api/pumps/${id}/command`, pumpCommandBody("reset"));
              }
            }}
          >
            <ResetIcon />
          </CmdButton>
        ) : null}
        {props.manualHold ? (
          <CmdButton
            label="Return to schedule"
            kind="cal"
            live
            pressed
            onClick={() => onCommand(`/api/pumps/${id}/command`, pumpCommandBody("schedule"))}
          >
            <CalendarIcon />
          </CmdButton>
        ) : null}
      </div>
    );
  }
  if (props.object.type === "tank" && binding.slot !== null && binding.channel !== null) {
    const id = zoneId(binding.prefix, binding.slot, binding.channel);
    const payload = props.channel?.payload ?? "";
    const connected = payload.split(" ")[0] === "connected";
    const reportedOff = payload === "off";
    return (
      <div className="controls">
        <CmdButton
          label="On"
          kind="go"
          live={connected && !props.manualHold}
          pressed={connected}
          onClick={() => onCommand(`/api/sensors/${id}/command`, sensorCommandBody("on"))}
        >
          <PlayIcon />
        </CmdButton>
        <CmdButton
          label="Off"
          kind="stop"
          live={false}
          pressed={reportedOff}
          onClick={() => onCommand(`/api/sensors/${id}/command`, sensorCommandBody("off"))}
        >
          <HaltIcon />
        </CmdButton>
        <CmdButton
          label="Read"
          kind="cal"
          live={false}
          pressed={false}
          onClick={() => onCommand(`/api/sensors/${id}/read`, sensorCommandBody("read"))}
        >
          <ReadIcon />
        </CmdButton>
        {fault ? (
          <CmdButton
            label="Reset"
            kind="reset"
            live
            pressed
            onClick={() => {
              if (window.confirm("Reset the sensor? It keeps its on or off choice.")) {
                onCommand(`/api/sensors/${id}/command`, sensorCommandBody("reset"));
              }
            }}
          >
            <ResetIcon />
          </CmdButton>
        ) : null}
        <CmdButton
          label="Zero"
          kind="cal"
          live={false}
          pressed={false}
          onClick={() => onCommand(`/api/tanks/${props.object.id}/zero`, tankZeroBody())}
        >
          <DashIcon />
        </CmdButton>
      </div>
    );
  }
  return null;
}

/**
 * One 32px command ring.
 *
 * @param props - Accessible name, colour kind, faded fill, and click handler.
 * @returns The button.
 */
function CmdButton(props: {
  label: string;
  kind: "go" | "stop" | "cal" | "reset";
  live: boolean;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`cmd ${props.kind}${props.live ? " is-live" : ""}`}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/**
 * Clear the manual hold on a zone or pump.
 *
 * @param object - Yard block being commanded.
 * @param binding - Its hardware link.
 * @param onCommand - Command sender.
 */
function sendSchedule(
  object: SceneObject,
  binding: BindingItem | undefined,
  onCommand: CommandSender | undefined,
): void {
  if (onCommand === undefined || binding === undefined || binding.slot === null) {
    return;
  }
  if (object.type === "zone" && binding.channel !== null) {
    onCommand(`/api/zones/${zoneId(binding.prefix, binding.slot, binding.channel)}/command`, zoneCommandBody("schedule"));
    return;
  }
  if (object.type === "pump") {
    onCommand(`/api/pumps/${pumpId(binding.prefix, binding.slot)}/command`, pumpCommandBody("schedule"));
  }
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
  if (object.type === "tank" && binding.channel !== null) {
    return desiredFor(desired, binding.prefix, binding.slot, "sensor", binding.channel);
  }
  return undefined;
}

function text(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function offsetText(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) {
    return "";
  }
  return String(value);
}

function ChevronLeftIcon(): ReactNode {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M10.5 4.2 5.7 9l4.8 4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronRightIcon(): ReactNode {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M7.5 4.2 12.3 9l-4.8 4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HistoryIcon(): ReactNode {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M3.5 12.5V8M7 12.5V4.5M10.5 12.5V7M14.5 12.5V5.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function LogIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4.2 2.4h5.1L12.6 5.6V13.6H4.2V2.4Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M9.1 2.6V5.6h3.2" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M6.1 8.2h4.4M6.1 10.6h4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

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

function CloseIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function PlayIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.8 5.2v7.6l6.2-3.8L6.8 5.2z" fill="currentColor" />
    </svg>
  );
}

function HaltIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.4" y="5.4" width="5.2" height="5.2" rx="1" fill="currentColor" />
    </svg>
  );
}

function CalendarIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3.2" y="4.6" width="9.6" height="8.6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.4 3.4v2.4M10.6 3.4v2.4M3.2 7.4h9.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function ReadIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.2 8.2h1.6l1.1-2.8 2.1 5.6 1.2-2.8h3.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DashIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4.6 8h6.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function ResetIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M12 5.6A4.4 4.4 0 1 0 12.4 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M12 3.6v2.4h2.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
