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
 * One block the yard can join.
 *
 * `sourceTankIds` is set on a pump. Other types omit it.
 */
export interface LinkBlock {
  id: string;
  type: string;
  sourceTankIds?: readonly string[];
}

/**
 * One schedule the yard can read.
 *
 * The wire uses `zone_ids` and `pump_id`. A caller may pass camelCase.
 */
export interface LinkSchedule {
  id?: string;
  zoneIds?: readonly string[];
  zone_ids?: readonly string[];
  pumpId?: string;
  pump_id?: string;
  phase: string;
}

/** Whether one device is reporting on, and whether it should be on. */
interface DeviceFlags {
  reportedOn: boolean;
  desiredOn: boolean;
}

/** Everything the yard needs to choose lines. */
export interface LinkInput {
  blocks: readonly LinkBlock[];
  schedules: readonly LinkSchedule[];
  bindings: readonly BindingItem[];
  reported: readonly ReportedChannel[];
  desired: readonly DesiredBit[];
  focusId: string | null;
  /** Schedule chosen on the Schedules page or in the summary. Null draws only active runs. */
  focusScheduleId?: string | null;
}

const GREY = { tone: "grey" as const, pulse: false };

/**
 * Choose the lines for the current yard.
 *
 * An active schedule draws its lines with no selection. So does the
 * schedule open on the Schedules page, and a run chosen in the bottom
 * summary. Each of those draws a line from the pump to each of its zones
 * and to each source tank, plus a line from each of those blocks to the
 * controller it is bound to.
 * Selecting a tank, zone, or pump draws the controller line. Selecting a
 * pump also draws its source tanks. Selecting a controller draws every
 * block bound to that prefix. A zone line follows that solenoid. A tank
 * line follows the pump. Controller lines and selection lines stay grey.
 * A live colour wins when the same pair is also selected. A pair with no
 * block of the right type is skipped.
 *
 * @param input - Blocks, schedules, bindings, and the live rows.
 * @returns One link per pair. The stronger colour is kept when a pair is named twice.
 */
export function yardLinks(input: LinkInput): YardLink[] {
  const links = new Map<string, YardLink>();
  const cache = new Map<string, DeviceFlags>();
  const openId = input.focusScheduleId ?? null;
  for (const schedule of input.schedules) {
    const live = ACTIVE.has(schedule.phase);
    const selected = openId !== null && schedule.id === openId;
    if (!live && !selected) {
      continue;
    }
    addSchedule(input, links, cache, schedule, live);
  }
  addFocus(input, links);
  return [...links.values()];
}

/**
 * Choose the lines and drop any pair that cannot be routed.
 *
 * @param input - Blocks, schedules, bindings, and the live rows.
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
 * Draw one schedule's zones, pump, source tanks, and controllers.
 *
 * A live run colours the water lines. An idle run that is only open
 * draws those same pairs in grey.
 *
 * @param input - The yard.
 * @param links - Pairs already chosen.
 * @param cache - Device reports already read.
 * @param schedule - The run being drawn.
 * @param live - True while the run is starting, running, or stopping.
 */
function addSchedule(
  input: LinkInput,
  links: Map<string, YardLink>,
  cache: Map<string, DeviceFlags>,
  schedule: LinkSchedule,
  live: boolean,
): void {
  const pumpId = pumpOf(schedule);
  if (!hasType(input.blocks, pumpId, "pump")) {
    return;
  }
  const zones = unique(zonesOf(schedule)).filter(
    (zoneId) => zoneId !== pumpId && hasType(input.blocks, zoneId, "zone"),
  );
  const tanks = sourceTanks(input.blocks, pumpId);
  const pumpTone = live ? deviceTone(pumpFlags(input, cache, pumpId)) : GREY;
  for (const tankId of tanks) {
    put(links, tankId, pumpId, pumpTone.tone, pumpTone.pulse);
  }
  for (const zoneId of zones) {
    const tone = live ? deviceTone(solenoidFlags(input, cache, zoneId)) : GREY;
    put(links, zoneId, pumpId, tone.tone, tone.pulse);
  }
  for (const objectId of unique([pumpId, ...tanks, ...zones])) {
    addControllerLink(input, links, objectId);
  }
}

/**
 * Add the grey lines for the focused block.
 *
 * A plant, a decor block, or a building adds none. A tank or a zone draws its
 * controller. A pump draws its controller and each source tank.
 *
 * @param input - The yard.
 * @param links - Pairs already chosen.
 */
function addFocus(input: LinkInput, links: Map<string, YardLink>): void {
  if (input.focusId === null) {
    return;
  }
  const focused = input.blocks.find((block) => block.id === input.focusId);
  if (focused === undefined || focused.type === "plant" || focused.type === "decor" || focused.type === "building") {
    return;
  }
  if (focused.type === "controller") {
    addControllerFan(input, links, focused.id);
    return;
  }
  addControllerLink(input, links, focused.id);
  if (focused.type !== "pump") {
    return;
  }
  for (const tankId of sourceTanks(input.blocks, focused.id)) {
    put(links, tankId, focused.id, "grey", false);
  }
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
 * @param objectId - Block that may be bound.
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
 * Tank ids stored on a pump that are still tanks in the yard.
 *
 * @param blocks - Yard blocks.
 * @param pumpId - Pump block.
 * @returns The tank ids once each. Empty when the pump lists none.
 */
function sourceTanks(blocks: readonly LinkBlock[], pumpId: string): string[] {
  const pump = blocks.find((block) => block.id === pumpId && block.type === "pump");
  return unique(pump?.sourceTankIds ?? []).filter((id) => id !== pumpId && hasType(blocks, id, "tank"));
}

/**
 * Keep a pair, upgrading it when the new colour is stronger.
 *
 * The first writer chooses the ends. A schedule writes the other block
 * first and the pump second. A controller link writes the other block
 * first. Pulsing yellow outranks flat yellow, which outranks pulsing
 * blue, which outranks flat blue, which outranks grey.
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
  if (tone === "yellow" && pulse) {
    return 5;
  }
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
 * Colour of one device on a live schedule.
 *
 * Wanted and reported on pulses blue. Wanted on and reported off is flat
 * yellow. Reported on when it should be off pulses yellow. Both off is grey.
 *
 * @param flags - Whether the device reports on, and whether it should be on.
 * @returns The line colour.
 */
function deviceTone(flags: DeviceFlags): { tone: LinkTone; pulse: boolean } {
  if (flags.reportedOn && flags.desiredOn) {
    return { tone: "blue", pulse: true };
  }
  if (flags.desiredOn) {
    return { tone: "yellow", pulse: false };
  }
  if (flags.reportedOn) {
    return { tone: "yellow", pulse: true };
  }
  return GREY;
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
function pumpFlags(input: LinkInput, cache: Map<string, DeviceFlags>, pumpId: string): DeviceFlags {
  const key = `pump:${pumpId}`;
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const binding = input.bindings.find((item) => item.object_id === pumpId && item.kind === "pump");
  if (binding === undefined || binding.slot === null) {
    const absent = { reportedOn: false, desiredOn: false };
    cache.set(key, absent);
    return absent;
  }
  const reported = input.reported.find(
    (item) => item.prefix === binding.prefix && item.slot === binding.slot && item.kind === "pump",
  );
  const desired = input.desired.find(
    (item) => item.prefix === binding.prefix && item.slot === binding.slot && item.kind === "pump",
  );
  const flags = { reportedOn: reported?.payload === "on", desiredOn: desired?.on === true };
  cache.set(key, flags);
  return flags;
}

/**
 * Read a zone's solenoid.
 *
 * The first matching row wins. An unbound zone is neither reported on
 * nor wanted on.
 *
 * @param input - The yard.
 * @param cache - Reports already read.
 * @param zoneId - Zone block.
 * @returns The two flags.
 */
function solenoidFlags(input: LinkInput, cache: Map<string, DeviceFlags>, zoneId: string): DeviceFlags {
  const key = `solenoid:${zoneId}`;
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const binding = input.bindings.find((item) => item.object_id === zoneId && item.kind === "solenoid");
  if (binding === undefined || binding.slot === null || binding.channel === null) {
    const absent = { reportedOn: false, desiredOn: false };
    cache.set(key, absent);
    return absent;
  }
  const reported = input.reported.find(
    (item) =>
      item.prefix === binding.prefix &&
      item.slot === binding.slot &&
      item.kind === "solenoid" &&
      item.channel === binding.channel,
  );
  const desired = input.desired.find(
    (item) =>
      item.prefix === binding.prefix &&
      item.slot === binding.slot &&
      item.kind === "solenoid" &&
      item.channel === binding.channel,
  );
  const flags = { reportedOn: reported?.payload === "on", desiredOn: desired?.on === true };
  cache.set(key, flags);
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
function hasType(blocks: readonly LinkBlock[], id: string, type: string): boolean {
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
