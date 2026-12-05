import { describe, expect, it } from "vitest";
import {
  commandNotice,
  pendingNotice,
  pumpCommandBody,
  sensorCommandBody,
  faultReasonLabel,
  sensorStatusWord,
  tankZeroBody,
  zoneCommandBody,
} from "./commands";

describe("zoneCommandBody", () => {
  it("has no pump field", () => {
    const body = zoneCommandBody("on");
    expect(Object.keys(body)).toEqual(["state"]);
    expect(JSON.stringify(body)).not.toContain("pump");
  });

  it("sends schedule without a pump field", () => {
    const body = zoneCommandBody("schedule");
    expect(body).toEqual({ state: "schedule" });
    expect(JSON.stringify(body)).not.toContain("pump");
  });
});

describe("pumpCommandBody", () => {
  it("sends schedule for one pump", () => {
    expect(pumpCommandBody("schedule")).toEqual({ state: "schedule" });
  });
});

describe("sensor commands", () => {
  it("sends on, off, reset, and read with only a state field", () => {
    expect(sensorCommandBody("on")).toEqual({ state: "on" });
    expect(sensorCommandBody("off")).toEqual({ state: "off" });
    expect(sensorCommandBody("reset")).toEqual({ state: "reset" });
    expect(sensorCommandBody("read")).toEqual({ state: "read" });
    expect(tankZeroBody()).toEqual({ state: "zero" });
  });

  it("names connected, off, fault, disconnected, and unavailable", () => {
    expect(sensorStatusWord("connected 2500")).toEqual({ word: "On (Connected)", tone: "on" });
    expect(sensorStatusWord("connected -4")).toEqual({ word: "On (Connected)", tone: "on" });
    expect(sensorStatusWord("off")).toEqual({ word: "Off", tone: "plain" });
    expect(sensorStatusWord("fault")).toEqual({ word: "Fault", tone: "fault" });
    expect(sensorStatusWord("disconnected")).toEqual({ word: "On (Disconnected)", tone: "plain" });
    expect(sensorStatusWord("unavailable")).toEqual({ word: "Unavailable", tone: "plain" });
    expect(sensorStatusWord("ON")).toBeNull();
  });

  it("names a fault reason and hides none", () => {
    expect(faultReasonLabel("slow-start")).toBe("Slow start");
    expect(faultReasonLabel("stuck-on")).toBe("Stuck on");
    expect(faultReasonLabel("overcurrent")).toBe("Overcurrent");
    expect(faultReasonLabel("undercurrent")).toBe("Undercurrent");
    expect(faultReasonLabel("dropout")).toBe("Dropout");
    expect(faultReasonLabel("short")).toBe("Short");
    expect(faultReasonLabel("no-power")).toBe("No power");
    expect(faultReasonLabel("power-lost")).toBe("Power lost");
    expect(faultReasonLabel("9")).toBe("9");
    expect(faultReasonLabel("none")).toBeNull();
    expect(faultReasonLabel(null)).toBeNull();
    expect(faultReasonLabel(undefined)).toBeNull();
    expect(faultReasonLabel("256")).toBeNull();
  });

  it("names a sensor fault, a missing level, and an offline sensor module", () => {
    expect(commandNotice("sensor_fault")).toBe("The sensor is faulted. Reset it before turning it on.");
    expect(commandNotice("not_fault")).toBe("Reset is only available while it reports a fault.");
    expect(commandNotice("no_level")).toBe("Zero needs a calibrated reading.");
    expect(commandNotice("pump_fault")).toBe("The pump is faulted. Reset it before turning it on.");
    expect(commandNotice("solenoid_fault")).toBe("The zone is faulted. Reset it before turning it on.");
    expect(zoneCommandBody("reset")).toEqual({ state: "reset" });
    expect(pendingNotice("/api/sensors/watering:1:2/command")).toBe(
      "Stored. The sensor module is not online, so nothing was published.",
    );
    expect(pendingNotice("/api/zones/watering:1:2/command")).toBe(
      "Stored. The output count is not confirmed, so nothing was published.",
    );
  });
});
