import { describe, expect, it } from "vitest";
import { scheduleColourHex } from "./colours";
import { scheduleFilm, toggleRun, type FilmSchedule } from "./film";

const sundayMorning = new Date("2026-10-18T07:08:00+08:00");
const sundayQuiet = new Date("2026-10-18T10:00:00+08:00");
const mondayNight = new Date("2026-10-19T01:00:00+08:00");
const perth = "Australia/Perth";

const lawn: FilmSchedule = {
  id: "lawn",
  name: "Front lawn",
  enabled: true,
  days: [0, 2, 4, 5],
  startMinute: 6 * 60,
  durationMinutes: 20,
  colour: "royal",
  phase: "idle",
};

const veggie: FilmSchedule = {
  id: "veggie",
  name: "Veggie beds",
  enabled: true,
  days: [1, 3, 5],
  startMinute: 6 * 60 + 10,
  durationMinutes: 15,
  colour: "green",
  phase: "idle",
};

const side: FilmSchedule = {
  id: "side",
  name: "Side garden",
  enabled: true,
  days: [6],
  startMinute: 7 * 60,
  durationMinutes: 25,
  colour: "amber",
  phase: "running",
};

const soak: FilmSchedule = {
  id: "soak",
  name: "Deep soak",
  enabled: false,
  days: [6],
  startMinute: 18 * 60,
  durationMinutes: 40,
  colour: "violet",
  phase: "idle",
};

const morningRuns = [lawn, veggie, side, soak];

describe("scheduleColourHex", () => {
  it("maps a palette token and falls back to royal", () => {
    expect(scheduleColourHex("amber")).toBe("#c47a24");
    expect(scheduleColourHex("nope")).toBe("#2f5bff");
  });
});

describe("scheduleFilm", () => {
  it("centres Sunday 07:08 and keeps the watering run, an other-day bar, and later", () => {
    const film = scheduleFilm(morningRuns, sundayMorning, perth, null);
    expect(film).not.toBeNull();
    if (film === null) {
      return;
    }
    expect(film.nowLabel).toBe("07:08");
    expect(film.fromLabel).toBe("04:08");
    expect(film.toLabel).toBe("10:08");
    expect(film.bars.map((bar) => bar.id).sort()).toEqual(["lawn", "side", "veggie"]);
    const sideBar = film.bars.find((bar) => bar.id === "side");
    const lawnBar = film.bars.find((bar) => bar.id === "lawn");
    const veggieBar = film.bars.find((bar) => bar.id === "veggie");
    expect(sideBar?.covers).toBe(true);
    expect(sideBar?.left).toBeCloseTo(47.78, 1);
    expect(lawnBar?.lane).toBe(0);
    expect(veggieBar?.lane).toBe(1);
    expect(film.shown.map((chip) => chip.name)).toEqual(["Side garden"]);
    expect(film.shown[0]?.meta).toBe("07:00 · 25 min");
    expect(film.shown[0]?.minutesLeft).toBe(17);
    expect(film.shown[0]?.colour).toBe("amber");
    expect(film.shown[0]?.pressed).toBe(true);
    expect(film.later.map((chip) => chip.name)).toEqual(["Deep soak"]);
    expect(film.later[0]?.meta).toBe("18:00 · 40 min · off");
    expect(film.later[0]?.minutesLeft).toBeNull();
  });

  it("returns to the watering run after the same later run is chosen twice", () => {
    const picked = toggleRun(null, "soak");
    expect(picked).toBe("soak");
    const chosen = scheduleFilm(morningRuns, sundayMorning, perth, picked);
    expect(chosen?.shown.map((chip) => chip.id)).toEqual(["soak"]);
    expect(chosen?.shown[0]?.pressed).toBe(true);
    expect(chosen?.bars.find((bar) => bar.id === "side")?.covers).toBe(true);
    expect(chosen?.bars.find((bar) => bar.id === "side")?.pressed).toBe(false);
    const cleared = scheduleFilm(morningRuns, sundayMorning, perth, toggleRun(picked, "soak"));
    expect(cleared?.shown.map((chip) => chip.id)).toEqual(["side"]);
  });

  it("says nothing is watering at 10:00 and still lists later", () => {
    const quiet = morningRuns.map((run) => ({ ...run, phase: "idle" }));
    const film = scheduleFilm(quiet, sundayQuiet, perth, null);
    expect(film?.shown).toEqual([]);
    expect(film?.later.map((chip) => chip.id)).toEqual(["soak"]);
    expect(film?.bars.some((bar) => bar.id === "side")).toBe(true);
    expect(film?.bars.some((bar) => bar.id === "lawn")).toBe(false);
  });

  it("keeps a late run on a window that crosses midnight", () => {
    const late: FilmSchedule = {
      id: "late",
      name: "Late",
      enabled: true,
      days: [6],
      startMinute: 23 * 60,
      durationMinutes: 150,
      colour: "teal",
      phase: "idle",
    };
    const early: FilmSchedule = {
      id: "early",
      name: "Early",
      enabled: true,
      days: [0],
      startMinute: 5 * 60,
      durationMinutes: 20,
      colour: "royal",
      phase: "idle",
    };
    const film = scheduleFilm([late, early], mondayNight, perth, null);
    expect(film?.nowLabel).toBe("01:00");
    expect(film?.fromLabel).toBe("22:00");
    expect(film?.toLabel).toBe("04:00");
    expect(film?.bars.map((bar) => bar.id)).toEqual(["late"]);
    expect(film?.shown.map((chip) => chip.id)).toEqual(["late"]);
    expect(film?.shown[0]?.minutesLeft).toBe(30);
    expect(film?.later.map((chip) => chip.id)).toEqual(["early"]);
  });

  it("shows a stopping run after its clock end, without minutes left", () => {
    const stopping: FilmSchedule = { ...side, phase: "stopping" };
    const film = scheduleFilm([stopping], sundayQuiet, perth, null);
    expect(film?.shown.map((chip) => chip.id)).toEqual(["side"]);
    expect(film?.shown[0]?.minutesLeft).toBeNull();
    expect(film?.shown[0]?.meta).toBe("07:00 · 25 min · done");
  });
});
