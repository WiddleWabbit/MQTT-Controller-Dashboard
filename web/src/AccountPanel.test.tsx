import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountDialog, AccountPanel } from "./AccountPanel";

describe("AccountDialog", () => {
  it("asks for the first password and the setup token before an account exists", () => {
    const html = renderToStaticMarkup(
      <AccountDialog
        setupRequired={true}
        message=""
        onLogin={() => undefined}
        onSetup={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Create account");
    expect(html).toContain("First password");
    expect(html).toContain("Setup token");
    expect(html).toContain(">Cancel<");
    expect(html).not.toContain("Log in");
    expect(html).not.toContain('name="prefix"');
  });

  it("asks for the password once an account exists", () => {
    const html = renderToStaticMarkup(
      <AccountDialog
        setupRequired={false}
        message="That password was not accepted."
        onLogin={() => undefined}
        onSetup={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain("Log in");
    expect(html).toContain("Password");
    expect(html).toContain(">Cancel<");
    expect(html).toContain("That password was not accepted.");
    expect(html).not.toContain("First password");
    expect(html).not.toContain("Setup token");
    expect(html).not.toContain("Create account");
  });

  it("shows neither form until the session says whether setup is required", () => {
    const html = renderToStaticMarkup(
      <AccountDialog
        setupRequired={null}
        message=""
        onLogin={() => undefined}
        onSetup={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain("Checking the account.");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("Create account");
    expect(html).not.toContain("Log in");
  });
});

describe("AccountPanel", () => {
  it("keeps the rail to a login button", () => {
    const html = renderToStaticMarkup(
      <AccountPanel place="rail" authenticated={false} onOpen={() => undefined} onLogout={() => undefined} />,
    );
    expect(html).toContain('aria-label="Log in"');
    expect(html).not.toContain("<input");
    expect(html).not.toContain("First password");
    expect(html).not.toContain("Setup token");
  });

  it("keeps the settings page to a login button", () => {
    const html = renderToStaticMarkup(
      <AccountPanel place="page" authenticated={false} onOpen={() => undefined} onLogout={() => undefined} />,
    );
    expect(html).toContain("Log in");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("First password");
    expect(html).not.toContain("Setup token");
  });

  it("offers log out once a session is open", () => {
    const html = renderToStaticMarkup(
      <AccountPanel place="page" authenticated={true} onOpen={() => undefined} onLogout={() => undefined} />,
    );
    expect(html).toContain("Log out");
    expect(html).not.toContain("Log in");
    expect(html).not.toContain('role="dialog"');
  });
});
