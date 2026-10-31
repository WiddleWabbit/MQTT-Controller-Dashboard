import type { DesiredBit, ReportedChannel } from "../live/types";
import { LINK_CORNER, routeBetween, type Footprint, type PlanPoint } from "./route";
import type { BindingItem } from "./types";

/** Phases that are still watering. Idle and anything else draw no run line. */
const ACTIVE = new Set(["starting", "running", "stopping"]);

/** How a line is painted. */
export type LinkTone = "grey" | "blue" | "yellow";

/** One pair to draw, before a path is found. */
export interface YardLink {
  fromId: string;
  toId: string;
  tone: LinkTone;
  pulse: boolean;
}

/** One line that has a path. */
export interface DrawnLink {
  samples: PlanPoint[];
  tone: LinkTone;
  pulse: boolean;
}

/**
 * One schedule the yard can read.
 *
 * The wire uses `zone_ids` and `pump_id`. A caller may pass camelCase.
 */
export interface LinkSchedule {
  zoneIds?: readonly string[];
  zone_ids?: readonly string[];
  pumpId?: string;
  pump_id?: string;
  phase: string;
}

/** Everything the yard needs to choose lines. */
export interface LinkInput {
  blocks: readonly { id: string; type: string }[];
  schedules: readonly LinkSchedule[];
  bindings: readonly BindingItem[];
  reported: readonly ReportedChannel[];
  desired: readonly DesiredBit[];
  focusId: string | null;
}

/**
 * Choose the lines for the current yard.
 *
 * A starting, running, or stopping schedule draws one line from each of
 * its zones to its pump. Selecting a tank, zone, pump, or controller adds
 * the grey lines for what that block is linked to. A schedule links a zone
 * and its pump. A hardware binding links a block to the controller on that
 * prefix. A pump that has reported `on` and should be on pulses blue. A
 * pump that has reported `on` and should be off pulses yellow. Until the
 * report is `on`, a running line stays flat blue. A live colour wins when
 * the same pair is also selected. A pair with no block of the right type
 * is skipped.
 *
 * @param input - Blocks, schedules, bindings, and the live pump rows.
 * @returns One link per pair. The stronger colour is kept when a pair is named twice.
 */
export function yardLinks(input: LinkInput): YardLink[] {
  const links = new Map<string, YardLink>();
  const pumps = new Map<string, { reportedOn: boolean; desiredOn: boolean }>();
  for (const schedule of input.schedules) {
    if (!ACTIVE.has(schedule.phase)) {
      continue;
    }
    const pumpId = pumpOf(schedule);
    if (!hasType(input.blocks, pumpId, "pump")) {
      continue;
    }
    const tone = runTone(pumpFlags(input, pumps, pumpId));
    for (const zoneId of unique(zonesOf(schedule))) {
      if (zoneId === pumpId || !hasType(input.blocks, zoneId, "zone")) {
        continue;
      }
      put(links, zoneId, pumpId, tone.tone, tone.pulse);
    }
  }
  addFocus(input, links, pumps);
  return [...links.values()];
}

/**
 * Choose the lines and drop any pair that cannot be routed.
 *
 * @param input - Blocks, schedules, bindings, and the live pump rows.
 * @param footprints - Ground rectangles, including blocks that are only obstacles.
 * @returns One drawn line per pair that has a path.
 */
export function drawYardLinks(input: LinkInput, footprints: readonly Footprint[]): DrawnLink[] {
  const drawn: DrawnLink[] = [];
  for (const link of yardLinks(input)) {
    const route = routeBetween(link.fromId, link.toId, footprints, LINK_CORNER);
    if (route === null) {
      continue;
    }
    drawn.push({ samples: route.samples, tone: link.tone, pulse: link.pulse });
  }
  return drawn;
}

/**
 * Add the grey lines for the focused block.
 *
 * A plant or a decor block adds none. A controller line stays grey.
 * A zone-to-pump line uses the pump's live colour when that pump is on
 * and should be off, so a stuck pump is visible on the pair being inspected.
 *
 * @param input - The yard.
 * @param links - Pairs already chosen.
 * @param pumps - Cached pump reports.
 */
function addFocus(
  input: LinkInput,
  links: Map<string, YardLink>,
  pumps: Map<string, { reportedOn: boolean; desiredOn: boolean }>,
): void {
  if (input.focusId === null) {
    return;
  }
  const focused = input.blocks.find((block) => block.id === input.focusId);
  if (focused === undefined || focused.type === "plant" || focused.type === "decor") {
    return;
  }
  if (focused.type === "controller") {
    addControllerFan(input, links, focused.id);
    return;
  }
  if (focused.type === "zone") {
    for (const schedule of input.schedules) {
      if (!zonesOf(schedule).includes(focused.id)) {
        continue;
      }
      const pumpId = pumpOf(schedule);
      if (pumpId === focused.id || !hasType(input.blocks, pumpId, "pump")) {
        continue;
      }
      const tone = inspectTone(pumpFlags(input, pumps, pumpId));
      put(links, focused.id, pumpId, tone.tone, tone.pulse);
    }
  }
  if (focused.type === "pump") {
    const tone = inspectTone(pumpFlags(input, pumps, focused.id));
    for (const schedule of input.schedules) {
      if (pumpOf(schedule) !== focused.id) {
        continue;
      }
      for (const zoneId of unique(zonesOf(schedule))) {
        if (zoneId === focused.id || !hasType(input.blocks, zoneId, "zone")) {
          continue;
        }
        put(links, zoneId, focused.id, tone.tone, tone.pulse);
      }
    }
  }
  addControllerLink(input, links, focused.id);
}

/**
 * Draw a grey line to every other block bound to this controller's prefix.
 *
 * @param input - The yard.
 * @param links - Pairs already chosen.
 * @param controllerId - Focused controller.
 */
function addControllerFan(input: LinkInput, links: Map<string, YardLink>, controllerId: string): void {
  const controller = input.bindings.find((item) => item.object_id === controllerId && item.kind === "controller");
  if (controller === undefined) {
    return;
  }
  for (const block of input.blocks) {
    if (block.id === controllerId) {
      continue;
    }
    const bound = input.bindings.some((item) => item.object_id === block.id && item.prefix === controller.prefix);
    if (bound) {
      put(links, block.id, controllerId, "grey", false);
    }
  }
}

/**
 * Draw a grey line from a block to the controller on its prefix.
 *
 * @param input - The yard.
 * @param links - Pairs already chosen.
 * @param objectId - Focused block.
 */
function addControllerLink(input: LinkInput, links: Map<string, YardLink>, objectId: string): void {
  const row = input.bindings.find((item) => item.object_id === objectId);
  if (row === undefined) {
    return;
  }
  for (const block of input.blocks) {
    if (block.id === objectId || block.type !== "controller") {
      continue;
    }
    const controller = input.bindings.find(
      (item) => item.object_id === block.id && item.kind === "controller" && item.prefix === row.prefix,
    );
    if (controller !== undefined) {
      put(links, objectId, block.id, "grey", false);
    }
  }
}

/**
 * Keep a pair, upgrading it when the new colour is stronger.
 *
 * The first writer chooses the ends. A schedule writes the zone first.
 * A controller link writes the other block first. Yellow outranks a
 * pulsing blue line, which outranks a flat blue line, which outranks grey.
 *
 * @param links - Pairs so far.
 * @param fromId - First end.
 * @param toId - Second end.
 * @param tone - Colour to apply.
 * @param pulse - Whether the line pulses.
 */
function put(links: Map<string, YardLink>, fromId: string, toId: string, tone: LinkTone, pulse: boolean): void {
  if (fromId === "" || toId === "" || fromId === toId) {
    return;
  }
  const key = fromId < toId ? `${fromId}|${toId}` : `${toId}|${fromId}`;
  const existing = links.get(key);
  if (existing === undefined) {
    links.set(key, { fromId, toId, tone, pulse });
    return;
  }
  if (rank(tone, pulse) > rank(existing.tone, existing.pulse)) {
    links.set(key, { fromId: existing.fromId, toId: existing.toId, tone, pulse });
  }
}

/**
 * Rank a colour so a live line replaces a selection line.
 *
 * @param tone - Line colour.
 * @param pulse - Whether it pulses.
 * @returns A higher number for the colour that should win.
 */
function rank(tone: LinkTone, pulse: boolean): number {
  if (tone === "yellow") {
    return 4;
  }
  if (tone === "blue" && pulse) {
    return 3;
  }
  if (tone === "blue") {
    return 2;
  }
  return 1;
}

/**
 * Colour of a schedule that is still watering.
 *
 * @param flags - Whether the pump reports on, and whether it should be on.
 * @returns Blue, pulsing only when the pump is confirmed and wanted.
 */
function runTone(flags: { reportedOn: boolean; desiredOn: boolean }): { tone: LinkTone; pulse: boolean } {
  if (flags.reportedOn && !flags.desiredOn) {
    return { tone: "yellow", pulse: true };
  }
  if (flags.reportedOn && flags.desiredOn) {
    return { tone: "blue", pulse: true };
  }
  return { tone: "blue", pulse: false };
}

/**
 * Colour of a pair shown because a block is selected.
 *
 * Grey, unless the pump is on and should be off.
 *
 * @param flags - Whether the pump reports on, and whether it should be on.
 * @returns Grey, or a pulsing yellow line.
 */
function inspectTone(flags: { reportedOn: boolean; desiredOn: boolean }): { tone: LinkTone; pulse: boolean } {
  if (flags.reportedOn && !flags.desiredOn) {
    return { tone: "yellow", pulse: true };
  }
  return { tone: "grey", pulse: false };
}

/**
 * Read a pump the way the yard reads a running pump.
 *
 * The channel is ignored. The first matching row wins. An unbound pump
 * is neither reported on nor wanted on.
 *
 * @param input - The yard.
 * @param cache - Reports already read.
 * @param pumpId - Pump block.
 * @returns The two flags.
 */
function pumpFlags(
  input: LinkInput,
  cache: Map<string, { reportedOn: boolean; desiredOn: boolean }>,
  pumpId: string,
): { reportedOn: boolean; desiredOn: boolean } {
  const cached = cache.get(pumpId);
  if (cached !== undefined) {
    return cached;
  }
  const binding = input.bindings.find((item) => item.object_id === pumpId && item.kind === "pump");
  if (binding === undefined || binding.slot === null) {
    const absent = { reportedOn: false, desiredOn: false };
    cache.set(pumpId, absent);
    return absent;
  }
  const reported = input.reported.find(
    (item) => item.prefix === binding.prefix && item.slot === binding.slot && item.kind === "pump",
  );
  const desired = input.desired.find(
    (item) => item.prefix === binding.prefix && item.slot === binding.slot && item.kind === "pump",
  );
  const flags = { reportedOn: reported?.payload === "on", desiredOn: desired?.on === true };
  cache.set(pumpId, flags);
  return flags;
}

/**
 * Zone ids on a schedule.
 *
 * @param schedule - Wire row or camelCase row.
 * @returns The zone ids. Empty when neither field is set.
 */
function zonesOf(schedule: LinkSchedule): readonly string[] {
  return schedule.zoneIds ?? schedule.zone_ids ?? [];
}

/**
 * Pump id on a schedule.
 *
 * @param schedule - Wire row or camelCase row.
 * @returns The pump id, or an empty string.
 */
function pumpOf(schedule: LinkSchedule): string {
  return schedule.pumpId ?? schedule.pump_id ?? "";
}

/**
 * Report whether a block of that type exists.
 *
 * @param blocks - Yard blocks.
 * @param id - Block id.
 * @param type - Expected type.
 * @returns True when that block is present.
 */
function hasType(blocks: readonly { id: string; type: string }[], id: string, type: string): boolean {
  return blocks.some((block) => block.id === id && block.type === type);
}

/**
 * Drop repeated ids, keeping the first.
 *
 * @param ids - Ids that may repeat.
 * @returns The ids once each.
 */
function unique(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push(id);
  }
  return out;
}
