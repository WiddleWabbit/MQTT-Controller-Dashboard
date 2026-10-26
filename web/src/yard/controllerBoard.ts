import { slotLabel } from "../live/applySnapshot";
import type { ReportedChannel, SlotView } from "../live/types";
import type { BindingItem, SceneObject } from "./types";

/** Address warning, the same sentence as the Hardware page. */
export const ADDRESS_NOTE = "Address does not match this slot.";

/** Unconfirmed solenoid count, the same sentence as the Hardware page. */
export const CUTOFF_NOTE =
  "This slot cannot be commanded yet. Its output count is not confirmed, so the 15-minute cutoff is not protecting it.";

/** One yard object sitting on a bay. */
export interface BoardLink {
  /** Name, plus the reported payload for a pump or solenoid. */
  text: string;
  /** True when that channel's report is older than the stale window. */
  stale: boolean;
}

/** One motherboard bay, slot 1 through 4. */
export interface BoardBay {
  slot: number;
  /** Module and address, or Empty, Unseen, or the state label. */
  title: string;
  /** True for an empty or unseen bay. */
  quiet: boolean;
  links: BoardLink[];
  notes: string[];
}

/** The summary line and the four bays. */
export interface ControllerBoardView {
  summary: string;
  bays: BoardBay[];
}

/** Inputs for one controller's bay list. */
export interface ControllerBoardInput {
  /** Topic prefix of the linked controller. */
  prefix: string;
  slots: SlotView[];
  objects: SceneObject[];
  bindings: BindingItem[];
  reported: ReportedChannel[];
  /** Slots whose solenoid count is not confirmed. */
  cutoffs: { prefix: string; slot: number }[];
}

const _QUIET = new Set(["empty", "unseen"]);

/**
 * Summary and four bays for one controller, in slot order.
 *
 * A slot the snapshot has not listed is unseen. Empty and unseen stay in
 * place. A sensor line is the yard name. A pump or solenoid line appends
 * the reported payload. A missing yard object is left off the bay.
 *
 * @param input - The prefix and the live rows that describe it.
 * @returns The summary sentence and slots 1 through 4.
 */
export function controllerBoard(input: ControllerBoardInput): ControllerBoardView {
  const bySlot = new Map<number, SlotView>();
  for (const slot of input.slots) {
    if (slot.prefix === input.prefix && slot.slot >= 1 && slot.slot <= 4) {
      bySlot.set(slot.slot, slot);
    }
  }
  const rows = [1, 2, 3, 4].map((number) => bayFor(number, bySlot.get(number), input));
  return {
    summary: summaryFor(rows.map((bay) => bay.state)),
    bays: rows.map((bay) => ({
      slot: bay.slot,
      title: bay.title,
      quiet: bay.quiet,
      links: bay.links,
      notes: bay.notes,
    })),
  };
}

/**
 * Count the four states into one sentence.
 *
 * @param states - One state word per bay, slot order.
 * @returns The sentence under the prefix.
 */
function summaryFor(states: string[]): string {
  const counts = new Map<string, number>();
  for (const state of states) {
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const online = counts.get("online") ?? 0;
  const fault = counts.get("fault") ?? 0;
  const empty = counts.get("empty") ?? 0;
  const others = [...counts.keys()].filter(
    (state) => state !== "online" && state !== "empty" && state !== "unseen" && state !== "fault",
  );
  if (online === 0 && fault === 0 && others.length === 0) {
    if (empty === 0) {
      return "Nothing heard yet.";
    }
    return "No modules online.";
  }
  const parts: string[] = [];
  if (online > 0) {
    parts.push(`${online} online`);
  }
  if (empty > 0) {
    parts.push(`${empty} empty`);
  }
  const unseen = counts.get("unseen") ?? 0;
  if (unseen > 0) {
    parts.push(`${unseen} unseen`);
  }
  if (fault > 0) {
    parts.push(`${fault} fault`);
  }
  for (const state of others.sort()) {
    parts.push(`${counts.get(state)} ${state}`);
  }
  return parts.join(" · ");
}

/**
 * One bay, including the state word used by the summary.
 *
 * @param number - Slot number, 1 through 4.
 * @param slot - The snapshot row, or undefined when that bay is unseen.
 * @param input - Links and warnings for the controller.
 * @returns The bay and its state word.
 */
function bayFor(
  number: number,
  slot: SlotView | undefined,
  input: ControllerBoardInput,
): BoardBay & { state: string } {
  const state = slot?.state ?? "unseen";
  const titled = titleFor(slot);
  const notes: string[] = [];
  if (slot?.address_warning === true) {
    notes.push(ADDRESS_NOTE);
  }
  if (input.cutoffs.some((item) => item.prefix === input.prefix && item.slot === number)) {
    notes.push(CUTOFF_NOTE);
  }
  return {
    slot: number,
    title: titled,
    quiet: _QUIET.has(state),
    links: linksFor(number, input),
    notes,
    state,
  };
}

/**
 * Title for one bay.
 *
 * @param slot - Snapshot row. Undefined is unseen.
 * @returns The heading, without the slot number.
 */
function titleFor(slot: SlotView | undefined): string {
  if (slot === undefined || slot.state === "unseen") {
    return "Unseen";
  }
  if (slot.state === "empty") {
    return "Empty";
  }
  const name = slot.state === "online" ? (slot.kind ?? "Online") : slotLabel(slot);
  if (slot.address) {
    return `${name} · ${slot.address}`;
  }
  return name;
}

/**
 * Yard objects linked to one bay, lowest channel first.
 *
 * @param number - Slot number.
 * @param input - Bindings, objects, and reported channels.
 * @returns The lines under that bay. A sensor does not append its raw reading.
 */
function linksFor(number: number, input: ControllerBoardInput): BoardLink[] {
  const rows = input.bindings
    .filter(
      (binding) =>
        binding.prefix === input.prefix &&
        binding.slot === number &&
        (binding.kind === "sensor" || binding.kind === "solenoid" || binding.kind === "pump"),
    )
    .flatMap((binding) => {
      const object = input.objects.find((item) => item.id === binding.object_id);
      if (object === undefined) {
        return [];
      }
      const reported = input.reported.find((channel) => sameChannel(binding, channel));
      const payload = binding.kind === "sensor" ? "" : (reported?.payload ?? "");
      const text = payload === "" ? object.name : `${object.name} · ${payload}`;
      return [{ channel: binding.channel ?? 1, text, stale: reported?.stale === true }];
    });
  rows.sort((left, right) => left.channel - right.channel || left.text.localeCompare(right.text));
  return rows.map((row) => ({ text: row.text, stale: row.stale }));
}

/**
 * Whether a reported channel is the one a binding names.
 *
 * A pump binding uses channel 1. The pump report has no channel.
 *
 * @param binding - One yard link.
 * @param channel - One reported channel.
 * @returns True when they are the same output.
 */
function sameChannel(binding: BindingItem, channel: ReportedChannel): boolean {
  if (channel.prefix !== binding.prefix || channel.slot !== binding.slot || channel.kind !== binding.kind) {
    return false;
  }
  if (binding.kind === "pump") {
    return true;
  }
  return channel.channel === binding.channel;
}
