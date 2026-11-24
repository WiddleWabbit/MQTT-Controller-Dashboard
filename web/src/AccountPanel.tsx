import { useEffect } from "react";

/**
 * Login button, or log out once a session is open.
 *
 * The password fields live in {@link AccountDialog}. The rail and the
 * phone settings page only keep the button.
 *
 * @param props - Where the control sits, and the two actions.
 * @param props.place - `rail` hides the word until the rail opens. `page` shows it.
 * @param props.authenticated - Whether a session cookie is live.
 * @param props.onOpen - Opens the account dialog.
 * @param props.onLogout - Deletes the session.
 * @returns The account control.
 */
export function AccountPanel(props: {
  place: "rail" | "page";
  authenticated: boolean;
  onOpen: () => void;
  onLogout: () => void;
}) {
  if (props.authenticated) {
    return (
      <div className="account account-in">
        <span className="account-mark" aria-hidden="true">
          <PersonIcon />
        </span>
        <form
          className={props.place === "rail" ? "rail-extra" : undefined}
          onSubmit={(event) => {
            event.preventDefault();
            props.onLogout();
          }}
        >
          <button type="submit">Log out</button>
        </form>
      </div>
    );
  }
  return (
    <div className="account">
      <button type="button" className="account-open" aria-label="Log in" onClick={() => props.onOpen()}>
        <span className="account-mark" aria-hidden="true">
          <LoginIcon />
        </span>
        <span className={props.place === "rail" ? "rail-label" : "account-label"}>Log in</span>
      </button>
    </div>
  );
}

/**
 * Card for the first password or for a later login.
 *
 * Before the session reply, the card waits. A veil click, Cancel, or
 * Escape closes it. The caller switches the fields when login reports
 * that setup is still required, or when setup finds an account.
 *
 * @param props - Which fields to show, and the submit handlers.
 * @param props.setupRequired - True before the first account. Null until the session reply.
 * @param props.message - Login or setup error text.
 * @param props.onLogin - Posts the password.
 * @param props.onSetup - Posts the password and optional setup token.
 * @param props.onCancel - Closes the card.
 * @returns The dialog.
 */
export function AccountDialog(props: {
  setupRequired: boolean | null;
  message: string;
  onLogin: (password: string) => void;
  onSetup: (password: string, setupToken: string) => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        props.onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onCancel]);

  let title = "Account";
  if (props.setupRequired === true) {
    title = "Create account";
  } else if (props.setupRequired === false) {
    title = "Log in";
  }
  return (
    <div className="account-lightbox" onClick={() => props.onCancel()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          if (props.setupRequired === true) {
            props.onSetup(String(data.get("password") ?? ""), String(data.get("setup_token") ?? ""));
            return;
          }
          if (props.setupRequired === false) {
            props.onLogin(String(data.get("password") ?? ""));
          }
        }}
      >
        <h2 id="account-title">{title}</h2>
        {props.setupRequired === null ? <p>Checking the account.</p> : null}
        {props.setupRequired === true ? (
          <>
            <label>
              First password
              <input name="password" type="password" autoComplete="new-password" autoFocus />
            </label>
            <label>
              Setup token
              <input name="setup_token" autoComplete="off" />
            </label>
          </>
        ) : null}
        {props.setupRequired === false ? (
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" autoFocus />
          </label>
        ) : null}
        {props.message ? <p className="warn">{props.message}</p> : null}
        <div className="actions">
          <button type="button" className="ghost" onClick={() => props.onCancel()}>
            Cancel
          </button>
          {props.setupRequired === null ? null : (
            <button type="submit" className="primary">
              {props.setupRequired ? "Create account" : "Log in"}
            </button>
          )}
        </div>
      </form>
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
