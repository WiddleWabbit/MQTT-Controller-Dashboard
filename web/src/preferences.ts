import { parseYardStyle, type YardStyle } from "./yard/appearance";

/** A string map. Tests pass a fake. The page passes `localStorage`. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STYLE_KEY = "watering-yard-style";
const SCHEDULE_BAR_KEY = "watering-schedule-bar";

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
