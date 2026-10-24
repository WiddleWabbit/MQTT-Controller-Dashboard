import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { desiredFor } from "./live/commands";
import { deleteBlockedNotice, deleteControllerPrompt, linkedNames } from "./live/controllers";
import {
  channelShowsStale,
  channelTitle,
  slotLabel,
  slotShowsStale,
} from "./live/applySnapshot";
import type { ReportedChannel, SlotView, WatchSnapshot } from "./live/types";
import { assignHardware } from "./yard/poses";
import type { BindingItem, SceneObject } from "./yard/types";

/**
 * Send one command to a zone or a pump.
 *
 * @param path - Command URL.
 * @param body - JSON body. A zone body has no pump field.
 */
export type CommandSender = (path: string, body: { state: string }) => void;

/**
 * Hardware list. On, Off, and Reset live on the zone and pump pages.
 *
 * @param props - Snapshot and, when logged in, the link and delete callbacks.
 * @param props.snapshot - Live slots and channels.
 * @param props.authenticated - When true, linking and Delete are shown.
 * @param props.notice - Short result of the last add or delete.
 * @param props.onAddPrefix - Registers a controller prefix.
 * @param props.onDeletePrefix - Deletes a controller prefix. Absent when signed out.
 * @param props.onNotice - Shows a sentence, including which block is still linked.
 * @param props.objects - Yard objects a channel can be linked to.
 * @param props.bindings - Current links.
 * @param props.onBind - Replaces the binding set. Shown only when signed in.
 * @returns The status layout.
 */
export function StatusPage(props: {
  snapshot: WatchSnapshot | null;
  authenticated?: boolean;
  notice?: string;
  onAddPrefix?: (prefix: string) => void;
  onDeletePrefix?: (prefix: string) => void;
  onNotice?: (text: string) => void;
  objects?: SceneObject[];
  bindings?: BindingItem[];
  onBind?: (items: BindingItem[]) => void;
}) {
  const {
    snapshot,
    authenticated = false,
    notice,
    onAddPrefix,
    onDeletePrefix,
    onNotice,
    objects = [],
    bindings = [],
    onBind,
  } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    if (confirming === null) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConfirming(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);
  if (snapshot === null) {
    return (
      <main className="page">
        <p className="wait">Waiting for the dashboard.</p>
      </main>
    );
  }
  return (
    <main className="page">
      <header className="top">
        <h1>Watering</h1>
        <p className={snapshot.mqtt_connected ? "ok" : "down"}>
          {snapshot.mqtt_connected ? "Broker connected" : "Broker disconnected"}
        </p>
      </header>
      {notice ? <p className="notice">{notice}</p> : null}
      {authenticated && onAddPrefix ? <PrefixForm onAddPrefix={onAddPrefix} /> : null}
      {snapshot.prefixes.length === 0 ? (
        <p className="empty">No controllers are listed in the config file.</p>
      ) : null}
      {snapshot.prefixes.map((prefix) => (
        <section key={prefix} className="controller">
          <div className="controller-head">
            <h2>{prefix}</h2>
            {authenticated && onDeletePrefix ? (
              <button
                type="button"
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
          {linkControl(authenticated, onBind, objects, bindings, {
            prefix,
            slot: null,
            channel: null,
            kind: "controller",
          })}
          {snapshot.slots
            .filter((slot) => slot.prefix === prefix)
            .map((slot) => {
              const cutoff = snapshot.cutoff_unprotected.some(
                (item) => item.prefix === prefix && item.slot === slot.slot,
              );
              return (
              <article key={slot.slot} className="slot">
                <div className="slot-head">
                  <h3>Slot {slot.slot}</h3>
                  <p>{slotLabel(slot)}</p>
                  {slot.address ? <p className="meta">{slot.address}</p> : null}
                </div>
                {slot.address_warning ? (
                  <p className="warn">Address does not match this slot.</p>
                ) : null}
                {slotShowsStale(slot) ? <p className="stale">stale</p> : null}
                {cutoff ? (
                  <p className="warn">
                    This slot cannot be commanded yet. Its output count is not
                    confirmed, so the 15-minute cutoff is not protecting it.
                  </p>
                ) : null}
                <ul>
                  {snapshot.reported
                    .filter((channel) => channel.prefix === prefix && channel.slot === slot.slot)
                    .map((channel) => {
                      const wanted =
                        channel.kind === "sensor"
                          ? undefined
                          : desiredFor(
                              snapshot.desired,
                              prefix,
                              slot.slot,
                              channel.kind,
                              channel.channel,
                            );
                      return (
                        <li key={`${channel.kind}-${channel.channel ?? "pump"}`}>
                          <span>{channelTitle(channel)}</span>
                          <span className="payload">{channel.payload}</span>
                          {wanted ? (
                            <span className="meta">
                              wanted {wanted.on ? "on" : "off"}
                              {wanted.manual_hold ? ", held" : ""}
                            </span>
                          ) : null}
                          {channelShowsStale(channel) ? <span className="stale">stale</span> : null}
                          {linkControl(authenticated, onBind, objects, bindings, {
                            prefix,
                            slot: slot.slot,
                            channel: channel.channel,
                            kind: channel.kind,
                          })}
                          {bindingConflict(slot, bindings, channel) ? (
                            <span className="warn">This link does not match the module in the slot.</span>
                          ) : null}
                        </li>
                      );
                    })}
                </ul>
              </article>
              );
            })}
        </section>
      ))}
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
    <div
      className="confirm-veil"
      onClick={() => props.onCancel()}
    >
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
 * @param authenticated - Whether the operator may edit.
 * @param onBind - Saves the whole binding set.
 * @param objects - Yard objects.
 * @param bindings - Current rows.
 * @param target - Hardware this dropdown refers to. A pump uses channel 1.
 * @returns The dropdown, or null when signed out.
 */
function linkControl(
  authenticated: boolean,
  onBind: ((items: BindingItem[]) => void) | undefined,
  objects: SceneObject[],
  bindings: BindingItem[],
  target: Pick<BindingItem, "prefix" | "slot" | "channel" | "kind">,
): ReactNode {
  if (!authenticated || onBind === undefined) {
    return null;
  }
  if (target.kind !== "controller" && target.kind !== "pump" && target.channel === null) {
    return null;
  }
  const hardware =
    target.kind === "pump" ? { ...target, channel: 1 } : target;
  const choices = objects.filter((object) => object.type === OBJECT_TYPE[hardware.kind]);
  const current = linkedObject(bindings, hardware);
  const label =
    hardware.kind === "controller"
      ? `Link controller ${hardware.prefix}`
      : `Link ${hardware.kind} ${hardware.channel ?? ""}`.trim();
  return (
    <label className="link">
      Link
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
 * Register another controller prefix.
 *
 * @param props - Submit handler.
 * @param props.onAddPrefix - Called with the typed prefix.
 * @returns The small form.
 */
function PrefixForm(props: { onAddPrefix: (prefix: string) => void }) {
  return (
    <form
      className="prefix-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const prefix = String(data.get("prefix") ?? "").trim();
        if (prefix !== "") {
          props.onAddPrefix(prefix);
        }
        event.currentTarget.reset();
      }}
    >
      <label>
        Add controller
        <input name="prefix" placeholder="shed" />
      </label>
      <button type="submit">Add</button>
    </form>
  );
}
