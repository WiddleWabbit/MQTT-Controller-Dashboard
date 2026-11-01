import type { ReactNode } from "react";

/** Pages the phone tabs and the account mark open. */
export type PhoneTab = "yard" | "schedules" | "hardware" | "settings";

/**
 * Chrome for the phone: a clock, the account mark, and Now, Week, Hardware.
 *
 * The yard is not mounted here. The caller supplies the page body.
 *
 * @param props - The open page and the page body.
 * @returns The phone frame.
 */
export function PhoneFrame(props: {
  page: string;
  clockLabel: string;
  onPage: (page: PhoneTab) => void;
  onAccount: () => void;
  children: ReactNode;
}) {
  const tab = props.page === "schedules" ? "schedules" : props.page === "hardware" || props.page === "controller" ? "hardware" : "yard";
  return (
    <div className="phone">
      <header className="phone-top">
        <div>
          <p className="phone-brand">Watering</p>
          {props.clockLabel === "" ? null : <p className="phone-meta">{props.clockLabel}</p>}
        </div>
        <button type="button" className="phone-avatar" aria-label="Account" onClick={props.onAccount}>
          <PersonIcon />
        </button>
      </header>
      <div className="phone-body">{props.children}</div>
      <nav className="phone-tabs" aria-label="Sections">
        <button type="button" aria-current={tab === "yard" ? "page" : undefined} onClick={() => props.onPage("yard")}>
          Now
        </button>
        <button type="button" aria-current={tab === "schedules" ? "page" : undefined} onClick={() => props.onPage("schedules")}>
          Week
        </button>
        <button type="button" aria-current={tab === "hardware" ? "page" : undefined} onClick={() => props.onPage("hardware")}>
          Hardware
        </button>
      </nav>
    </div>
  );
}

/**
 * Head and shoulders for the account mark.
 *
 * @returns The icon.
 */
function PersonIcon() {
  return (
    <svg viewBox="0 0 18 18" width="16" height="16" fill="none" aria-hidden="true">
      <circle cx="9" cy="6.5" r="2.3" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.2 14.2c.8-2.4 2.4-3.4 4.8-3.4s4 1 4.8 3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
