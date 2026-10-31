import type { ReportedChannel } from "../live/types";
import { isFinishedShape } from "../yard/body";
import type { BlockShape, ColourToken, Facing, GridPoint, ObjectType, RoofKind, SceneObject } from "../yard/types";

/** One discovered channel or controller prefix the editor can offer. */
export interface HardwareChoice {
  prefix: string;
  slot: number | null;
  channel: number | null;
  kind: "sensor" | "solenoid" | "pump" | "controller";
  label: string;
}

const NEXT_FACING: Record<Facing, Facing> = {
  0: 90,
  90: 180,
  180: 270,
  270: 0,
};

const PREVIOUS_FACING: Record<Facing, Facing> = {
  0: 270,
  90: 0,
  180: 90,
  270: 180,
};

const DEFAULTS: Record<ObjectType, { name: string; size: GridPoint; colour: ColourToken }> = {
  decor: { name: "Decor", size: { x: 4, y: 1, z: 2 }, colour: "soil" },
  plant: { name: "Plant", size: { x: 1, y: 2, z: 1 }, colour: "green" },
  tank: { name: "Tank", size: { x: 3, y: 3, z: 3 }, colour: "blue" },
  pump: { name: "Pump", size: { x: 2, y: 2, z: 2 }, colour: "amber" },
  zone: { name: "Zone", size: { x: 4, y: 1, z: 4 }, colour: "green" },
  controller: { name: "Controller", size: { x: 2, y: 1, z: 2 }, colour: "slate" },
  building: { name: "Building", size: { x: 8, y: 4, z: 6 }, colour: "slate" },
};

/**
 * Round one grid component the way Python 3 rounds.
 *
 * Halves go to the even integer, so a drag and the layout save agree.
 *
 * @param value - Finite world or form number.
 * @returns The integer grid component.
 */
export function snapComponent(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("bad number");
  }
  const truncated = Math.trunc(value);
  const fraction = Math.abs(value - truncated);
  if (fraction < 0.5 || (fraction === 0.5 && truncated % 2 === 0)) {
    return truncated;
  }
  return truncated + Math.sign(value);
}

/**
 * Snap a point onto the integer grid.
 *
 * @param point - World or form point.
 * @returns Integer components. Y is unchanged apart from the snap.
 */
export function snapPoint(point: GridPoint): GridPoint {
  return {
    x: snapComponent(point.x),
    y: snapComponent(point.y),
    z: snapComponent(point.z),
  };
}

/**
 * Move a block by a ground-plane drag.
 *
 * The position is the minimum corner. Y stays. The delta is snapped with
 * the same half-to-even rule as the server.
 *
 * @param start - Position when the pointer went down.
 * @param startHit - Ground point under the pointer then.
 * @param hit - Ground point under the pointer now.
 * @returns The next minimum corner.
 */
export function dragPosition(
  start: GridPoint,
  startHit: { x: number; z: number },
  hit: { x: number; z: number },
): GridPoint {
  return {
    x: snapComponent(start.x + (hit.x - startHit.x)),
    y: start.y,
    z: snapComponent(start.z + (hit.z - startHit.z)),
  };
}

/**
 * Set one component of the minimum corner.
 *
 * @param object - Block being edited.
 * @param axis - `x`, `y`, or `z`.
 * @param value - Requested component before the grid snap.
 * @returns A copy with that component snapped. A non-finite value
 *   returns the same block.
 */
export function setPosition(object: SceneObject, axis: "x" | "y" | "z", value: number): SceneObject {
  if (!Number.isFinite(value)) {
    return object;
  }
  return {
    ...object,
    position: { ...object.position, [axis]: snapComponent(value) },
  };
}

/**
 * Set one edge length.
 *
 * @param object - Block being edited.
 * @param axis - `x`, `y`, or `z`.
 * @param length - Requested length before snap and clamp.
 * @returns A copy whose edge is an integer from 1 to 64. A non-finite
 *   length leaves the block unchanged.
 */
export function resizeAxis(object: SceneObject, axis: "x" | "y" | "z", length: number): SceneObject {
  if (!Number.isFinite(length)) {
    return object;
  }
  const snapped = Math.min(64, Math.max(1, snapComponent(length)));
  return {
    ...object,
    size: { ...object.size, [axis]: snapped },
  };
}

/**
 * Turn a block one quarter about +Y.
 *
 * @param object - Block being edited.
 * @returns A copy whose facing is the next value in 0, 90, 180, 270.
 */
export function rotateQuarter(object: SceneObject): SceneObject {
  return { ...object, facing: NEXT_FACING[object.facing] };
}

/**
 * Turn a block back one quarter about +Y.
 *
 * @param object - Block being edited.
 * @returns A copy whose facing is the previous value in 0, 90, 180, 270.
 */
export function rotateQuarterBack(object: SceneObject): SceneObject {
  return { ...object, facing: PREVIOUS_FACING[object.facing] };
}

/**
 * Change what a block is without moving it.
 *
 * Name, colour, place, size, and facing stay. A block that is no longer
 * a tank loses its calibration fields, because the layout rejects those
 * keys on any other type. A pump shape is cleared when the block is no
 * longer a pump, and so is its source-tank list. A garden bed or a pot
 * is cleared when the block is no longer a zone. Choosing the type it
 * already has returns the same block.
 *
 * @param object - Block being edited.
 * @param type - Type chosen in the inspector.
 * @returns The block with that type.
 */
export function changeObjectType(object: SceneObject, type: ObjectType): SceneObject {
  if (object.type === type) {
    return object;
  }
  const next: SceneObject = { ...object, type };
  if (type !== "tank") {
    delete next.capacity_litres;
    delete next.raw_empty;
    delete next.raw_full;
  }
  if (type !== "pump") {
    delete next.source_tank_ids;
    if (next.shape === "pump") {
      delete next.shape;
    }
  }
  if (type !== "zone" && (next.shape === "garden-bed" || next.shape === "pot")) {
    delete next.shape;
  }
  if (type === "building") {
    delete next.shape;
    delete next.profile;
    delete next.extends_yard;
    next.roof = { kind: "shed", rise: 2 };
  } else {
    delete next.roof;
    delete next.extends_yard;
  }
  return next;
}

/**
 * Set the roof kind on a building and keep its rise.
 *
 * @param object - Building being edited.
 * @param kind - Shed or gable.
 * @returns The building with that roof.
 */
export function chooseRoof(object: SceneObject, kind: RoofKind): SceneObject {
  return { ...object, roof: { kind, rise: object.roof?.rise ?? 2 } };
}

/**
 * Set how far a roof rises above the walls.
 *
 * The value snaps to an integer from 1 to 16, the same limits the layout stores.
 *
 * @param object - Building being edited.
 * @param rise - Rise in yard units.
 * @returns The building with that rise.
 */
export function setRoofRise(object: SceneObject, rise: number): SceneObject {
  const snapped = Math.min(16, Math.max(1, snapComponent(rise)));
  return { ...object, roof: { kind: object.roof?.kind ?? "shed", rise: snapped } };
}

/**
 * Choose whether a building joins the lawn.
 *
 * False omits the field, which is the stored default.
 *
 * @param object - Building being edited.
 * @param extendsYard - True joins the lawn. False cuts the shell off at the lawn edge.
 * @returns The building with that choice.
 */
export function setExtendsYard(object: SceneObject, extendsYard: boolean): SceneObject {
  const next: SceneObject = { ...object };
  if (extendsYard) {
    next.extends_yard = true;
  } else {
    delete next.extends_yard;
  }
  return next;
}

/**
 * Set the solid on one block.
 *
 * A finished body drops the surface. A rectangle, a cylinder, and a
 * rounded cylinder keep it.
 *
 * @param object - Block being edited.
 * @param shape - Solid the operator picked.
 * @returns The block with that shape.
 */
export function chooseShape(object: SceneObject, shape: BlockShape): SceneObject {
  if (!isFinishedShape(shape)) {
    return { ...object, shape };
  }
  const next: SceneObject = { ...object, shape };
  delete next.profile;
  return next;
}

/**
 * Binding kind an object type can use.
 *
 * @param type - Yard object type.
 * @returns The hardware kind, or null for decor, plant, and building.
 */
export function bindingKind(type: ObjectType): HardwareChoice["kind"] | null {
  if (type === "tank") {
    return "sensor";
  }
  if (type === "zone") {
    return "solenoid";
  }
  if (type === "pump") {
    return "pump";
  }
  if (type === "controller") {
    return "controller";
  }
  return null;
}

/**
 * Keep the channels one object type is allowed to bind.
 *
 * @param type - Yard object type.
 * @param choices - Discovered channels and registered prefixes.
 * @returns The matching rows. Decor and plant return an empty list.
 */
export function channelsFor(type: ObjectType, choices: HardwareChoice[]): HardwareChoice[] {
  const kind = bindingKind(type);
  if (kind === null) {
    return [];
  }
  return choices.filter((choice) => choice.kind === kind);
}

/**
 * Stable key for one hardware choice.
 *
 * @param choice - Channel or prefix.
 * @returns A string that distinguishes kind, prefix, slot, and channel.
 */
export function hardwareKey(
  choice: Pick<HardwareChoice, "kind" | "prefix" | "slot" | "channel">,
): string {
  return `${choice.kind}:${choice.prefix}:${choice.slot ?? ""}:${choice.channel ?? ""}`;
}

/**
 * Build the editor's channel list from the live snapshot.
 *
 * A pump row uses channel 1. Each registered prefix is a controller choice.
 *
 * @param reported - Channel rows from the snapshot.
 * @param prefixes - Registered controller prefixes.
 * @returns Choices a tank, zone, pump, or controller can bind.
 */
export function hardwareChoices(reported: ReportedChannel[], prefixes: string[]): HardwareChoice[] {
  const choices: HardwareChoice[] = [];
  const seen = new Set<string>();
  for (const row of reported) {
    const choice = choiceFromReport(row);
    if (choice === null) {
      continue;
    }
    const key = hardwareKey(choice);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    choices.push(choice);
  }
  for (const prefix of prefixes) {
    choices.push({
      prefix,
      slot: null,
      channel: null,
      kind: "controller",
      label: prefix,
    });
  }
  return choices;
}

/**
 * Remove one tank id from every pump that lists it.
 *
 * An empty list is omitted. A pump that does not list the id is returned
 * as the same object.
 *
 * @param objects - Draft blocks.
 * @param tankId - Tank that was deleted or retyped.
 * @returns The blocks, with that id gone from every source list.
 */
export function dropSourceTank(objects: readonly SceneObject[], tankId: string): SceneObject[] {
  return objects.map((object) => {
    const ids = object.source_tank_ids;
    if (ids === undefined || !ids.includes(tankId)) {
      return object;
    }
    const nextIds = ids.filter((id) => id !== tankId);
    const next: SceneObject = { ...object };
    if (nextIds.length === 0) {
      delete next.source_tank_ids;
    } else {
      next.source_tank_ids = nextIds;
    }
    return next;
  });
}

/**
 * Place a new block just past the current row.
 *
 * @param objects - Blocks already in the draft.
 * @returns An integer point on the ground, one unit past the furthest +X edge.
 */
export function nextPlacement(objects: SceneObject[]): GridPoint {
  let maxX = 0;
  for (const object of objects) {
    maxX = Math.max(maxX, object.position.x + object.size.x);
  }
  return { x: maxX + 1, y: 0, z: 0 };
}

/**
 * Create one block of a palette type.
 *
 * @param type - One of the yard types.
 * @param id - Client id. The server checks uniqueness and length.
 * @param at - Minimum corner. It is snapped.
 * @returns A block with the default name, size, colour, and facing 0.
 *   A tank carries empty calibration fields. A building carries a shed roof.
 */
export function createObject(type: ObjectType, id: string, at: GridPoint): SceneObject {
  const defaults = DEFAULTS[type];
  const object: SceneObject = {
    id,
    type,
    name: defaults.name,
    position: snapPoint(at),
    size: { ...defaults.size },
    facing: 0,
    colour: defaults.colour,
  };
  if (type === "tank") {
    object.capacity_litres = null;
    object.raw_empty = null;
    object.raw_full = null;
  }
  if (type === "building") {
    object.roof = { kind: "shed", rise: 2 };
  }
  return object;
}

function choiceFromReport(row: ReportedChannel): HardwareChoice | null {
  if (row.kind === "pump") {
    return {
      prefix: row.prefix,
      slot: row.slot,
      channel: 1,
      kind: "pump",
      label: `${row.prefix} pump ${row.slot}`,
    };
  }
  if (row.channel === null) {
    return null;
  }
  return {
    prefix: row.prefix,
    slot: row.slot,
    channel: row.channel,
    kind: row.kind,
    label: `${row.prefix} ${row.kind} ${row.slot}.${row.channel}`,
  };
}
