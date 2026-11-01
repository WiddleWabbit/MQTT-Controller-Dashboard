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

  it("keeps day and night plates outside the warm window", () => {
    const home = [1, 1, 1] as const;
    const day = skyBackground("infographic", "sun");
    const night = skyBackground("infographic", "night");
    expect(fieldBackground("infographic", null, 90, home)).toBe(day);
    expect(fieldBackground("infographic", { elevation: 40, azimuth: 180 }, 0, home)).toBe(day);
    expect(fieldBackground("infographic", { elevation: 18, azimuth: 90 }, 0, home)).toBe(day);
    expect(fieldBackground("infographic", { elevation: 16, azimuth: 270 }, 0, home)).toBe(day);
    expect(fieldBackground("infographic", { elevation: 15, azimuth: 270 }, 0, home)).toBe(day);
    expect(fieldBackground("infographic", { elevation: -8, azimuth: 10 }, 0, home)).toBe(night);
    expect(fieldBackground("infographic", { elevation: -90, azimuth: 0 }, 90, home)).toBe(night);
    expect(fieldBackground("pale", null, 90, home)).toBe("#d5d8dc");
    expect(fieldBackground("pale", { elevation: -15, azimuth: 251 }, 0, home)).toBe("#c5d0de");
    expect(fieldBackground("pale", { elevation: 40, azimuth: 90 }, 0, home)).toBe("#d5d8dc");
  });

  it("shows the full warm plate at the middle of sunrise and sunset", () => {
    const home = [1, 1, 1] as const;
    const east = { elevation: 5, azimuth: 90 };
    const west = { elevation: 3.5, azimuth: 270 };
    const south = { elevation: 5, azimuth: 180 };
    expect(fieldBackground("infographic", east, 0, home)).toBe(
      skyBackground("infographic", "sunrise", sunScreenDegrees(0, 90, home)),
    );
    expect(fieldBackground("infographic", west, 0, home)).toBe(
      skyBackground("infographic", "sunset", sunScreenDegrees(0, 270, home)),
    );
    expect(fieldBackground("infographic", south, 0, home)).toBe(
      skyBackground("infographic", "sunrise", sunScreenDegrees(0, 180, home)),
    );
    expect(fieldBackground("pale", east, 0, home)).toBe(
      skyBackground("pale", "sunrise", sunScreenDegrees(0, 90, home)),
    );
    expect(fieldBackground("pale", west, 0, home)).toBe(
      skyBackground("pale", "sunset", sunScreenDegrees(0, 270, home)),
    );
  });

  it("fades the warm plate in toward the peak and out toward day", () => {
    const home = [1, 1, 1] as const;
    const plate = (azimuth: number) =>
      skyBackground(
        "infographic",
        azimuth === 270 ? "sunset" : "sunrise",
        sunScreenDegrees(0, azimuth, home),
      );
    const alpha = (elevation: number, azimuth: number) =>
      warmAlpha(fieldBackground("infographic", { elevation, azimuth }, 0, home), plate(azimuth));
    expect(alpha(-7, 90)).toBe(31);
    expect(alpha(-4, 90)).toBe(119);
    expect(alpha(0, 90)).toBe(210);
    expect(alpha(5, 90)).toBe(255);
    expect(alpha(10, 90)).toBe(210);
    expect(alpha(16, 90)).toBe(61);
    expect(alpha(18, 90)).toBe(0);
    expect(alpha(0, 270)).toBe(226);
    expect(alpha(3.5, 270)).toBe(255);
    expect(alpha(16, 270)).toBe(0);

    const eastHorizon = fieldBackground("infographic", { elevation: 0, azimuth: 90 }, 0, home);
    const eastPlate = plate(90).replace(/#([0-9a-f]{6})/g, "#$1d2");
    expect(eastHorizon).toBe(
      `${eastPlate}, linear-gradient(180deg, #116ea6 0%, #18558e 48%, #19528b 55%, #2a407a 100%)`,
    );
    expect(eastHorizon).not.toBe(skyBackground("infographic", "sun"));
    expect(eastHorizon).not.toBe(skyBackground("infographic", "night"));

    const westHorizon = fieldBackground("infographic", { elevation: 0, azimuth: 270 }, 0, home);
    const westPlate = plate(270).replace(/#([0-9a-f]{6})/g, "#$1e2");
    expect(westHorizon).toBe(
      `${westPlate}, linear-gradient(180deg, #1271aa 0%, #195892 48%, #1b548f 55%, #2d427e 100%)`,
    );

    const paleWest = skyBackground("pale", "sunset", sunScreenDegrees(0, 270, home)).replace(
      /#([0-9a-f]{6})/g,
      "#$1e2",
    );
    expect(fieldBackground("pale", { elevation: 0, azimuth: 270 }, 0, home)).toBe(`${paleWest}, #cbd3dd`);
    const paleEast = skyBackground("pale", "sunrise", sunScreenDegrees(0, 90, home)).replace(
      /#([0-9a-f]{6})/g,
      "#$1d2",
    );
    expect(fieldBackground("pale", { elevation: 0, azimuth: 90 }, 0, home)).toBe(`${paleEast}, #cad2dd`);
  });

  it("turns only the warm layer when the camera turns", () => {
    const home = [1, 1, 1] as const;
    const sun = { elevation: 0, azimuth: 270 };
    const north = fieldBackground("infographic", sun, 0, home);
    const turned = fieldBackground("infographic", sun, 90, home);
    expect(north).not.toBe(turned);
    expect(baseLayer(north)).toBe(baseLayer(turned));
    expect(baseLayer(north)).toBe(
      "linear-gradient(180deg, #1271aa 0%, #195892 48%, #1b548f 55%, #2d427e 100%)",
    );
    const night = { elevation: -15, azimuth: 251 };
    expect(fieldBackground("infographic", night, 0, home)).toBe(skyBackground("infographic", "night"));
    expect(fieldBackground("infographic", night, 90, home)).toBe(skyBackground("infographic", "night"));
  });
});

/**
 * Alpha of the warm plate in a field background, from 0 to 255.
 *
 * A field that is the aimed plate is fully opaque. A day or night plate
 * has no warm layer.
 *
 * @param field - CSS background from `fieldBackground`.
 * @param fullPlate - Aimed sunrise or sunset plate for this sun.
 * @returns The warm-stop alpha.
 */
function warmAlpha(field: string, fullPlate: string): number {
  if (field === fullPlate) {
    return 255;
  }
  const match = /^linear-gradient\([^,]+, #([0-9a-f]{8})/i.exec(field);
  if (match === null) {
    return 0;
  }
  return Number.parseInt(match[1].slice(6), 16);
}

/**
 * Sky under the warm plate.
 *
 * @param field - CSS background from `fieldBackground`.
 * @returns The base sky, or the field itself when there is no warm plate.
 */
function baseLayer(field: string): string {
  const split = field.indexOf("), ");
  return split === -1 ? field : field.slice(split + 3);
}
