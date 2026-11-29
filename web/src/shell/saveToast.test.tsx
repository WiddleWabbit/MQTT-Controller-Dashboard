import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { deletedToast, dismissAfter, errorToast, savedToast, SaveToast, toastHold } from "./saveToast";

describe("saveToast", () => {
  it("names a save and a delete in green", () => {
    expect(savedToast(1)).toEqual({ id: 1, tone: "ok", text: "Saved" });
    expect(deletedToast(4)).toEqual({ id: 4, tone: "ok", text: "Deleted" });
  });

  it("keeps the refusal sentence", () => {
    expect(errorToast(2, "That yard was not accepted.")).toEqual({
      id: 2,
      tone: "error",
      text: "That yard was not accepted.",
    });
  });

  it("holds a success for less time than an error", () => {
    expect(toastHold("ok")).toBeLessThan(toastHold("error"));
    expect(toastHold("ok")).toBe(2200);
    expect(toastHold("error")).toBe(6000);
    expect(dismissAfter("ok")).toBe(toastHold("ok") + 400);
    expect(dismissAfter("error")).toBe(toastHold("error") + 400);
  });
});

describe("SaveToast", () => {
  it("says Saved in green", () => {
    const html = renderToStaticMarkup(<SaveToast toast={savedToast(1)} onDismiss={() => undefined} />);
    expect(html).toContain('class="toast ok"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Saved");
    expect(html).toContain("--toast-hold:2200ms");
  });

  it("says the error in red", () => {
    const html = renderToStaticMarkup(
      <SaveToast toast={errorToast(2, "That yard was not accepted.")} onDismiss={() => undefined} />,
    );
    expect(html).toContain('class="toast error"');
    expect(html).toContain('role="status"');
    expect(html).toContain("That yard was not accepted.");
    expect(html).toContain("--toast-hold:6000ms");
  });

  it("renders nothing when there is no result", () => {
    expect(renderToStaticMarkup(<SaveToast toast={null} onDismiss={() => undefined} />)).toBe("");
  });
});
