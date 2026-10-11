import { describe, expect, it } from "vitest";
import { COLOURS, mixHex } from "./colours";
import { gradeColour, gradedTokens, groundColour, parseYardStyle, skyColour } from "./appearance";

describe("yard appearance", () => {
  it("defaults an unknown style to infographic and keeps pale", () => {
    expect(parseYardStyle(null)).toBe("infographic");
    expect(parseYardStyle("")).toBe("infographic");
    expect(parseYardStyle("clay")).toBe("infographic");
    expect(parseYardStyle("pale")).toBe("pale");
    expect(parseYardStyle("infographic")).toBe("infographic");
  });

  it("washes tokens toward the style and keeps the six colours apart", () => {
    expect(gradeColour(COLOURS.green, "infographic")).toBe(mixHex(COLOURS.green, "#f7f9fb", 0.62));
    expect(gradeColour(COLOURS.green, "pale")).toBe(mixHex(COLOURS.green, "#d7e4ee", 0.5));
    expect(gradeColour(COLOURS.green, "infographic")).not.toBe(COLOURS.green);
    expect(new Set(gradedTokens("infographic")).size).toBe(6);
    expect(new Set(gradedTokens("pale")).size).toBe(6);
  });

  it("uses a blue field for infographic and a powder ground for pale", () => {
    expect(skyColour("infographic")).toBe("#7eb6ea");
    expect(skyColour("pale")).toBe("#d5dce3");
    expect(groundColour("infographic")).toBe("#e7eef8");
    expect(groundColour("pale")).toBe("#d4dfe6");
  });
});
