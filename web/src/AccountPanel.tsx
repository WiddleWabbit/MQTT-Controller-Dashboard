/**
 * Login and first-time setup. Commands stay on the status page.
 *
 * The mark stays visible on the collapsed rail. The fields sit in
 * `.rail-extra` so the rail can clip them until hover or focus.
 *
 * @param props - Session and the two submit handlers.
 * @param props.authenticated - Whether a session cookie is live.
 * @param props.message - Login or setup error text.
 * @param props.onLogin - Posts the password.
 * @param props.onSetup - Posts the password and optional setup token.
 * @param props.onLogout - Deletes the session.
 * @returns The account controls.
 */
export function AccountPanel(props: {
  authenticated: boolean;
  message: string;
  onLogin: (password: string) => void;
  onSetup: (password: string, setupToken: string) => void;
  onLogout: () => void;
}) {
  return (
    <div className={props.authenticated ? "account account-in" : "account"}>
      <span className="account-mark" aria-hidden="true">
        {props.authenticated ? <PersonIcon /> : <LoginIcon />}
      </span>
      {props.authenticated ? (
        <form
          className="rail-extra"
          onSubmit={(event) => {
            event.preventDefault();
            props.onLogout();
          }}
        >
          <button type="submit">Log out</button>
        </form>
      ) : (
        <div className="rail-extra">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              props.onLogin(String(data.get("password") ?? ""));
            }}
          >
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" />
            </label>
            <button type="submit">Log in</button>
          </form>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              props.onSetup(String(data.get("password") ?? ""), String(data.get("setup_token") ?? ""));
            }}
          >
            <label>
              First password
              <input name="password" type="password" autoComplete="new-password" />
            </label>
            <label>
              Setup token
              <input name="setup_token" autoComplete="off" />
            </label>
            <button type="submit">Create account</button>
          </form>
          {props.message ? <p className="warn">{props.message}</p> : null}
        </div>
      )}
    </div>
  );
}

/**
 * Head and shoulders for a signed-in operator.
 *
 * @returns The icon.
 */
function PersonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <circle cx="9" cy="6.2" r="2.4" stroke="currentColor" strokeWidth="1.6" />
      <path d="M4.2 14.2c.8-2.3 2.5-3.4 4.8-3.4s4 .1 4.8 3.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Arrow into a door for a signed-out visitor.
 *
 * @returns The icon.
 */
function LoginIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <path d="M7 4H4.5A1.5 1.5 0 0 0 3 5.5v7A1.5 1.5 0 0 0 4.5 14H7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M8 9h7M12.2 6.2 15 9l-2.8 2.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
