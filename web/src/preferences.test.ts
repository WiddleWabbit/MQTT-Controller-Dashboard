import { describe, expect, it } from "vitest";
import {
  loadPageZoom,
  loadScheduleBar,
  loadYardStyle,
  savePageZoom,
  saveScheduleBar,
  saveYardStyle,
  type KeyValueStore,
} from "./preferences";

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

  it("starts every object page zoomed in", () => {
    const { store } = memory();
    expect(loadPageZoom(store)).toEqual({ tank: true, zone: true, pump: true, controller: true });
  });

  it("remembers a zoomed-out page and leaves the others zoomed in", () => {
    const { store, values } = memory();
    const zoom = loadPageZoom(store);
    zoom.controller = false;
    savePageZoom(store, zoom);
    expect(values.get("watering-page-zoom")).toBe(
      '{"tank":"in","zone":"in","pump":"in","controller":"out"}',
    );
    expect(loadPageZoom(store)).toEqual({ tank: true, zone: true, pump: true, controller: false });
    zoom.controller = true;
    savePageZoom(store, zoom);
    expect(loadPageZoom(store).controller).toBe(true);
  });

  it("keeps a partial record and ignores a bad one", () => {
    const partial = memory();
    partial.store.setItem("watering-page-zoom", '{"tank":"out","yard":"out"}');
    expect(loadPageZoom(partial.store)).toEqual({ tank: false, zone: true, pump: true, controller: true });

    const unknown = memory();
    unknown.store.setItem("watering-page-zoom", '{"zone":"maybe"}');
    expect(loadPageZoom(unknown.store).zone).toBe(true);

    for (const raw of ["nope", "null", "[]", "1"]) {
      const { store } = memory();
      store.setItem("watering-page-zoom", raw);
      expect(loadPageZoom(store)).toEqual({ tank: true, zone: true, pump: true, controller: true });
    }
  });
});
