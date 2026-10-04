/**
 * Login and first-time setup. Commands stay on the status page.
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
  if (props.authenticated) {
    return (
      <form
        className="account"
        onSubmit={(event) => {
          event.preventDefault();
          props.onLogout();
        }}
      >
        <p className="ok">Signed in</p>
        <button type="submit">Log out</button>
      </form>
    );
  }
  return (
    <div className="account">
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
          props.onSetup(
            String(data.get("password") ?? ""),
            String(data.get("setup_token") ?? ""),
          );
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
  );
}
