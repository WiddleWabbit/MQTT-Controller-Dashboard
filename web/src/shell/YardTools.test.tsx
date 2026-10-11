import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YardTools } from "./YardTools";

describe("YardTools", () => {
  it("shows the schedule toggle and the pencil when editing is available", () => {
    const html = renderToStaticMarkup(
      <YardTools
        canEdit
        editing={false}
        schedulesOpen
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Schedules"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-label="Edit yard"');
  });

  it("hides the pencil when signed out, already editing, or the bar is closed", () => {
    const closed = renderToStaticMarkup(
      <YardTools
        canEdit={false}
        editing={false}
        schedulesOpen={false}
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
      />,
    );
    expect(closed).toContain('aria-pressed="false"');
    expect(closed).not.toContain("Edit yard");
    const editing = renderToStaticMarkup(
      <YardTools
        canEdit
        editing
        schedulesOpen={false}
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
      />,
    );
    expect(editing).not.toContain("Edit yard");
    expect(editing).toContain('aria-label="Schedules"');
  });
});
