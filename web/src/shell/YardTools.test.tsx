import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YardTools } from "./YardTools";

describe("YardTools", () => {
  it("shows North, the schedule toggle, and the pencil when editing is available", () => {
    const html = renderToStaticMarkup(
      <YardTools
        canEdit
        editing={false}
        schedulesOpen
        north={0}
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(html.indexOf('aria-label="North"')).toBeGreaterThanOrEqual(0);
    expect(html.indexOf('aria-label="North"')).toBeLessThan(html.indexOf('aria-label="Schedules"'));
    expect(html.indexOf('aria-label="Schedules"')).toBeLessThan(html.indexOf('aria-label="Edit yard"'));
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("rotate(60.0deg)");
  });

  it("keeps North when the pencil is hidden and turns the needle with the heading", () => {
    const closed = renderToStaticMarkup(
      <YardTools
        canEdit={false}
        editing={false}
        schedulesOpen={false}
        north={90}
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(closed).toContain('aria-label="North"');
    expect(closed).toContain('aria-pressed="false"');
    expect(closed).not.toContain("Edit yard");
    expect(closed).not.toContain("rotate(60.0deg)");
    const editing = renderToStaticMarkup(
      <YardTools
        canEdit
        editing
        schedulesOpen={false}
        north={0}
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(editing).not.toContain("Edit yard");
    expect(editing).toContain('aria-label="North"');
    expect(editing).toContain('aria-label="Schedules"');
  });

  it("shows a notice under the buttons", () => {
    const html = renderToStaticMarkup(
      <YardTools
        canEdit={false}
        editing={false}
        schedulesOpen={false}
        north={0}
        notice="Log in to set north."
        onEdit={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(html).toContain("Log in to set north.");
  });
});
