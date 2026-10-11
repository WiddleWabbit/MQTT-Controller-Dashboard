import { describe, expect, it } from "vitest";
import { northClick } from "./north";
import type { YardLayout } from "./types";

const saved: YardLayout = { revision: 3, north: 0, objects: [] };

describe("northClick", () => {
  it("asks for a login and leaves the heading when signed out", () => {
    const result = northClick({ authenticated: false, editing: false, layout: saved, draft: null });
    expect(result.save).toBe(false);
    expect(result.layout).toBe(saved);
    expect(result.draft).toBeNull();
    expect(result.notice).toBe("Log in to set north.");
  });

  it("steps only the draft while Edit yard is open", () => {
    const draft: YardLayout = { revision: 3, north: 90, objects: [] };
    const result = northClick({ authenticated: true, editing: true, layout: saved, draft });
    expect(result.save).toBe(false);
    expect(result.layout).toBe(saved);
    expect(result.draft?.north).toBe(135);
    expect(result.notice).toBe("");
  });

  it("steps the draft from 315 back to 0 without a login", () => {
    const draft: YardLayout = { revision: 3, north: 315, objects: [] };
    const result = northClick({ authenticated: false, editing: true, layout: saved, draft });
    expect(result.save).toBe(false);
    expect(result.draft?.north).toBe(0);
    expect(saved.north).toBe(0);
  });

  it("steps the saved layout and asks for a write when signed in", () => {
    const result = northClick({ authenticated: true, editing: false, layout: saved, draft: null });
    expect(result.save).toBe(true);
    expect(result.layout?.north).toBe(45);
    expect(result.layout?.revision).toBe(3);
    expect(result.draft).toBeNull();
    expect(result.notice).toBe("");
    expect(saved.north).toBe(0);
  });

  it("does nothing when the yard has not loaded", () => {
    const result = northClick({ authenticated: true, editing: false, layout: null, draft: null });
    expect(result.save).toBe(false);
    expect(result.layout).toBeNull();
    expect(result.notice).toBe("");
  });
});
