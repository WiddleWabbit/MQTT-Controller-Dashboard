import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YardTools } from "./YardTools";

describe("YardTools", () => {
  it("shows the schedule toggle and the pencil on the yard page, and hides the compass", () => {
    const html = renderToStaticMarkup(
      <YardTools
        page="yard"
        canEdit
        editing={false}
        schedulesOpen
        north={0}
        zoomedIn={false}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(html).not.toContain('aria-label="North"');
    expect(html.indexOf('aria-label="Schedules"')).toBeLessThan(html.indexOf('aria-label="Edit yard"'));
    expect(html).toContain('aria-pressed="true"');
  });

  it("shows the compass only while the yard is being edited", () => {
    const closed = renderToStaticMarkup(
      <YardTools
        page="yard"
        canEdit={false}
        editing={false}
        schedulesOpen={false}
        north={90}
        zoomedIn={false}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(closed).not.toContain('aria-label="North"');
    expect(closed).toContain('aria-pressed="false"');
    expect(closed).not.toContain("Edit yard");
    const editing = renderToStaticMarkup(
      <YardTools
        page="yard"
        canEdit
        editing
        schedulesOpen={false}
        north={0}
        zoomedIn={false}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(editing).not.toContain("Edit yard");
    expect(editing.indexOf('aria-label="North"')).toBeLessThan(editing.indexOf('aria-label="Schedules"'));
    expect(editing).toContain("rotate(60.0deg)");
  });

  it("hides the yard pencil on any other page", () => {
    const html = renderToStaticMarkup(
      <YardTools
        page="tank"
        canEdit
        editing={false}
        schedulesOpen={false}
        north={0}
        zoomedIn={false}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(html).not.toContain("Edit yard");
    expect(html).not.toContain('aria-label="North"');
    expect(html).toContain('aria-label="Schedules"');
  });

  it("hides the schedule toggle on the controller page and on the full-width pages", () => {
    for (const page of ["controller", "schedules", "hardware"]) {
      const html = renderToStaticMarkup(
        <YardTools
          page={page}
          canEdit
          editing={false}
          schedulesOpen
          north={0}
          zoomedIn={false}
          onEdit={() => undefined}
          onToggleZoom={() => undefined}
          onToggleSchedules={() => undefined}
          onRotateNorth={() => undefined}
        />,
      );
      expect(html).not.toContain('aria-label="Schedules"');
    }
  });

  it("shows a notice under the buttons", () => {
    const html = renderToStaticMarkup(
      <YardTools
        page="yard"
        canEdit={false}
        editing={false}
        schedulesOpen={false}
        north={0}
        notice="Log in to set north."
        zoomedIn={false}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(html).toContain("Log in to set north.");
  });

  it("puts the close-up toggle left of the schedule clock on an object page", () => {
    const html = renderToStaticMarkup(
      <YardTools
        page="zone"
        canEdit={false}
        editing={false}
        schedulesOpen={false}
        zoomedIn
        north={0}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    const closeUp = html.indexOf('aria-label="Close-up"');
    const schedules = html.indexOf('aria-label="Schedules"');
    expect(closeUp).toBeGreaterThanOrEqual(0);
    expect(closeUp).toBeLessThan(schedules);
    expect(html.slice(closeUp, schedules)).toContain('aria-pressed="true"');
    expect(html.slice(schedules)).toContain('aria-pressed="false"');
  });

  it("shows only the close-up toggle on the controller page", () => {
    const html = renderToStaticMarkup(
      <YardTools
        page="controller"
        canEdit
        editing={false}
        schedulesOpen
        zoomedIn={false}
        north={0}
        onEdit={() => undefined}
        onToggleZoom={() => undefined}
        onToggleSchedules={() => undefined}
        onRotateNorth={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Close-up"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('aria-label="Schedules"');
    expect(html).not.toContain("Edit yard");
  });

  it("hides the close-up toggle away from the object pages", () => {
    for (const page of ["yard", "hardware", "schedules", "settings"]) {
      const html = renderToStaticMarkup(
        <YardTools
          page={page}
          canEdit
          editing={false}
          schedulesOpen={false}
          zoomedIn
          north={0}
          onEdit={() => undefined}
          onToggleZoom={() => undefined}
          onToggleSchedules={() => undefined}
          onRotateNorth={() => undefined}
        />,
      );
      expect(html).not.toContain('aria-label="Close-up"');
    }
  });
});
