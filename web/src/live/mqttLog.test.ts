import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LOG_POLL_MS,
  controllerLogPath,
  logEmptySentence,
  nextLogView,
  objectLogPath,
  pollMqttLog,
  logPlaceholder,
  slotLogPath,
  toggleLogDirection,
  toggleLogSlot,
  visibleLogLines,
} from "./mqttLog";
import type { MqttLogLine } from "./types";

/** One stored line, with the payload as the only varying field. */
function line(payload: string, direction: "in" | "out" = "in"): MqttLogLine {
  return {
    received_at: 1_700_000_000_000,
    direction,
    topic: "watering/slot/1/pump",
    payload,
    object_id: "pump-house",
  };
}

/** A JSON log document. */
function document(messages: MqttLogLine[], status = 200): Response {
  return new Response(JSON.stringify({ messages }), { status });
}

describe("log paths", () => {
  it("builds the slot and object reads", () => {
    expect(LOG_POLL_MS).toBe(30_000);
    expect(slotLogPath("watering", 2)).toBe("/api/controllers/watering/slots/2/log");
    expect(slotLogPath("a b", 1)).toBe("/api/controllers/a%20b/slots/1/log");
    expect(objectLogPath("pump house")).toBe("/api/objects/pump%20house/log");
    expect(controllerLogPath("watering", null)).toBe("/api/controllers/watering/log");
    expect(controllerLogPath("a b", 4)).toBe("/api/controllers/a%20b/log?slot=4");
  });
});

describe("visibleLogLines", () => {
  const lines = [line("on", "in"), line("1 on", "out"), line("off", "in")];

  it("keeps every line, in order, when neither mark is lit", () => {
    expect(visibleLogLines(lines, "all")).toEqual(lines);
  });

  it("keeps only inbound lines", () => {
    expect(visibleLogLines(lines, "in").map((item) => item.payload)).toEqual(["on", "off"]);
  });

  it("keeps only outbound lines", () => {
    expect(visibleLogLines(lines, "out").map((item) => item.payload)).toEqual(["1 on"]);
  });

  it("returns nothing when the loaded lines are the other direction", () => {
    expect(visibleLogLines([line("on", "in")], "out")).toEqual([]);
  });
});

describe("toggleLogDirection", () => {
  it("lights a mark, and the same mark again clears it", () => {
    expect(toggleLogDirection("all", "in")).toBe("in");
    expect(toggleLogDirection("in", "in")).toBe("all");
    expect(toggleLogDirection("all", "out")).toBe("out");
    expect(toggleLogDirection("out", "out")).toBe("all");
  });

  it("switches from inbound to outbound", () => {
    expect(toggleLogDirection("in", "out")).toBe("out");
  });
});

describe("toggleLogSlot", () => {
  it("opens a bay, and the same cell again returns to every bay", () => {
    expect(toggleLogSlot(null, 2)).toBe(2);
    expect(toggleLogSlot(2, 2)).toBeNull();
    expect(toggleLogSlot(2, 4)).toBe(4);
  });
});

describe("logPlaceholder", () => {
  it("hides the empty sentence while an error is showing", () => {
    const held = logPlaceholder([line("on")], "out", false, "The log could not be loaded.");
    expect(held.shown).toEqual([]);
    expect(held.empty).toBeNull();
  });

  it("names a direction only when the read succeeded and nothing matches", () => {
    expect(logPlaceholder([line("on", "out")], "in", false, "").empty).toBe("No in messages.");
  });
});

describe("logEmptySentence", () => {
  it("says there are no messages when the read itself is empty", () => {
    expect(logEmptySentence("all", false, 0)).toBe("No messages.");
    expect(logEmptySentence("in", false, 0)).toBe("No messages.");
  });

  it("names the direction when the read has only the other way", () => {
    expect(logEmptySentence("in", false, 3)).toBe("No in messages.");
    expect(logEmptySentence("out", false, 3)).toBe("No out messages.");
  });

  it("names the slot when that bay's read is empty", () => {
    expect(logEmptySentence("all", true, 0)).toBe("No messages for this slot.");
    expect(logEmptySentence("out", true, 0)).toBe("No messages for this slot.");
  });

  it("names the direction and the slot when that bay has only the other way", () => {
    expect(logEmptySentence("in", true, 2)).toBe("No in messages for this slot.");
    expect(logEmptySentence("out", true, 2)).toBe("No out messages for this slot.");
  });
});

describe("nextLogView", () => {
  const kept = [line("off")];

  it("replaces the lines on a successful read", () => {
    expect(nextLogView(kept, { ok: true, messages: [line("on")] })).toEqual({
      messages: [line("on")],
      error: "",
    });
  });

  it("keeps the lines already shown when a later read fails", () => {
    expect(nextLogView(kept, { ok: false }).messages).toEqual(kept);
    expect(nextLogView(kept, { ok: false }).error).toBe("The log could not be loaded.");
  });

  it("clears the error after the next successful read", () => {
    const failed = nextLogView(kept, { ok: false });
    expect(nextLogView(failed.messages, { ok: true, messages: [line("on")] }).error).toBe("");
  });
});

describe("pollMqttLog", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads immediately and again 30 seconds later, then stops", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const seen: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      calls.push(url);
      return Promise.resolve(document([line(String(calls.length))]));
    });
    const stop = pollMqttLog(
      "/api/objects/pump/log",
      (lines) => {
        seen.push(lines[0]?.payload ?? "");
      },
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["/api/objects/pump/log"]);
    expect(seen).toEqual(["1"]);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(seen).toEqual(["1", "2"]);

    stop();
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    expect(calls).toHaveLength(2);
  });

  it("drops a reply that arrives after the pane closes", async () => {
    vi.useFakeTimers();
    let resolve: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    const seen: number[] = [];
    const stop = pollMqttLog(
      "/api/controllers/watering/slots/1/log",
      (lines) => seen.push(lines.length),
      () => undefined,
    );
    stop();
    resolve(document([line("late")]));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([]);
  });

  it("ignores an older reply once a newer read has started", async () => {
    vi.useFakeTimers();
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      () =>
        new Promise<Response>((done) => {
          pending.push(done);
        }),
    );
    const seen: string[] = [];
    const stop = pollMqttLog(
      "/api/objects/pump/log",
      (lines) => {
        seen.push(lines[0]?.payload ?? "");
      },
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    expect(pending).toHaveLength(2);
    pending[1]?.(document([line("new")]));
    await vi.advanceTimersByTimeAsync(0);
    pending[0]?.(document([line("old")]));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(["new"]);
    stop();
  });

  it("reports a failed read and an empty document", async () => {
    vi.useFakeTimers();
    const kinds = ["missing", "empty", "offline"];
    vi.stubGlobal("fetch", () => {
      const kind = kinds.shift() ?? "extra";
      if (kind === "missing") {
        return Promise.resolve(new Response("no", { status: 404 }));
      }
      if (kind === "empty") {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
      }
      return Promise.reject(new Error(kind));
    });
    const seen: MqttLogLine[][] = [];
    const errors: number[] = [];
    const stop = pollMqttLog(
      "/api/objects/pump/log",
      (lines) => seen.push(lines),
      () => errors.push(1),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([]);
    expect(errors).toEqual([1]);

    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    expect(seen).toEqual([[]]);
    expect(errors).toEqual([1]);

    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    expect(errors).toEqual([1, 1]);
    expect(seen).toEqual([[]]);
    stop();
  });
});
