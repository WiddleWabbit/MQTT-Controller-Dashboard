import { describe, expect, it } from "vitest";

const sources = import.meta.glob("/src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("web sources", () => {
  it("do not reference a model loader, a progress hook, or a suspense boundary", () => {
    const forbidden = ["Sus" + "pense", "use" + "Progress", "dr" + "ei", "gl" + "tf", "Dra" + "co"];
    const paths = Object.keys(sources);
    expect(paths.length).toBeGreaterThan(5);
    for (const path of paths) {
      const text = sources[path] ?? "";
      for (const token of forbidden) {
        expect(text.includes(token), `${path} contains ${token}`).toBe(false);
      }
    }
  });
});
