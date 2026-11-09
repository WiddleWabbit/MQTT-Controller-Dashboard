import type { SceneObject } from "./types";

/** How long a camera move to a front face takes. */
export const FLIGHT_MS = 600;

/** Object types that have a front-face page. */
export const WALK_TYPES = ["tank", "zone", "pump", "controller"] as const;

/** One object type the walk-up pages can open. */
export type WalkType = (typeof WALK_TYPES)[number];

/** Text fields on an object page. Blank calibration fields mean unset. */
export interface DetailFields {
  name: string;
  capacity: string;
  rawEmpty: string;
  rawFull: string;
  /** Tanks a pump draws from. Omitted on a rename that does not edit them. */
  sourceTankIds?: readonly string[];
  /**
   * Zero offset in litres. Omitted keeps the tank's current offset.
   * Blank or 0 clears it.
   */
  zero?: string;
}

/**
 * Report whether a yard type has a front-face page.
 *
 * @param type - Layout object type, or a page name.
 * @returns True for a tank, zone, pump, or controller.
 */
export function isWalkType(type: string): type is WalkType {
  return (WALK_TYPES as readonly string[]).includes(type);
}

/**
 * Objects of one type, ordered by name.
 *
 * Names compare as numbers when they contain digits. An equal name falls
 * back to the id so the arrows have a stable order.
 *
 * @param objects - Layout objects.
 * @param type - Page type.
 * @returns The matching objects. The input array is not reordered.
 */
export function orderedOfType(objects: SceneObject[], type: WalkType): SceneObject[] {
  return objects
    .filter((object) => object.type === type)
    .sort(
      (left, right) =>
        left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }) ||
        left.id.localeCompare(right.id),
    );
}

/**
 * Step to the next or previous object in a name-ordered list.
 *
 * The list wraps. An id that is not in the list returns the first object.
 *
 * @param objects - Objects already limited to one type and ordered.
 * @param id - Object currently shown.
 * @param direction - `1` for next, `-1` for previous.
 * @returns The id to show, or null when the list is empty.
 */
export function stepObject(objects: SceneObject[], id: string, direction: 1 | -1): string | null {
  if (objects.length === 0) {
    return null;
  }
  const index = objects.findIndex((object) => object.id === id);
  if (index < 0) {
    return objects[0]?.id ?? null;
  }
  const next = (index + direction + objects.length) % objects.length;
  return objects[next]?.id ?? null;
}

/**
 * Progress of a 600 ms flight.
 *
 * @param elapsedMs - Milliseconds since the flight started.
 * @returns `0` at the start, `1` at 600 ms and after. This value is the `t`
 *   passed to `lerpPose`, which smoothsteps it.
 */
export function flightProgress(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return 0;
  }
  if (elapsedMs >= FLIGHT_MS) {
    return 1;
  }
  return elapsedMs / FLIGHT_MS;
}

/**
 * Apply the object page's name and, for a tank, its calibration.
 *
 * A blank calibration field is stored as null. A non-tank keeps no
 * calibration fields. A pump stores `sourceTankIds` when that list is
 * passed, and omits the field when the list is empty. The name is
 * trimmed and must be 1 to 80 characters. Capacity must be a positive
 * finite number. Raw points must be integers. A zero field that is
 * omitted keeps the current offset. Blank or 0 removes it. Any other
 * finite number, including a negative one, is stored.
 *
 * @param object - Block being edited.
 * @param fields - Current form text.
 * @returns The updated block, or an error sentence.
 */
export function applyObjectDetails(
  object: SceneObject,
  fields: DetailFields,
): { object: SceneObject } | { error: string } {
  const name = fields.name.trim();
  if (name.length < 1 || name.length > 80) {
    return { error: "The name needs 1 to 80 characters." };
  }
  if (object.type === "pump") {
    const next: SceneObject = { ...object, name };
    if (fields.sourceTankIds !== undefined) {
      if (fields.sourceTankIds.length === 0) {
        delete next.source_tank_ids;
      } else {
        next.source_tank_ids = [...fields.sourceTankIds];
      }
    }
    return { object: next };
  }
  if (object.type !== "tank") {
    return { object: { ...object, name } };
  }
  const capacity = readCapacity(fields.capacity);
  if (typeof capacity === "string") {
    return { error: capacity };
  }
  const rawEmpty = readRaw(fields.rawEmpty);
  if (typeof rawEmpty === "string") {
    return { error: rawEmpty };
  }
  const rawFull = readRaw(fields.rawFull);
  if (typeof rawFull === "string") {
    return { error: rawFull };
  }
  const next: SceneObject = {
    ...object,
    name,
    capacity_litres: capacity,
    raw_empty: rawEmpty,
    raw_full: rawFull,
  };
  if (fields.zero !== undefined) {
    const zero = readZero(fields.zero);
    if (typeof zero === "string") {
      return { error: zero };
    }
    if (zero === null) {
      delete next.zero_litres;
    } else {
      next.zero_litres = zero;
    }
  }
  return { object: next };
}

function readCapacity(value: string): number | null | string {
  const text = value.trim();
  if (text === "") {
    return null;
  }
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return "Capacity must be a positive number, or blank.";
  }
  return parsed;
}

function readRaw(value: string): number | null | string {
  const text = value.trim();
  if (text === "") {
    return null;
  }
  if (!/^-?\d+$/.test(text)) {
    return "A raw point must be a whole number, or blank.";
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed)) {
    return "A raw point must be a whole number, or blank.";
  }
  return parsed;
}

function readZero(value: string): number | null | string {
  const text = value.trim();
  if (text === "") {
    return null;
  }
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    return "Zero must be a number, or blank.";
  }
  if (parsed === 0) {
    return null;
  }
  return parsed;
}
