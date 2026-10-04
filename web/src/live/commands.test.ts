import { describe, expect, it } from "vitest";
import { zoneCommandBody } from "./commands";

describe("zoneCommandBody", () => {
  it("has no pump field", () => {
    const body = zoneCommandBody("on");
    expect(Object.keys(body)).toEqual(["state"]);
    expect(JSON.stringify(body)).not.toContain("pump");
  });
});
