import { describe, expect, it } from "vitest";
import { loadScheduleBar, loadYardStyle, saveScheduleBar, saveYardStyle, type KeyValueStore } from "./preferences";

/**
 * A store backed by a map.
 *
 * @returns The store and the map it writes.
 */
function memory(): { store: KeyValueStore; values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    store: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    },
  };
}

describe("browser preferences", () => {
  it("defaults the style to infographic and the schedule bar to open", () => {
    const { store } = memory();
    expect(loadYardStyle(store)).toBe("infographic");
    expect(loadScheduleBar(store)).toBe(true);
  });

  it("remembers pale and a closed schedule bar", () => {
    const { store, values } = memory();
    saveYardStyle(store, "pale");
    saveScheduleBar(store, false);
    expect(values.get("watering-yard-style")).toBe("pale");
    expect(values.get("watering-schedule-bar")).toBe("closed");
    expect(loadYardStyle(store)).toBe("pale");
    expect(loadScheduleBar(store)).toBe(false);
    saveScheduleBar(store, true);
    expect(loadScheduleBar(store)).toBe(true);
  });
});
