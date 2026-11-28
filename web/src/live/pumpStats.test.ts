import { describe, expect, it } from "vitest";
import type { PumpStats } from "./types";
import {
  ampsText,
  durationText,
  faultSentence,
  hoursText,
  millisecondsText,
  phaseLabel,
  phonePumpEnd,
  phonePumpLine,
  pumpStatGroups,
  voltsText,
} from "./pumpStats";

/**
 * A full sample. Minimum and average voltage are 11.0 V and must stay off the card.
 *
 * @param stale - Whether the newest part is stale.
 * @param phase - Now phase.
 * @returns The sample.
 */
function sample(stale: boolean, phase: "held" | "running" | "off" | "fault" = "held"): PumpStats {
  return {
    stale,
    now: {
      phase,
      power_good: false,
      enabled: true,
      cycled: false,
      millivolts: 12000,
      milliamps: 4000,
      run_seconds: 42,
      received_at: 1,
    },
    cycle: {
      peak_millivolts: 12000,
      minimum_millivolts: 11000,
      peak_milliamps: 8000,
      average_millivolts: 11000,
      average_milliamps: 3600,
      soft_start_ms: 180,
      power_good_ms: 420,
      run_seconds: 720,
      received_at: 1,
    },
    totals: {
      cycles: 142,
      seconds: 38 * 3600,
      peak_millivolts: 12400,
      peak_milliamps: 14200,
      failed_starts: 3,
      last_run_seconds: 90,
      received_at: 1,
    },
  };
}

describe("pump stat text", () => {
  it("formats volts, amps, and the three time shapes", () => {
    expect(voltsText(12000)).toBe("12.0 V");
    expect(ampsText(4000)).toBe("4.0 A");
    expect(ampsText(0)).toBe("0.0 A");
    expect(durationText(42)).toBe("42 s");
    expect(durationText(60)).toBe("1 min");
    expect(durationText(90)).toBe("1 min 30 s");
    expect(hoursText(38 * 3600)).toBe("38 h");
    expect(hoursText(3660)).toBe("1 h 1 min");
    expect(millisecondsText(180)).toBe("180 ms");
    expect(millisecondsText(1000)).toBe("1 s");
    expect(millisecondsText(1500)).toBe("1.5 s");
    expect(millisecondsText(2000)).toBe("2 s");
  });

  it("lists the three groups and leaves voltage averages and flags off", () => {
    const groups = pumpStatGroups(sample(false));
    expect(groups.map((group) => group.title)).toEqual(["Now", "Last cycle", "Lifetime"]);
    expect(groups[0]?.rows.map((row) => row.value)).toEqual(["12.0 V", "4.0 A", "42 s"]);
    expect(groups[1]?.rows.map((row) => row.value)).toEqual(["8.0 A", "3.6 A", "180 ms", "420 ms", "12 min"]);
    expect(groups[2]?.rows.map((row) => row.value)).toEqual([
      "142",
      "38 h",
      "3",
      "1 min 30 s",
      "14.2 A",
      "12.4 V",
    ]);
    const labels = groups.flatMap((group) => group.rows.map((row) => row.label));
    expect(labels).not.toContain("Enabled");
    expect(labels).not.toContain("Minimum voltage");
    expect(groups[1]?.rows.map((row) => row.value).join(" ")).not.toContain("11.0");
  });

  it("omits a part that has not arrived", () => {
    const groups = pumpStatGroups({ stale: false, totals: sample(false).totals });
    expect(groups.map((group) => group.title)).toEqual(["Lifetime"]);
  });
});

describe("phaseLabel", () => {
  it("adds Held or Running only while on and fresh", () => {
    expect(phaseLabel("on", sample(false, "held"))).toBe("Held");
    expect(phaseLabel("on", sample(false, "running"))).toBe("Running");
    expect(phaseLabel("on", sample(true, "running"))).toBeNull();
    expect(phaseLabel("off", sample(false, "running"))).toBeNull();
    expect(phaseLabel("fault", sample(false, "fault"))).toBeNull();
    expect(phaseLabel("on", sample(false, "off"))).toBeNull();
    expect(phaseLabel("on", undefined)).toBeNull();
  });
});

describe("faultSentence", () => {
  it("names the part that explains the reason, including a stale sample", () => {
    const stats = sample(true);
    expect(faultSentence("fault", "slow-start", stats)).toBe("Soft start 180 ms, power good 420 ms.");
    expect(faultSentence("fault", "overcurrent", stats)).toBe("Peak current 8.0 A.");
    expect(faultSentence("fault", "undercurrent", stats)).toBe("Average current 3.6 A.");
    expect(faultSentence("fault", "stuck-on", stats)).toBe("Still drawing 4.0 A.");
    expect(faultSentence("fault", "9", stats)).toBeNull();
    expect(faultSentence("on", "slow-start", stats)).toBeNull();
    expect(faultSentence("fault", "slow-start", { stale: false, now: stats.now })).toBeNull();
  });

  it("uses the cycle peak when a stuck pump has no now sample", () => {
    const stats = sample(false);
    const cycleOnly: PumpStats = { stale: false, cycle: stats.cycle };
    expect(faultSentence("fault", "stuck-on", cycleOnly)).toBe("Still drawing 8.0 A.");
  });
});

describe("phone pump labels", () => {
  it("keeps On, Off, and Fault unless the sample is fresh", () => {
    expect(phonePumpEnd("fault", sample(false, "running"))).toBe("Fault");
    expect(phonePumpEnd("on", sample(false, "running"))).toBe("Running · 4.0 A");
    expect(phonePumpEnd("on", sample(false, "held"))).toBe("Held");
    expect(phonePumpEnd("on", sample(true, "running"))).toBe("On");
    expect(phonePumpEnd("on", undefined)).toBe("On");
    expect(phonePumpEnd("off", sample(false, "running"))).toBe("Off");
    expect(phonePumpEnd(null, undefined)).toBe("Off");
    expect(phonePumpLine("Bore pump", "on", sample(false, "running"))).toBe("Bore pump is running · 4.0 A");
    expect(phonePumpLine("Bore pump", "on", sample(false, "held"))).toBe("Bore pump is held");
    expect(phonePumpLine("Bore pump", "on", sample(true, "running"))).toBe("Bore pump is on");
  });
});
