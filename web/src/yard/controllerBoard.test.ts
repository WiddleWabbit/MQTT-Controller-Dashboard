import { describe, expect, it } from "vitest";
import type { ReportedChannel, SlotView } from "../live/types";
import type { BindingItem, SceneObject } from "./types";
import { controllerBoard } from "./controllerBoard";

/**
 * One slot line for the board tests.
 *
 * @param overrides - Fields that differ from an online sensor.
 * @returns A slot view.
 */
function slot(overrides: Partial<SlotView> = {}): SlotView {
  return {
    prefix: "watering",
    slot: 1,
    state: "online",
    kind: "Sensor",
    address: "0x10",
    type_id: null,
    reason: null,
    received_at: 1,
    address_warning: false,
    ...overrides,
  };
}

/**
 * One yard block.
 *
 * @param id - Object id.
 * @param type - Block type.
 * @param name - Display name.
 * @returns The block.
 */
function block(id: string, type: SceneObject["type"], name: string): SceneObject {
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0, z: 0 },
    size: { x: 1, y: 1, z: 1 },
    facing: 0,
    colour: "slate",
  };
}

const tank = block("tank-house", "tank", "House tank");
const pump = block("pump-house", "pump", "House pump");
const lawn = block("zone-lawn", "zone", "Front lawn");
const beds = block("zone-beds", "zone", "Veggie beds");

const objects = [tank, pump, lawn, beds];

const bindings: BindingItem[] = [
  { object_id: "tank-house", prefix: "watering", slot: 1, channel: 2, kind: "sensor" },
  { object_id: "pump-house", prefix: "watering", slot: 2, channel: 1, kind: "pump" },
  { object_id: "zone-lawn", prefix: "watering", slot: 4, channel: 1, kind: "solenoid" },
  { object_id: "zone-beds", prefix: "watering", slot: 4, channel: 2, kind: "solenoid" },
  { object_id: "controller-board", prefix: "watering", slot: null, channel: null, kind: "controller" },
  { object_id: "zone-shed", prefix: "shed", slot: 1, channel: 1, kind: "solenoid" },
];

/**
 * A reported channel.
 *
 * @param overrides - Fields that differ from the house-tank sensor.
 * @returns The channel.
 */
function channel(overrides: Partial<ReportedChannel> = {}): ReportedChannel {
  return {
    prefix: "watering",
    slot: 1,
    kind: "sensor",
    channel: 2,
    payload: "connected 612",
    received_at: 1,
    stale: false,
    ...overrides,
  };
}

describe("controllerBoard", () => {
  it("lists four bays in slot order and names the linked objects", () => {
    const board = controllerBoard({
      prefix: "watering",
      slots: [
        slot({ slot: 4, kind: "Solenoid", address: "0x13" }),
        slot({ slot: 2, kind: "Pump", address: "0x11" }),
        slot({ slot: 1, kind: "Sensor", address: "0x10" }),
        slot({ slot: 3, state: "empty", kind: null, address: null }),
      ],
      objects,
      bindings,
      reported: [
        channel(),
        channel({ slot: 2, kind: "pump", channel: null, payload: "on" }),
        channel({ slot: 4, kind: "solenoid", channel: 2, payload: "off" }),
        channel({ slot: 4, kind: "solenoid", channel: 1, payload: "on" }),
      ],
      cutoffs: [],
    });
    expect(board.summary).toBe("3 online · 1 empty");
    expect(board.bays.map((bay) => bay.title)).toEqual([
      "Sensor · 0x10",
      "Pump · 0x11",
      "Empty",
      "Solenoid · 0x13",
    ]);
    expect(board.bays[2].quiet).toBe(true);
    expect(board.bays[0].links).toEqual([{ text: "House tank", stale: false }]);
    expect(board.bays[1].links).toEqual([{ text: "House pump · on", stale: false }]);
    expect(board.bays[2].links).toEqual([]);
    expect(board.bays[3].links.map((link) => link.text)).toEqual(["Front lawn · on", "Veggie beds · off"]);
    expect(board.bays.every((bay) => bay.notes.length === 0)).toBe(true);
  });

  it("marks a stale channel, a wrong address, and an unconfirmed cutoff", () => {
    const board = controllerBoard({
      prefix: "watering",
      slots: [
        slot({ address_warning: false }),
        slot({ slot: 2, kind: "Pump", address: "0x10", address_warning: true }),
        slot({ slot: 3, state: "empty", kind: null, address: null }),
        slot({ slot: 4, kind: "Solenoid", address: "0x13" }),
      ],
      objects,
      bindings,
      reported: [channel({ stale: true })],
      cutoffs: [{ prefix: "watering", slot: 4 }],
    });
    expect(board.bays[0].links).toEqual([{ text: "House tank", stale: true }]);
    expect(board.bays[0].links[0].text).not.toContain("612");
    expect(board.bays[1].notes).toEqual(["Address does not match this slot."]);
    expect(board.bays[3].notes[0]).toContain("cannot be commanded yet");
    expect(board.bays[2].notes).toEqual([]);
  });

  it("says when nothing is online, and when nothing has been heard", () => {
    const quiet = controllerBoard({
      prefix: "watering",
      slots: [
        slot({ slot: 1, state: "unseen", kind: null, address: null }),
        slot({ slot: 2, state: "unseen", kind: null, address: null }),
        slot({ slot: 3, state: "empty", kind: null, address: null }),
        slot({ slot: 4, state: "empty", kind: null, address: null }),
      ],
      objects,
      bindings,
      reported: [],
      cutoffs: [],
    });
    expect(quiet.summary).toBe("No modules online.");
    expect(quiet.bays.map((bay) => bay.title)).toEqual(["Unseen", "Unseen", "Empty", "Empty"]);

    const silent = controllerBoard({
      prefix: "watering",
      slots: [],
      objects,
      bindings,
      reported: [],
      cutoffs: [],
    });
    expect(silent.summary).toBe("Nothing heard yet.");
    expect(silent.bays).toHaveLength(4);
    expect(silent.bays.every((bay) => bay.quiet)).toBe(true);
  });

  it("counts a fault and a slot that is still starting", () => {
    const board = controllerBoard({
      prefix: "watering",
      slots: [
        slot({ slot: 1, state: "fault", kind: null, address: null, reason: "Nack" }),
        slot({ slot: 2, state: "enumerating", kind: null, address: null }),
        slot({ slot: 3, state: "empty", kind: null, address: null }),
        slot({ slot: 4, state: "online", kind: "Pump", address: "0x13" }),
      ],
      objects: [],
      bindings: [{ object_id: "gone", prefix: "watering", slot: 4, channel: 1, kind: "pump" }],
      reported: [],
      cutoffs: [{ prefix: "shed", slot: 4 }],
    });
    expect(board.summary).toBe("1 online · 1 empty · 1 fault · 1 enumerating");
    expect(board.bays[0].title).toBe("Fault Nack");
    expect(board.bays[0].quiet).toBe(false);
    expect(board.bays[3].links).toEqual([]);
    expect(board.bays[3].notes).toEqual([]);
  });
});
