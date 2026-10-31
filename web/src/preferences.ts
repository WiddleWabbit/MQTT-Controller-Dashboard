import { parseYardStyle, type YardStyle } from "./yard/appearance";
import { WALK_TYPES, type WalkType } from "./yard/walk";

/** A string map. Tests pass a fake. The page passes `localStorage`. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STYLE_KEY = "watering-yard-style";
const SCHEDULE_BAR_KEY = "watering-schedule-bar";
const PAGE_ZOOM_KEY = "watering-page-zoom";

/** Whether each object page frames its block. True is the close-up. */
export type PageZoom = Record<WalkType, boolean>;

/**
 * Style last chosen in this browser.
 *
 * @param storage - Browser storage, or a test double.
 * @returns Infographic when nothing valid is stored.
 */
export function loadYardStyle(storage: KeyValueStore): YardStyle {
  return parseYardStyle(storage.getItem(STYLE_KEY));
}

/**
 * Remember the yard style in this browser.
 *
 * @param storage - Browser storage, or a test double.
 * @param style - Infographic or pale.
 * @returns Nothing.
 */
export function saveYardStyle(storage: KeyValueStore, style: YardStyle): void {
  storage.setItem(STYLE_KEY, style);
}

/**
 * Whether the bottom schedule summary is open.
 *
 * A missing value is open, so the first view matches the schedule bar.
 * Only the stored word `closed` hides it.
 *
 * @param storage - Browser storage, or a test double.
 * @returns True when the bar should be shown.
 */
export function loadScheduleBar(storage: KeyValueStore): boolean {
  return storage.getItem(SCHEDULE_BAR_KEY) !== "closed";
}

/**
 * Remember whether the schedule summary is open.
 *
 * @param storage - Browser storage, or a test double.
 * @param open - True shows the bar.
 * @returns Nothing.
 */
export function saveScheduleBar(storage: KeyValueStore, open: boolean): void {
  storage.setItem(SCHEDULE_BAR_KEY, open ? "open" : "closed");
}

/**
 * Close-up choice for each object page.
 *
 * A missing page, a bad record, or any word other than `out` is zoomed in,
 * so the first view matches the framed block.
 *
 * @param storage - Browser storage, or a test double.
 * @returns True for each page that should frame its block.
 */
export function loadPageZoom(storage: KeyValueStore): PageZoom {
  const zoom = zoomedIn();
  const raw = storage.getItem(PAGE_ZOOM_KEY);
  if (raw === null) {
    return zoom;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return zoom;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return zoom;
  }
  const record = parsed as Record<string, unknown>;
  for (const page of WALK_TYPES) {
    const value = record[page];
    if (value === "out") {
      zoom[page] = false;
    } else if (value === "in") {
      zoom[page] = true;
    }
  }
  return zoom;
}

/**
 * Remember the close-up choice for every object page.
 *
 * @param storage - Browser storage, or a test double.
 * @param zoom - True frames that page's block.
 * @returns Nothing.
 */
export function savePageZoom(storage: KeyValueStore, zoom: PageZoom): void {
  const stored: Record<string, string> = {};
  for (const page of WALK_TYPES) {
    stored[page] = zoom[page] ? "in" : "out";
  }
  storage.setItem(PAGE_ZOOM_KEY, JSON.stringify(stored));
}

/**
 * A close-up for every object page.
 *
 * @returns A new record. Callers may change it.
 */
function zoomedIn(): PageZoom {
  return { tank: true, zone: true, pump: true, controller: true };
}

/**
 * The page's `localStorage`, or an empty store when storage is missing.
 *
 * @returns A key-value store that does not throw.
 */
export function browserStore(): KeyValueStore {
  try {
    if (typeof localStorage === "undefined") {
      return emptyStore();
    }
    return localStorage;
  } catch {
    return emptyStore();
  }
}

/**
 * A store that forgets everything. Used when the browser refuses storage.
 *
 * @returns A store whose reads are null.
 */
function emptyStore(): KeyValueStore {
  return {
    getItem: () => null,
    setItem: () => undefined,
  };
}
