import { useEffect, useState } from "react";
import type { MqttLogLine } from "./types";

/** How often an open log pane reads the newest lines. */
export const LOG_POLL_MS = 30_000;

/** Sentence shown when a log read fails. */
export const LOG_LOAD_ERROR = "The log could not be loaded.";

/**
 * Path for one controller bay.
 *
 * @param prefix - Controller topic prefix.
 * @param slot - Motherboard slot, 1-based.
 * @returns The slot log URL path.
 */
export function slotLogPath(prefix: string, slot: number): string {
  return `/api/controllers/${encodeURIComponent(prefix)}/slots/${slot}/log`;
}

/**
 * Path for one yard object, across slots.
 *
 * @param objectId - Layout object id.
 * @returns The object log URL path.
 */
export function objectLogPath(objectId: string): string {
  return `/api/objects/${encodeURIComponent(objectId)}/log`;
}

/**
 * Path for every MQTT line on one controller.
 *
 * A null slot is the whole prefix. A slot is that bay only, still the
 * newest 200 rather than a filter of the mixed list.
 *
 * @param prefix - Controller topic prefix.
 * @param slot - Motherboard slot, or null for every bay.
 * @returns The controller log URL path.
 */
export function controllerLogPath(prefix: string, slot: number | null): string {
  const path = `/api/controllers/${encodeURIComponent(prefix)}/log`;
  if (slot === null) {
    return path;
  }
  return `${path}?slot=${slot}`;
}

/** One finished read. A failure leaves the lines already on screen. */
export type LogRead = { ok: true; messages: MqttLogLine[] } | { ok: false };

/**
 * Fold one read into the lines already shown.
 *
 * A failed read keeps those lines and sets the load sentence. A successful
 * read replaces them and clears the sentence.
 *
 * @param current - Lines on screen before this read.
 * @param result - The finished read.
 * @returns The next lines and the error sentence.
 */
export function nextLogView(
  current: MqttLogLine[],
  result: LogRead,
): { messages: MqttLogLine[]; error: string } {
  if (!result.ok) {
    return { messages: current, error: LOG_LOAD_ERROR };
  }
  return { messages: result.messages, error: "" };
}

/**
 * Read the log now, then every {@link LOG_POLL_MS}, until the caller stops.
 *
 * The first read starts immediately. A reply from an older read, or from a
 * read that finishes after stop, is dropped. A failed response or a thrown
 * fetch calls `onError` and does not call `onMessages`. A document with no
 * `messages` field is an empty list.
 *
 * @param path - Slot or object log path.
 * @param onMessages - Receives the newest lines.
 * @param onError - Called when that read fails.
 * @returns Stops the timer and drops any reply still in flight.
 */
export function pollMqttLog(
  path: string,
  onMessages: (lines: MqttLogLine[]) => void,
  onError: () => void,
): () => void {
  let stopped = false;
  let generation = 0;

  const load = (): void => {
    if (stopped) {
      return;
    }
    const ticket = ++generation;
    void fetch(path, { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("log");
        }
        const body = (await response.json()) as { messages?: MqttLogLine[] };
        return body.messages ?? [];
      })
      .then((lines) => {
        if (stopped || ticket !== generation) {
          return;
        }
        onMessages(lines);
      })
      .catch(() => {
        if (stopped || ticket !== generation) {
          return;
        }
        onError();
      });
  };

  load();
  const timer = setInterval(load, LOG_POLL_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/**
 * Lines for one open log, refreshed while `path` is set.
 *
 * A null path means the pane is closed: no timer, and no lines. Changing
 * the path starts a new read immediately. A failed refresh keeps the
 * previous lines.
 *
 * @param path - Slot or object log path, or null when the pane is closed.
 * @returns The newest lines and the load sentence.
 */
export function useMqttLog(path: string | null): { messages: MqttLogLine[]; error: string } {
  const [messages, setMessages] = useState<MqttLogLine[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (path === null) {
      setMessages([]);
      setError("");
      return;
    }
    setMessages([]);
    setError("");
    return pollMqttLog(
      path,
      (lines) => {
        const next = nextLogView([], { ok: true, messages: lines });
        setMessages(next.messages);
        setError(next.error);
      },
      () => {
        setMessages((current) => nextLogView(current, { ok: false }).messages);
        setError(LOG_LOAD_ERROR);
      },
    );
  }, [path]);
  return { messages, error };
}
