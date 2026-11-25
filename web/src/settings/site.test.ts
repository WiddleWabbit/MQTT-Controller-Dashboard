import { describe, expect, it } from "vitest";
import { failureLabel, fetchedLabel, siteRequest, timezoneChoices, timezoneLabel } from "./site";

const command = {
  pumpRepeatSeconds: 60,
  pumpRepeatOff: true,
  solenoidRepeatSeconds: 60,
  solenoidRepeatOff: true,
  overrideSeconds: 7200,
  weatherShown: true,
  weatherFetch: true,
  weatherIntervalHours: 6,
  weatherRain: "0.5",
  historyYears: 5,
  mqttWeeks: 2,
};

const stored = {
  pump_repeat_seconds: 60,
  pump_repeat_off: true,
  solenoid_repeat_seconds: 60,
  solenoid_repeat_off: true,
  override_seconds: 7200,
  weather_shown: true,
  weather_fetch: true,
  weather_interval_hours: 6,
  weather_rain_mm: 0.5,
  history_years: 5,
  mqtt_retention_weeks: 2,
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
      weather_shown: true,
      weather_fetch: true,
      weather_interval_hours: 6,
      weather_rain_mm: 0.5,
      history_years: 5,
      mqtt_retention_weeks: 2,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, weatherRain: "1.5" })).toEqual({
      timezone: "UTC",
      latitude: null,
      longitude: null,
      ...stored,
      weather_rain_mm: 1.5,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, weatherRain: "0" })).toEqual({
      timezone: "UTC",
      latitude: null,
      longitude: null,
      ...stored,
      weather_rain_mm: 0,
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, weatherRain: "" })).toEqual({
      error: "Enter how much rain shows on the yard.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, weatherRain: "50.1" })).toEqual({
      error: "Rain must be from 0 to 50 mm.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, weatherIntervalHours: 5 })).toEqual({
      error: "Choose how often the forecast is fetched.",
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
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, historyYears: 0 })).toEqual({
      error: "Choose how many years of history to keep.",
    });
    expect(siteRequest({ timezone: "UTC", latitude: "", longitude: "", ...command, mqttWeeks: 53 })).toEqual({
      error: "Choose how many weeks of messages to keep.",
    });
  });
});

const offered = [
  ["UTC", "UTC"],
  ["Australia/Perth", "Perth"],
  ["Australia/Eucla", "Eucla"],
  ["Australia/Darwin", "Darwin"],
  ["Australia/Adelaide", "Adelaide"],
  ["Australia/Broken_Hill", "Broken Hill"],
  ["Australia/Brisbane", "Brisbane"],
  ["Australia/Lindeman", "Lindeman"],
  ["Australia/Sydney", "Sydney"],
  ["Australia/Melbourne", "Melbourne"],
  ["Australia/Hobart", "Hobart"],
  ["Australia/Lord_Howe", "Lord Howe"],
];

describe("timezoneChoices", () => {
  it("offers UTC and the Australian zones, west to east", () => {
    expect(timezoneChoices("UTC").map((zone) => [zone.id, zone.label])).toEqual(offered);
    const sydney = timezoneChoices("Australia/Sydney");
    expect(sydney).toHaveLength(offered.length);
    expect(sydney.filter((zone) => zone.id === "Australia/Sydney")).toHaveLength(1);
  });

  it("keeps one extra option for a stored name that is not in the list", () => {
    const zones = timezoneChoices("Asia/Singapore");
    expect(zones.map((zone) => zone.id)).toEqual([...offered.map(([id]) => id), "Asia/Singapore"]);
    expect(zones.at(-1)).toEqual({ id: "Asia/Singapore", label: "Asia/Singapore" });
    expect(timezoneChoices("Asia/Singapore").filter((zone) => zone.id === "Asia/Singapore")).toHaveLength(1);
    expect(timezoneChoices("")).toHaveLength(offered.length);
    expect(timezoneChoices(" ")).toHaveLength(offered.length);
  });

  it("labels a known place and leaves an unknown name as it is", () => {
    expect(timezoneLabel("UTC")).toBe("UTC");
    expect(timezoneLabel("Australia/Perth")).toBe("Perth");
    expect(timezoneLabel("Australia/Lord_Howe")).toBe("Lord Howe");
    expect(timezoneLabel("Asia/Singapore")).toBe("Asia/Singapore");
  });
});

describe("fetchedLabel", () => {
  it("shows the accepted instant in the site time zone", () => {
    expect(fetchedLabel(null, "UTC")).toBe("Not fetched yet");
    expect(fetchedLabel("", "UTC")).toBe("Not fetched yet");
    expect(fetchedLabel("not-a-time", "UTC")).toBe("Not fetched yet");
    expect(fetchedLabel("2026-11-18T06:30:00+00:00", "Asia/Singapore")).toBe("18 Nov 2026, 14:30");
    expect(fetchedLabel("2026-11-18T06:30:00+00:00", "Not/AZone")).toBe("Not fetched yet");
  });
});

describe("failureLabel", () => {
  it("names the last failed attempt, and stays quiet after a reading", () => {
    expect(failureLabel(null, "UTC", null)).toBeNull();
    expect(failureLabel(null, "UTC", "")).toBeNull();
    expect(failureLabel(null, "Asia/Singapore", "Timed out")).toBe("Last attempt failed. Timed out");
    expect(failureLabel("2026-11-18T07:30:00+00:00", "Asia/Singapore", "Timed out")).toBe(
      "Last attempt failed 18 Nov 2026, 15:30. Timed out",
    );
  });
});
