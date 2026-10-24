import { describe, expect, it } from "vitest";
import { blockColour, fieldBackground, groundColour, parseYardStyle, skyBackground } from "./appearance";
import { skyBand } from "./daylight";
import { sunScreenDegrees } from "./frame";

describe("yard appearance", () => {
  it("defaults an unknown style to infographic and keeps pale", () => {
    expect(parseYardStyle(null)).toBe("infographic");
    expect(parseYardStyle("")).toBe("infographic");
    expect(parseYardStyle("clay")).toBe("infographic");
    expect(parseYardStyle("pale")).toBe("pale");
    expect(parseYardStyle("infographic")).toBe("infographic");
  });

  it("paints every block the same plain face", () => {
    expect(blockColour("infographic")).toBe("#ffffff");
    expect(blockColour("pale")).toBe("#e4edf2");
  });

  it("uses the mockup field and a light ground", () => {
    expect(skyBackground("infographic", "sun")).toBe(
      "linear-gradient(180deg, #1aa4e2 0%, #2d84d2 48%, #5564c6 100%)",
    );
    expect(skyBackground("infographic", "sunrise")).toBe(
      "linear-gradient(to bottom right, #1d6fbe 0%, #3c98d4 42%, #f09a58 78%, #ffc27a 100%)",
    );
    expect(skyBackground("infographic", "sunset")).toBe(
      "linear-gradient(to bottom right, #ff8648 0%, #e15e68 24%, #3158aa 62%, #243e86 100%)",
    );
    expect(skyBackground("infographic", "night")).toBe(
      "linear-gradient(180deg, #0d568c 0%, #0e3d6c 55%, #173058 100%)",
    );
    expect(skyBackground("pale", "sun")).toBe("#d5d8dc");
    expect(skyBackground("pale", "night")).toBe("#c5d0de");
    expect(groundColour("infographic")).toBe("#e3e9ef");
    expect(groundColour("pale")).toBe("#cbd9e3");
  });

  it("picks the sky band from the same east and west limits as the light", () => {
    expect(skyBand(null)).toBe("sun");
    expect(skyBand({ elevation: 40, azimuth: 180 })).toBe("sun");
    expect(skyBand({ elevation: 10, azimuth: 90 })).toBe("sunrise");
    expect(skyBand({ elevation: 16, azimuth: 180 })).toBe("sunrise");
    expect(skyBand({ elevation: 16, azimuth: 270 })).toBe("sun");
    expect(skyBand({ elevation: 0, azimuth: 270 })).toBe("sunset");
    expect(skyBand({ elevation: -8, azimuth: 10 })).toBe("night");
    expect(skyBand({ elevation: -90, azimuth: 0 })).toBe("night");
  });

  it("aims the warm end of sunrise and sunset at the sun", () => {
    expect(skyBackground("infographic", "sunrise", 220)).toBe(
      "linear-gradient(220deg, #1d6fbe 0%, #3c98d4 42%, #f09a58 78%, #ffc27a 100%)",
    );
    expect(skyBackground("infographic", "sunset", 220)).toBe(
      "linear-gradient(40deg, #ff8648 0%, #e15e68 24%, #3158aa 62%, #243e86 100%)",
    );
    expect(skyBackground("pale", "sunrise", 220)).toBe(
      "linear-gradient(220deg, #d5e0e6 0%, #e8d6c6 58%, #f0c49a 100%)",
    );
    expect(skyBackground("pale", "sunset", 220)).toBe(
      "linear-gradient(40deg, #f0b088 0%, #e6c8b8 42%, #d8d6de 100%)",
    );
    expect(skyBackground("infographic", "sunrise")).toContain("to bottom right");
    expect(skyBackground("infographic", "sun", 220)).toBe(skyBackground("infographic", "sun"));
    expect(skyBackground("infographic", "night", 220)).toBe(skyBackground("infographic", "night"));
    expect(skyBackground("pale", "sun", 220)).toBe("#d5d8dc");
  });

  it("turns a sunset sky with north and leaves night fixed", () => {
    const home = [1, 1, 1] as const;
    const sun = { elevation: 0, azimuth: 270 };
    const north = fieldBackground("infographic", sun, 0, home);
    const turned = fieldBackground("infographic", sun, 90, home);
    expect(north).not.toBe(turned);
    expect(north).toBe(skyBackground("infographic", "sunset", sunScreenDegrees(0, 270, home)));
    const night = { elevation: -15, azimuth: 251 };
    expect(fieldBackground("infographic", night, 0, home)).toBe(skyBackground("infographic", "night"));
    expect(fieldBackground("infographic", night, 90, home)).toBe(skyBackground("infographic", "night"));
    expect(fieldBackground("pale", null, 90, home)).toBe("#d5d8dc");
  });
});
