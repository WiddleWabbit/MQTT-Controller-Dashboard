import { describe, expect, it } from "vitest";
import { pumpCommandBody, zoneCommandBody } from "./commands";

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
