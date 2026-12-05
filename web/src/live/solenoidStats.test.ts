import { describe, expect, it } from "vitest";
import type { SolenoidStats } from "./types";
import {
  milliampsText,
  phoneZoneEnd,
  solenoidFaultSentence,
  solenoidLiveLabel,
  solenoidStatGroups,
} from "./solenoidStats";

/**
 * A cycle and totals sample.
 *
 * @param stale - Whether the newest part is stale.
 * @returns Both parts.
 */
function sample(stale: boolean): SolenoidStats {
  return {
    stale,
    cycle: {
      phase: "live",
      average_hold_milliamps: 120,
      average_ripple_milliamps: 4,
      falls: 1,
      minimum_milliamps: 80,
      maximum_milliamps: 160,
      average_drop_milliamps: 40,
      seconds: 12,
      received_at: 1,
    },
    totals: {
      holds: 3,
      seconds: 7200,
      falls: 2,
      average_drop_milliamps: 40,
      average_hold_milliamps: 1200,
      received_at: 1,
    },
  };
}

describe("solenoid samples", () => {
  it("groups milliamps and leaves quiet current off the card", () => {
    expect(milliampsText(120)).toBe("120 mA");
    expect(milliampsText(1200)).toBe("1,200 mA");
    const groups = solenoidStatGroups(sample(false));
    expect(groups.map((group) => group.title)).toEqual(["This hold", "Lifetime"]);
    expect(groups[0]?.rows.map((row) => row.value)).toEqual(["Live", "120 mA", "4 mA", "1", "12 s"]);
    expect(groups[1]?.rows.map((row) => [row.label, row.value])).toEqual([
      ["Holds", "3"],
      ["Time held", "2 h"],
      ["Falls", "2"],
      ["Average hold", "1,200 mA"],
      ["Average drop", "40 mA"],
    ]);
    expect(JSON.stringify(groups)).not.toContain("80");
    expect(JSON.stringify(groups)).not.toContain("160");
  });

  it("says Live only while the zone is on and the cycle is fresh", () => {
    expect(solenoidLiveLabel("on", sample(false))).toBe("Live");
    expect(solenoidLiveLabel("on", sample(true))).toBeNull();
    expect(solenoidLiveLabel("off", sample(false))).toBeNull();
    expect(solenoidLiveLabel("fault", sample(false))).toBeNull();
  });

  it("names the plunger, the drop peak, the hold, and the rail", () => {
    expect(solenoidFaultSentence("fault", "dropout", sample(true))).toBe("The plunger fell.");
    expect(solenoidFaultSentence("fault", "short", sample(false))).toBe("Drop peak 40 mA.");
    expect(solenoidFaultSentence("fault", "undercurrent", sample(false))).toBe("Average hold 120 mA.");
    expect(solenoidFaultSentence("fault", "no-power", undefined)).toBe(
      "The hold rail did not become good.",
    );
    expect(solenoidFaultSentence("fault", "power-lost", { stale: false })).toBe(
      "The hold rail was good, then dropped.",
    );
    expect(solenoidFaultSentence("fault", "9", sample(false))).toBeNull();
    expect(solenoidFaultSentence("on", "dropout", sample(false))).toBeNull();
    expect(solenoidFaultSentence("on", "no-power", undefined)).toBeNull();
    expect(solenoidFaultSentence("fault", "dropout", { stale: false })).toBeNull();
  });

  it("ends a phone row with Fault, Live, or the reported word", () => {
    expect(phoneZoneEnd(null, undefined)).toBe("—");
    expect(phoneZoneEnd("fault", sample(false))).toBe("Fault");
    expect(phoneZoneEnd("on", sample(false))).toBe("Live · 120 mA");
    expect(phoneZoneEnd("on", sample(true))).toBe("On");
    expect(phoneZoneEnd("off", undefined)).toBe("Off");
    expect(phoneZoneEnd("disconnected", undefined)).toBe("Disconnected");
    expect(phoneZoneEnd("unavailable", undefined)).toBe("Unavailable");
  });
});
