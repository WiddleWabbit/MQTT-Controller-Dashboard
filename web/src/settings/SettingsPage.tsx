import { useEffect, useState } from "react";
import type { SiteSettings } from "../schedules/form";
import type { YardStyle } from "../yard/appearance";
import { siteRequest, type SiteRequest } from "./site";

/**
 * Show the household time zone and coordinates.
 *
 * Logged-out visitors can read the stored values. Signed-in operators
 * save them with `PUT /api/site`. Both coordinates are sent, or neither.
 *
 * The style select is local to this browser. It is not part of the site form
 * and it stays available while signed out.
 *
 * @param props - The stored site, the yard style, and the save callback.
 * @returns The settings card.
 */
export function SettingsPage(props: {
  site: SiteSettings;
  authenticated: boolean;
  notice?: string;
  style: YardStyle;
  onStyle: (style: YardStyle) => void;
  onSave: (body: SiteRequest) => void;
}) {
  return (
    <main className="page">
      <header className="top">
        <h1>Settings</h1>
      </header>
      {props.site.timezone === "UTC" ? (
        <p className="banner">Watering times are UTC until a time zone is set.</p>
      ) : null}
      {props.notice ? <p className="notice">{props.notice}</p> : null}
      <label>
        Style
        <select
          aria-label="Style"
          value={props.style}
          onChange={(event) => props.onStyle(event.target.value === "pale" ? "pale" : "infographic")}
        >
          <option value="infographic">Infographic</option>
          <option value="pale">Pale</option>
        </select>
      </label>
      {props.authenticated ? (
        <SiteForm site={props.site} onSave={props.onSave} />
      ) : (
        <SiteReadout site={props.site} />
      )}
    </main>
  );
}

function SiteReadout(props: { site: SiteSettings }) {
  return (
    <>
      <p>Time zone {props.site.timezone}</p>
      <p>Latitude {shown(props.site.latitude)}</p>
      <p>Longitude {shown(props.site.longitude)}</p>
    </>
  );
}

function SiteForm(props: { site: SiteSettings; onSave: (body: SiteRequest) => void }) {
  const [timezone, setTimezone] = useState(props.site.timezone);
  const [latitude, setLatitude] = useState(shownField(props.site.latitude));
  const [longitude, setLongitude] = useState(shownField(props.site.longitude));
  const [error, setError] = useState("");
  useEffect(() => {
    setTimezone(props.site.timezone);
    setLatitude(shownField(props.site.latitude));
    setLongitude(shownField(props.site.longitude));
    setError("");
  }, [props.site.timezone, props.site.latitude, props.site.longitude]);
  return (
    <form
      className="schedule-form"
      onSubmit={(event) => {
        event.preventDefault();
        const result = siteRequest({ timezone, latitude, longitude });
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setError("");
        props.onSave(result);
      }}
    >
      <label>
        Time zone
        <input
          aria-label="Time zone"
          placeholder="Australia/Sydney"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
        />
      </label>
      <label>
        Latitude
        <input
          aria-label="Latitude"
          value={latitude}
          onChange={(event) => setLatitude(event.target.value)}
        />
      </label>
      <label>
        Longitude
        <input
          aria-label="Longitude"
          value={longitude}
          onChange={(event) => setLongitude(event.target.value)}
        />
      </label>
      {error !== "" ? <p className="warn">{error}</p> : null}
      <button type="submit">Save site</button>
    </form>
  );
}

/**
 * Format a stored coordinate for the read-only page.
 *
 * @param value - Degrees, or null when unset.
 * @returns The number, or `not set`.
 */
function shown(value: number | null): string {
  return value === null ? "not set" : String(value);
}

/**
 * Format a stored coordinate for an input.
 *
 * @param value - Degrees, or null when unset.
 * @returns The number, or an empty field.
 */
function shownField(value: number | null): string {
  return value === null ? "" : String(value);
}
