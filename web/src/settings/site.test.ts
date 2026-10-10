import { describe, expect, it } from "vitest";
import { siteRequest } from "./site";

describe("siteRequest", () => {
  it("stores a pair or two nulls, and rejects a half pair or a value outside range", () => {
    expect(siteRequest({ timezone: " UTC ", latitude: "", longitude: " " })).toEqual({
      timezone: "UTC",
      latitude: null,
      longitude: null,
    });
    expect(siteRequest({ timezone: "Australia/Sydney", latitude: "-33.5", longitude: "151.25" })).toEqual({
      timezone: "Australia/Sydney",
      latitude: -33.5,
      longitude: 151.25,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "-90", longitude: "180" })).toEqual({
      timezone: "UTC",
      latitude: -90,
      longitude: 180,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "-33.5", longitude: "" })).toEqual({
      error: "Set both latitude and longitude, or leave both empty.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "91", longitude: "0" })).toEqual({
      error: "Latitude must be from -90 to 90.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "0", longitude: "-180.1" })).toEqual({
      error: "Longitude must be from -180 to 180.",
    });
    expect(siteRequest({ timezone: " ", latitude: "", longitude: "" })).toEqual({
      error: "Enter a time zone, such as Australia/Sydney.",
    });
  });
});
