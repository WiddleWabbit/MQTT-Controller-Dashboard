import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MenuRail } from "./MenuRail";

const handlers = {
  onSelect: () => undefined,
  onOpenAccount: () => undefined,
  onLogout: () => undefined,
};

describe("MenuRail", () => {
  it("lists the yard pages and stays free of the frost class", () => {
    const html = renderToStaticMarkup(
      <MenuRail page="hardware" connected={true} authenticated={false} {...handlers} />,
    );
    for (const label of ["Yard", "Tanks", "Zones", "Pumps", "Controllers", "Hardware", "Schedules", "Reports", "Settings"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('class="sidebar"');
    expect(html).not.toContain("frost");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Hardware"');
    expect(html).toContain('title="Broker connected"');
    expect(html).toContain('aria-label="Log in"');
    expect(html).not.toContain("First password");
    expect(html).not.toContain("Setup token");
    expect(html).not.toContain("<input");
  });

  it("shows a signed-in account above a disconnected broker", () => {
    const html = renderToStaticMarkup(
      <MenuRail page="yard" connected={false} authenticated={true} {...handlers} />,
    );
    expect(html).toContain('class="account account-in"');
    expect(html).not.toContain("Signed in");
    expect(html).toContain("Log out");
    expect(html.indexOf("Log out")).toBeLessThan(html.indexOf('title="Broker disconnected"'));
  });
});
