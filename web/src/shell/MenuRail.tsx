import { useState, type ReactNode } from "react";
import { AccountPanel } from "../AccountPanel";
import type { WalkType } from "../yard/walk";

/** One destination on the icon rail. */
const ITEMS: readonly { id: "yard" | WalkType | "hardware" | "schedules" | "reports" | "settings"; label: string }[] = [
  { id: "yard", label: "Yard" },
  { id: "tank", label: "Tanks" },
  { id: "zone", label: "Zones" },
  { id: "pump", label: "Pumps" },
  { id: "controller", label: "Controllers" },
  { id: "hardware", label: "Hardware" },
  { id: "schedules", label: "Schedules" },
  { id: "reports", label: "Reports" },
  { id: "settings", label: "Settings" },
];

/**
 * Icon rail for the yard pages.
 *
 * Hover or keyboard focus widens it and shows the names. A pointer
 * click shuts it until the pointer leaves, so the open card stays
 * visible. The account control sits above the broker dot. The rail
 * itself stays opaque.
 *
 * @param props - The open page, the broker, and the account handlers.
 * @returns The left rail.
 */
export function MenuRail(props: {
  page: string;
  /** Null while the first snapshot has not arrived. */
  connected: boolean | null;
  authenticated: boolean;
  message: string;
  onSelect: (page: "yard" | WalkType | "hardware" | "schedules" | "reports" | "settings") => void;
  onLogin: (password: string) => void;
  onSetup: (password: string, setupToken: string) => void;
  onLogout: () => void;
}) {
  const broker = props.connected === null ? "Waiting for the dashboard." : props.connected ? "Broker connected" : "Broker disconnected";
  const [shut, setShut] = useState(false);
  return (
    <aside
      className={shut ? "sidebar sidebar-shut" : "sidebar"}
      aria-label="Watering"
      onMouseLeave={() => setShut(false)}
    >
      <p className="brand">
        <span className="mark" aria-hidden="true">
          <MarkIcon />
        </span>
        <span className="rail-label">Watering</span>
      </p>
      <nav className="nav">
        {ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={item.label}
            aria-current={props.page === item.id ? "page" : undefined}
            onClick={(event) => {
              props.onSelect(item.id);
              event.currentTarget.blur();
              setShut(true);
            }}
          >
            <span className="ico" aria-hidden="true">
              <ItemIcon id={item.id} />
            </span>
            <span className="rail-label">{item.label}</span>
          </button>
        ))}
      </nav>
      <AccountPanel
        authenticated={props.authenticated}
        message={props.message}
        onLogin={props.onLogin}
        onSetup={props.onSetup}
        onLogout={props.onLogout}
      />
      <p className="broker" title={broker}>
        <span className={props.connected === true ? "broker-dot ok" : "broker-dot"} />
        <span className="rail-label">{broker}</span>
      </p>
    </aside>
  );
}

/**
 * Blue mark at the top of the rail.
 *
 * @returns A small diamond.
 */
function MarkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <path d="M9 2.2l6 3.2v7.2L9 15.8 3 12.6V5.4L9 2.2z" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

/**
 * Line icon for one rail item.
 *
 * @param props - Which item.
 * @returns The icon.
 */
function ItemIcon(props: { id: (typeof ITEMS)[number]["id"] }) {
  const common = { width: 18, height: 18, viewBox: "0 0 18 18", fill: "none" } as const;
  const icons: Record<(typeof ITEMS)[number]["id"], ReactNode> = {
    yard: (
      <svg {...common}>
        <path d="M3 12.5l6-8 6 8" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M5 12.5V15h8v-2.5" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    ),
    tank: (
      <svg {...common}>
        <rect x="4" y="3" width="10" height="12" rx="2" stroke="currentColor" strokeWidth="1.6" />
        <path d="M4 9h10" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    ),
    zone: (
      <svg {...common}>
        <rect x="3" y="3" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.6" />
        <rect x="10" y="3" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.6" />
        <rect x="3" y="10" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.6" />
        <rect x="10" y="10" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    ),
    pump: (
      <svg {...common}>
        <circle cx="9" cy="9" r="3" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9 2.5v2.2M9 13.3v2.2M2.5 9h2.2M13.3 9h2.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    ),
    controller: (
      <svg {...common}>
        <rect x="3" y="4" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.6" />
        <path d="M6 8h.01M6 11h.01M9 8h3M9 11h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    ),
    hardware: (
      <svg {...common}>
        <path d="M4 13V5h6l4 4v4H4z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    ),
    schedules: (
      <svg {...common}>
        <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9 6v3.2L11.2 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    ),
    reports: (
      <svg {...common}>
        <path d="M3.5 14.5V4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M3.5 14.5H15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M6.2 14.5V9.2M9.2 14.5V6.4M12.2 14.5v-3.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    ),
    settings: (
      <svg {...common}>
        <circle cx="9" cy="9" r="2.2" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9 2.8v2M9 13.2v2M2.8 9h2M13.2 9h2M4.4 4.4l1.4 1.4M12.2 12.2l1.4 1.4M13.6 4.4l-1.4 1.4M5.8 12.2l-1.4 1.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    ),
  };
  return icons[props.id];
}
