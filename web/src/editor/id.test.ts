import { afterEach, describe, expect, it, vi } from "vitest";
import { newObjectId } from "./id";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("newObjectId", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("turns 16 random bytes into a UUID version 4", () => {
    const bytes = Uint8Array.from([
      0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef,
      0x7f, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66,
    ]);
    vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      (array as Uint8Array).set(bytes);
      return array;
    });

    expect(newObjectId()).toBe("01234567-89ab-4def-bf00-112233445566");
  });

  it("returns a different id on each call", () => {
    const first = newObjectId();
    const second = newObjectId();

    expect(first).toMatch(UUID_V4);
    expect(second).toMatch(UUID_V4);
    expect(first).not.toBe(second);
  });

  it("returns an id when randomUUID is absent", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });

    expect(newObjectId()).toMatch(UUID_V4);
  });
});
