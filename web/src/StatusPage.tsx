import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { desiredFor } from "./live/commands";
import {
  addControllerError,
  deleteBlockedNotice,
  deleteControllerPrompt,
  keptControllerName,
  linkedNames,
} from "./live/controllers";
import {
  channelShowsStale,
  channelTitle,
  slotLabel,
  slotShowsStale,
} from "./live/applySnapshot";
import { DirectionMarks } from "./live/LogMarks";
import { logPlaceholder, type LogDirection } from "./live/mqttLog";
import type { MqttLogLine, ReportedChannel, SlotView, WatchSnapshot } from "./live/types";
import { assignHardware } from "./yard/poses";
import type { BindingItem, SceneObject } from "./yard/types";

/**
 * Send one command to a zone or a pump.
 *
 * @param path - Command URL.
 * @param body - JSON body. A zone body has no pump field.
 */
export type CommandSender = (path: string, body: { state: string }) => void;

const ACCENTS = ["#2f5bff", "#0f766e", "#b45309"];

const logClock = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Controllers page. On, Off, and Reset live on the zone and pump pages.
 *
 * @param props - Snapshot, the open slot log, and the signed-in callbacks.
 * @param props.snapshot - Live slots and channels.
 * @param props.authenticated - When true, linking, rename, add, and Delete are shown.
 * @param props.notice - Short result of the last add, rename, or delete.
 * @param props.onAddController - Registers a display name and a prefix. Returns an error sentence.
 * @param props.onRename - Stores a new display name. The prefix stays.
 * @param props.onDeletePrefix - Deletes a controller prefix. Absent when signed out.
 * @param props.onNotice - Shows a sentence, including which block is still linked.
 * @param props.objects - Yard objects a channel can be linked to.
 * @param props.bindings - Current links.
 * @param props.onBind - Replaces the binding set. Shown only when signed in.
 * @param props.openLog - The bay whose log is open, if any.
 * @param props.logMessages - Messages for that bay, newest first.
 * @param props.logError - Load sentence. Empty after a successful read.
 * @param props.onOpenLog - Opens one bay's log.
 * @param props.onCloseLog - Closes the log pane.
 * @returns The controllers layout.
 */
export function StatusPage(props: {
  snapshot: WatchSnapshot | null;
  authenticated?: boolean;
  notice?: string;
  onAddController?: (name: string, prefix: string) => string | Promise<string>;
  onRename?: (prefix: string, name: string) => void;
  onDeletePrefix?: (prefix: string) => void;
  onNotice?: (text: string) => void;
  objects?: SceneObject[];
  bindings?: BindingItem[];
  onBind?: (items: BindingItem[]) => void;
  openLog?: { prefix: string; slot: number } | null;
  logMessages?: MqttLogLine[];
  logError?: string;
  onOpenLog?: (prefix: string, slot: number) => void;
  onCloseLog?: () => void;
}) {
  const {
    snapshot,
    authenticated = false,
    notice,
    onAddController,
    onRename,
    onDeletePrefix,
    onNotice,
    objects = [],
    bindings = [],
    onBind,
    openLog = null,
    logMessages = [],
    logError = "",
    onOpenLog,
    onCloseLog,
  } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    if (confirming === null && !adding) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConfirming(null);
        setAdding(false);
        setAddError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, adding]);
  if (snapshot === null) {
    return (
      <main className="page">
        <p className="wait">Waiting for the dashboard.</p>
      </main>
    );
  }
  const canEdit = authenticated && onBind !== undefined;
  return (
    <main className="page hardware">
      <header className="top">
        <h1>Controllers</h1>
        {authenticated && onAddController ? (
          <button
            type="button"
            className="add-btn"
            aria-label="Add controller"
            onClick={() => {
              setAddError("");
              setAdding(true);
            }}
          >
            <PlusIcon />
          </button>
        ) : null}
      </header>
      {notice ? <p className="notice">{notice}</p> : null}
      {snapshot.prefixes.length === 0 ? (
        <p className="empty">No controllers are listed in the config file.</p>
      ) : null}
      <div className={openLog ? "split open" : "split"}>
        <div className="boards">
          {snapshot.prefixes.map((prefix, index) => {
            const name = controllerName(snapshot, prefix);
            const revision = controllerRevision(snapshot, prefix);
            const slots = snapshot.slots.filter((slot) => slot.prefix === prefix);
            const installed = bySlot(slots.filter((slot) => !isSpare(slot)));
            const spare = bySlot(slots.filter((slot) => isSpare(slot)));
            return (
              <section
                key={prefix}
                className="board"
                style={{ "--accent": ACCENTS[index % ACCENTS.length] } as CSSProperties}
              >
                <div className="board-head">
                  <div className="slot-top">
                    <div className="badge">{String(index + 1).padStart(2, "0")}</div>
                    <ControllerTitle
                      name={name}
                      prefix={prefix}
                      board={revision?.board}
                      firmware={revision?.firmware}
                      editing={editing === prefix}
                      canRename={authenticated && onRename !== undefined}
                      onEdit={() => setEditing(prefix)}
                      onCancel={() => setEditing(null)}
                      onCommit={(raw) => {
                        setEditing(null);
                        const next = keptControllerName(raw);
                        if (next === null || next === name) {
                          return;
                        }
                        onRename?.(prefix, next);
                      }}
                    />
                  </div>
                  <div className="board-tools">
                    {linkControl(canEdit, onBind, objects, bindings, {
                      prefix,
                      slot: null,
                      channel: null,
                      kind: "controller",
                    }, true)}
                    {authenticated && onDeletePrefix ? (
                      <button
                        type="button"
                        className="delete"
                        aria-label={`Delete ${prefix}`}
                        onClick={() => {
                          const names = linkedNames(prefix, bindings, objects);
                          if (names.length > 0) {
                            onNotice?.(deleteBlockedNotice(names));
                            return;
                          }
                          setConfirming(prefix);
                        }}
                      >
                        Delete
                      </button>
                    ) : null}
                  </div>
                </div>
                {installed.length > 0 ? (
                  <div className="group modules">
                    {installed.map((slot) => (
                      <ModuleCard
                        key={slot.slot}
                        snapshot={snapshot}
                        slot={slot}
                        selected={logIs(openLog, prefix, slot.slot)}
                        canEdit={canEdit}
                        objects={objects}
                        bindings={bindings}
                        onBind={onBind}
                        onLog={() => toggleLog(openLog, prefix, slot.slot, onOpenLog, onCloseLog)}
                      />
                    ))}
                  </div>
                ) : null}
                {spare.length > 0 ? (
                  <div className="group bay-pane">
                    {spare.map((slot) => (
                      <div key={slot.slot} className="bay">
                        <div>
                          <p className="eyebrow">Slot {slot.slot}</p>
                          <h3>{slotLabel(slot)}</h3>
                        </div>
                        <LogButton
                          prefix={prefix}
                          slot={slot.slot}
                          pressed={logIs(openLog, prefix, slot.slot)}
                          onClick={() => toggleLog(openLog, prefix, slot.slot, onOpenLog, onCloseLog)}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
        {openLog ? (
          <LogPane
            name={controllerName(snapshot, openLog.prefix)}
            prefix={openLog.prefix}
            slot={openLog.slot}
            messages={logMessages}
            error={logError}
            objects={objects}
            onClose={() => onCloseLog?.()}
          />
        ) : null}
      </div>
      {adding && onAddController ? (
        <AddControllerDialog
          error={addError}
          onCancel={() => {
            setAdding(false);
            setAddError("");
          }}
          onSubmit={(name, prefix) => {
            const local = addControllerError(name, prefix, snapshot.prefixes);
            if (local !== "") {
              setAddError(local);
              return;
            }
            void Promise.resolve(onAddController(name.trim(), prefix.trim())).then((message) => {
              if (message === "") {
                setAdding(false);
                setAddError("");
                return;
              }
              setAddError(message);
            });
          }}
        />
      ) : null}
      {confirming !== null && onDeletePrefix
        ? placeConfirm(
            <DeleteConfirm
              prefix={confirming}
              onCancel={() => setConfirming(null)}
              onConfirm={() => {
                onDeletePrefix(confirming);
                setConfirming(null);
              }}
            />,
          )
        : null}
    </main>
  );
}


/**
 * Lightbox that collects a display name and an MQTT prefix.
 *
 * @param props - The current error and the two actions.
 * @param props.error - Why the last attempt was refused, or an empty string.
 * @param props.onCancel - Closes the lightbox without adding.
 * @param props.onSubmit - Called with the typed name and prefix.
 * @returns The dialog.
 */
export function AddControllerDialog(props: {
  error: string;
  onCancel: () => void;
  onSubmit: (name: string, prefix: string) => void;
}) {
  return (
    <div className="lightbox" onClick={() => props.onCancel()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-controller-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          props.onSubmit(String(data.get("name") ?? ""), String(data.get("prefix") ?? ""));
        }}
      >
        <h2 id="add-controller-title">Add controller</h2>
        <p className="meta">The name is what you see. The prefix is the start of this controller's topics.</p>
        <label>
          Name
          <input name="name" placeholder="Glasshouse" />
        </label>
        <label>
          MQTT prefix
          <input name="prefix" placeholder="glass" spellCheck={false} autoCapitalize="off" />
        </label>
        {props.error ? <p className="notice">{props.error}</p> : null}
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
 * Address and cutoff warnings for one slot, in a single note.
 *
 * @param props - Which warnings apply.
 * @param props.addressWarning - The reported address is not the one for this bay.
 * @param props.cutoff - The output count is unconfirmed, so the slot cannot be commanded.
 * @returns The note, or null when the slot has neither warning.
 */
function SlotNotices(props: { addressWarning: boolean; cutoff: boolean }) {
  const lines: string[] = [];
  if (props.addressWarning) {
    lines.push("Address does not match this slot.");
  }
  if (props.cutoff) {
    lines.push(
      "This slot cannot be commanded yet. Its output count is not confirmed, so the 15-minute cutoff is not protecting it.",
    );
  }
  if (lines.length === 0) {
    return null;
  }
  return (
    <div className="notices">
      {lines.map((line) => (
        <p key={line} className="warn">
          {line}
        </p>
      ))}
    </div>
  );
}


/**
 * Confirmation card for deleting one controller.
 *
 * @param props - The prefix and the two choices.
 * @param props.prefix - Controller topic prefix.
 * @param props.onCancel - Closes the card without deleting.
 * @param props.onConfirm - Deletes the controller and closes the card.
 * @returns The dialog.
 */
export function DeleteConfirm(props: {
  prefix: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="confirm-veil" onClick={() => props.onCancel()}>
      <div
        className="confirm-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-controller-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="delete-controller-title">{deleteControllerPrompt(props.prefix)}</h2>
        <p>It will stop being watched. Its history stays.</p>
        <div className="confirm-actions">
          <button type="button" onClick={() => props.onCancel()} autoFocus>
            Cancel
          </button>
          <button type="button" className="confirm-delete" onClick={() => props.onConfirm()}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}


/**
 * One installed module. The kind is the title. The log sits at the top right.
 *
 * @param props - The slot, its channels, and whether its log is open.
 * @returns The card.
 */
function ModuleCard(props: {
  snapshot: WatchSnapshot;
  slot: SlotView;
  selected: boolean;
  canEdit: boolean;
  objects: SceneObject[];
  bindings: BindingItem[];
  onBind?: (items: BindingItem[]) => void;
  onLog: () => void;
}) {
  const { snapshot, slot, selected, canEdit, objects, bindings, onBind, onLog } = props;
  const cutoff = snapshot.cutoff_unprotected.some(
    (item) => item.prefix === slot.prefix && item.slot === slot.slot,
  );
  const sensor = slot.state === "online" && slot.kind === "Sensor";
  const channels = snapshot.reported.filter(
    (channel) => channel.prefix === slot.prefix && channel.slot === slot.slot,
  );
  const conflicts = channels.filter((channel) => bindingConflict(slot, bindings, channel));
  return (
    <article className={selected ? "slot on" : "slot"}>
      <div className="slot-top">
        <div>
          <p className="eyebrow">
            Slot {slot.slot}
            {slot.address ? ` · ${slot.address}` : ""}
            {revisionText(slot.board, slot.firmware)}
          </p>
          <h3 className="kind">{moduleTitle(slot)}</h3>
        </div>
      </div>
      <LogButton prefix={slot.prefix} slot={slot.slot} pressed={selected} onClick={onLog} />
      {slotShowsStale(slot) ? <p className="stale">stale</p> : null}
      <SlotNotices addressWarning={slot.address_warning} cutoff={cutoff} />
      {channels.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Channel</th>
              <th>Reported</th>
              {sensor ? null : <th>Wanted</th>}
              {canEdit ? <th>Link</th> : null}
            </tr>
          </thead>
          <tbody>
            {channels.map((channel) => {
              const wanted =
                channel.kind === "sensor"
                  ? undefined
                  : desiredFor(snapshot.desired, slot.prefix, slot.slot, channel.kind, channel.channel);
              return (
                <tr key={`${channel.kind}-${channel.channel ?? "pump"}`}>
                  <td>
                    {channelTitle(channel)}
                    {channelShowsStale(channel) ? <span className="stale">stale</span> : null}
                  </td>
                  <td className="payload">{channel.payload}</td>
                  {sensor ? null : <td className="meta">{wantedText(wanted)}</td>}
                  {canEdit ? (
                    <td>
                      {linkControl(canEdit, onBind, objects, bindings, {
                        prefix: slot.prefix,
                        slot: slot.slot,
                        channel: channel.channel,
                        kind: channel.kind,
                      }, false)}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {conflicts.map((channel) => (
        <p key={`${channel.kind}-${channel.channel ?? "pump"}`} className="warn">
          This link does not match the module in the slot.
        </p>
      ))}
    </article>
  );
}


/**
 * The right-hand message pane for one bay.
 *
 * Side marks hide inbound or outbound lines in the list already loaded.
 *
 * @param props - The bay and its messages, newest first.
 * @returns The pane.
 */
function LogPane(props: {
  name: string;
  prefix: string;
  slot: number;
  messages: MqttLogLine[];
  error: string;
  objects: SceneObject[];
  onClose: () => void;
}) {
  const [direction, setDirection] = useState<LogDirection>("all");
  const view = logPlaceholder(props.messages, direction, false, props.error);
  return (
    <section className="log-pane" aria-label="MQTT log">
      <div className="log-head">
        <div>
          <h3>
            {props.name} · Slot {props.slot}
          </h3>
          <p className="meta">{props.prefix} · newest first.</p>
        </div>
        <div className="log-tools">
          <DirectionMarks direction={direction} onChange={setDirection} />
          <button type="button" className="log-btn" aria-label="Close log" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </div>
      </div>
      <div className="rows">
        {props.error !== "" ? <p className="warn">{props.error}</p> : null}
        {view.empty !== null ? <p className="meta">{view.empty}</p> : null}
        {view.shown.map((message, index) => {
          const note = objectNote(message.object_id, props.objects);
          return (
            <div key={`${message.received_at}-${message.topic}-${index}`} className="msg">
              <span>{logClock.format(new Date(message.received_at))}</span>
              <span className={message.direction === "out" ? "dir out" : "dir"}>{message.direction}</span>
              <span className="body">
                <span className="topic">{message.topic} </span>
                <b>{message.payload}</b>
              </span>
              {note ? <span className="extra">{note}</span> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}


/**
 * The display name, which can be edited, and the MQTT prefix under it.
 *
 * @param props - The current name and the edit callbacks.
 * @returns The title block.
 */
function ControllerTitle(props: {
  name: string;
  prefix: string;
  board?: number | null;
  firmware?: number | null;
  editing: boolean;
  canRename: boolean;
  onEdit: () => void;
  onCommit: (raw: string) => void;
  onCancel: () => void;
}) {
  return (
    <div>
      {props.editing ? (
        <input
          className="name-field"
          aria-label="Controller name"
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
      ) : props.canRename ? (
        <button type="button" className="name-btn" aria-label={`Rename ${props.name}`} onClick={props.onEdit}>
          {props.name}
        </button>
      ) : (
        <h2>{props.name}</h2>
      )}
      <p className="prefix">
        {props.prefix}
        {revisionText(props.board, props.firmware)}
      </p>
    </div>
  );
}


/**
 * The log icon for one bay.
 *
 * @param props - Which bay, and whether its pane is open.
 * @returns The button.
 */
function LogButton(props: { prefix: string; slot: number; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="log-btn"
      aria-label={`Log for ${props.prefix} slot ${props.slot}`}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      <LogIcon />
    </button>
  );
}


/**
 * Draws the confirmation above the hardware sheet.
 *
 * The sheet is its own layer and it scrolls, so a card inside it stays under
 * the rail. Tests have no document, and the card stays where it was created.
 *
 * @param card - The confirmation card.
 * @returns The card, attached to the document when one exists.
 */
function placeConfirm(card: ReactNode): ReactNode {
  if (typeof document === "undefined") {
    return card;
  }
  return createPortal(card, document.body);
}


const OBJECT_TYPE = {
  sensor: "tank",
  solenoid: "zone",
  pump: "pump",
  controller: "controller",
} as const;

const MODULE_WORD: Record<"sensor" | "solenoid" | "pump", string> = {
  sensor: "Sensor",
  solenoid: "Solenoid",
  pump: "Pump",
};

/**
 * Dropdown that links one discovered channel, or a prefix, to a yard object.
 *
 * @param canEdit - Whether the operator may edit.
 * @param onBind - Saves the whole binding set.
 * @param objects - Yard objects.
 * @param bindings - Current rows.
 * @param target - Hardware this dropdown refers to. A pump uses channel 1.
 * @param labelled - When true, the word Link is shown beside the dropdown.
 * @returns The dropdown, or null when signed out.
 */
function linkControl(
  canEdit: boolean,
  onBind: ((items: BindingItem[]) => void) | undefined,
  objects: SceneObject[],
  bindings: BindingItem[],
  target: Pick<BindingItem, "prefix" | "slot" | "channel" | "kind">,
  labelled: boolean,
): ReactNode {
  if (!canEdit || onBind === undefined) {
    return null;
  }
  if (target.kind !== "controller" && target.kind !== "pump" && target.channel === null) {
    return null;
  }
  const hardware = target.kind === "pump" ? { ...target, channel: 1 } : target;
  const choices = objects.filter((object) => object.type === OBJECT_TYPE[hardware.kind]);
  const current = linkedObject(bindings, hardware);
  const label =
    hardware.kind === "controller"
      ? `Link controller ${hardware.prefix}`
      : `Link ${hardware.kind} ${hardware.channel ?? ""}`.trim();
  return (
    <label className="link">
      {labelled ? "Link" : null}
      <select
        aria-label={label}
        value={current}
        onChange={(event) => onBind(assignHardware(bindings, event.target.value, hardware))}
      >
        <option value="">Not linked</option>
        {choices.map((object) => (
          <option key={object.id} value={object.id}>
            {object.name}
          </option>
        ))}
      </select>
    </label>
  );
}


/**
 * Whether a stored link names a different module than the one online now.
 *
 * @param slot - Slot line for this channel.
 * @param bindings - Current rows.
 * @param channel - Reported channel.
 * @returns True when the slot is online as another kind.
 */
function bindingConflict(slot: SlotView, bindings: BindingItem[], channel: ReportedChannel): boolean {
  if (slot.state !== "online" || slot.kind === null) {
    return false;
  }
  const hardware =
    channel.kind === "pump"
      ? { prefix: channel.prefix, slot: channel.slot, channel: 1, kind: channel.kind }
      : { prefix: channel.prefix, slot: channel.slot, channel: channel.channel, kind: channel.kind };
  const linked = linkedObject(bindings, hardware);
  if (linked === "") {
    return false;
  }
  return slot.kind !== MODULE_WORD[channel.kind];
}


/**
 * Object currently linked to one piece of hardware.
 *
 * @param bindings - Current rows.
 * @param target - Hardware identity.
 * @returns The object id, or an empty string.
 */
function linkedObject(
  bindings: BindingItem[],
  target: Pick<BindingItem, "prefix" | "slot" | "channel" | "kind">,
): string {
  const found = bindings.find((item) => {
    if (item.kind !== target.kind || item.prefix !== target.prefix) {
      return false;
    }
    if (target.kind === "controller") {
      return true;
    }
    return item.slot === target.slot && item.channel === target.channel;
  });
  return found?.object_id ?? "";
}


/**
 * Display name for a prefix. An older snapshot uses the prefix itself.
 *
 * @param snapshot - Live document.
 * @param prefix - Controller topic prefix.
 * @returns The display name.
 */
function controllerName(snapshot: WatchSnapshot, prefix: string): string {
  const found = snapshot.controllers?.find((item) => item.prefix === prefix);
  return found?.name || prefix;
}

/**
 * Board and firmware revisions for one controller, when both are known.
 *
 * @param snapshot - The watch snapshot.
 * @param prefix - Controller topic prefix.
 * @returns The revisions, or null when the identity has not arrived.
 */
function controllerRevision(
  snapshot: WatchSnapshot,
  prefix: string,
): { board: number; firmware: number } | null {
  const found = snapshot.controllers?.find((item) => item.prefix === prefix);
  if (found?.board == null || found.firmware == null) {
    return null;
  }
  return { board: found.board, firmware: found.firmware };
}

/**
 * Formats a board and firmware pair for a heading.
 *
 * @param board - Board revision. Missing hides the suffix.
 * @param firmware - Firmware revision. Missing hides the suffix.
 * @returns ` · board N · firmware N`, or an empty string.
 */
function revisionText(board: number | null | undefined, firmware: number | null | undefined): string {
  if (board == null || firmware == null) {
    return "";
  }
  return ` · board ${board} · firmware ${firmware}`;
}


/**
 * Title of an installed module. Online drops the word Online.
 *
 * @param slot - One slot from the snapshot.
 * @returns The kind, or the state label.
 */
function moduleTitle(slot: SlotView): string {
  if (slot.state === "online") {
    return slot.kind ?? "Online";
  }
  return slotLabel(slot);
}


/**
 * Whether this bay sits in the empty pane.
 *
 * @param slot - One slot from the snapshot.
 * @returns True for empty and unseen.
 */
function isSpare(slot: SlotView): boolean {
  return slot.state === "empty" || slot.state === "unseen";
}


/**
 * Slots in bay order.
 *
 * @param slots - Slots for one controller.
 * @returns The same slots, lowest number first.
 */
function bySlot(slots: SlotView[]): SlotView[] {
  return [...slots].sort((left, right) => left.slot - right.slot);
}


/**
 * Whether the open pane is this bay.
 *
 * @param open - The bay whose log is open.
 * @param prefix - Controller topic prefix.
 * @param slot - Bay number.
 * @returns True when they are the same bay.
 */
function logIs(open: { prefix: string; slot: number } | null, prefix: string, slot: number): boolean {
  return open !== null && open.prefix === prefix && open.slot === slot;
}


/**
 * Open this bay's log, or close it when it is already open.
 *
 * @param open - The bay whose log is open.
 * @param prefix - Controller topic prefix.
 * @param slot - Bay number.
 * @param onOpen - Opens a bay.
 * @param onClose - Closes the pane.
 */
function toggleLog(
  open: { prefix: string; slot: number } | null,
  prefix: string,
  slot: number,
  onOpen: ((prefix: string, slot: number) => void) | undefined,
  onClose: (() => void) | undefined,
): void {
  if (logIs(open, prefix, slot)) {
    onClose?.();
    return;
  }
  onOpen?.(prefix, slot);
}


/**
 * Wanted text for a pump or solenoid channel.
 *
 * @param wanted - Stored desired bit, when one exists.
 * @returns `wanted on, held`, or an empty string.
 */
function wantedText(wanted: { on: boolean; manual_hold: boolean } | undefined): string {
  if (wanted === undefined) {
    return "";
  }
  return `wanted ${wanted.on ? "on" : "off"}${wanted.manual_hold ? ", held" : ""}`;
}


/**
 * Yard object named on a log line.
 *
 * @param objectId - Object stored with the message, or null.
 * @param objects - Current yard objects.
 * @returns The object's name, or an empty string.
 */
function objectNote(objectId: string | null, objects: SceneObject[]): string {
  if (objectId === null || objectId === "") {
    return "";
  }
  return objects.find((object) => object.id === objectId)?.name ?? "";
}


/** Plus mark for the add button. @returns The icon. */
function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}


/** Document mark for the log button. @returns The icon. */
function LogIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4.2 2.4h5.1L12.6 5.6V13.6H4.2V2.4Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M9.1 2.6V5.6h3.2" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M6.1 8.2h4.4M6.1 10.6h4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}


/** Close mark for the log pane. @returns The icon. */
function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
