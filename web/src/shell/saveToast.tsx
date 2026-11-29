/** Green for a stored write, red for a refusal. */
export type SaveToastTone = "ok" | "error";

/** One result. A new id restarts the fade. */
export type SaveToastValue = {
  id: number;
  tone: SaveToastTone;
  text: string;
};

const FADE_MS = 400;

/**
 * Green toast for a write that was stored.
 *
 * @param id - Identity that restarts the fade when a newer result arrives.
 * @returns The saved toast.
 */
export function savedToast(id: number): SaveToastValue {
  return { id, tone: "ok", text: "Saved" };
}

/**
 * Green toast for a write that removed something.
 *
 * @param id - Identity that restarts the fade when a newer result arrives.
 * @returns The deleted toast.
 */
export function deletedToast(id: number): SaveToastValue {
  return { id, tone: "ok", text: "Deleted" };
}

/**
 * Red toast that repeats the refusal sentence.
 *
 * @param id - Identity that restarts the fade when a newer result arrives.
 * @param text - The sentence already used for that refusal.
 * @returns The error toast.
 */
export function errorToast(id: number, text: string): SaveToastValue {
  return { id, tone: "error", text };
}

/**
 * How long the words stay before the fade-out starts.
 *
 * @param tone - Green leaves sooner than red.
 * @returns The hold, in milliseconds.
 */
export function toastHold(tone: SaveToastTone): number {
  if (tone === "ok") {
    return 2200;
  }
  return 6000;
}

/**
 * How long the toast stays mounted, including the fade-out.
 *
 * @param tone - Green leaves sooner than red.
 * @returns The hold plus the fade, in milliseconds.
 */
export function dismissAfter(tone: SaveToastTone): number {
  return toastHold(tone) + FADE_MS;
}

/**
 * One result at the top centre.
 *
 * Green says Saved or Deleted. Red repeats the refusal. It fades in at
 * once, then fades out. A click dismisses it sooner. A new id restarts
 * the fade.
 *
 * @param props - The current result, or null when nothing is showing.
 * @param props.toast - Words, tone, and the id that restarts the fade.
 * @param props.onDismiss - Called when the operator clicks the toast.
 * @returns The toast, or nothing.
 */
export function SaveToast(props: { toast: SaveToastValue | null; onDismiss: () => void }) {
  const toast = props.toast;
  if (toast === null) {
    return null;
  }
  return (
    <button
      key={toast.id}
      type="button"
      className={toast.tone === "ok" ? "toast ok" : "toast error"}
      role="status"
      style={{ ["--toast-hold" as string]: `${toastHold(toast.tone)}ms` }}
      onClick={props.onDismiss}
    >
      {toast.text}
    </button>
  );
}
