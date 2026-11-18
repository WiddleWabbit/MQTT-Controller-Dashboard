import { describe, expect, it } from "vitest";
import { siteRequest } from "./site";

const command = {
  pumpRepeatSeconds: 60,
  pumpRepeatOff: true,
  solenoidRepeatSeconds: 60,
  solenoidRepeatOff: true,
  overrideSeconds: 7200,
};

const stored = {
  pump_repeat_seconds: 60,
  pump_repeat_off: true,
  solenoid_repeat_seconds: 60,
  solenoid_repeat_off: true,
  override_seconds: 7200,
};

describe("siteRequest", () => {
  it("stores a pair or two nulls, and rejects a half pair or a value outside range", () => {
    expect(siteRequest({ timezone: " UTC ", latitude: "", longitude: " ", ...command })).toEqual({
      timezone: "UTC",
      latitude: null,
      longitude: null,
      ...stored,
    });
    expect(siteRequest({ timezone: "Australia/Sydney", latitude: "-33.5", longitude: "151.25", ...command })).toEqual({
      timezone: "Australia/Sydney",
      latitude: -33.5,
      longitude: 151.25,
      ...stored,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "-90", longitude: "180", ...command })).toEqual({
      timezone: "UTC",
      latitude: -90,
      longitude: 180,
      ...stored,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "-33.5", longitude: "", ...command })).toEqual({
      error: "Set both latitude and longitude, or leave both empty.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "91", longitude: "0", ...command })).toEqual({
      error: "Latitude must be from -90 to 90.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "0", longitude: "-180.1", ...command })).toEqual({
      error: "Longitude must be from -180 to 180.",
    });
    expect(siteRequest({ timezone: " ", latitude: "", longitude: "", ...command })).toEqual({
      error: "Enter a time zone, such as Australia/Sydney.",
    });
  });

  it("keeps a listed repeat and rejects one the board would outlast", () => {
    expect(
      siteRequest({
        timezone: "UTC",
        latitude: "",
        longitude: "",
        ...command,
        pumpRepeatSeconds: 15,
        pumpRepeatOff: false,
        solenoidRepeatSeconds: 600,
        overrideSeconds: null,
      }),
    ).toEqual({
      timezone: "UTC",
      latitude: null,
      longitude: null,
      pump_repeat_seconds: 15,
      pump_repeat_off: false,
      solenoid_repeat_seconds: 600,
      solenoid_repeat_off: true,
      override_seconds: null,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, pumpRepeatSeconds: 180 })).toEqual({
      error: "Choose how often pump commands repeat.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, solenoidRepeatSeconds: 15 })).toEqual({
      error: "Choose how often solenoid commands repeat.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, overrideSeconds: 60 })).toEqual({
      error: "Choose how long an override lasts.",
    });
  });
});
