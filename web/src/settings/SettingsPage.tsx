import { useEffect, useState } from "react";
import type { SiteSettings } from "../schedules/form";
import type { YardStyle } from "../yard/appearance";
import {
  OVERRIDE_SECONDS,
  PUMP_REPEAT_SECONDS,
  SOLENOID_REPEAT_SECONDS,
  overrideLabel,
  repeatLabel,
  siteRequest,
  type SiteRequest,
} from "./site";

type SettingsTab = "site" | "mqtt";

/**
 * Show the household site and the command repeats.
 *
 * Site and MQTT are tabs on the full-width page. Logged-out visitors can
 * read the stored values. Signed-in operators save them with `PUT /api/site`.
 * Both coordinates are sent, or neither.
 *
 * The style select is local to this browser. It is not part of the site
 * write and it stays available while signed out.
 *
 * @param props - The stored site, the yard style, and the save callback.
 * @param props.initialTab - Tab drawn on the first render. Defaults to Site.
 * @returns The settings page.
 */
export function SettingsPage(props: {
  site: SiteSettings;
  authenticated: boolean;
  notice?: string;
  style: YardStyle;
  onStyle: (style: YardStyle) => void;
  onSave: (body: SiteRequest) => void;
  /** Tab drawn on the first render. Defaults to Site. */
  initialTab?: SettingsTab;
}) {
  const [tab, setTab] = useState<SettingsTab>(props.initialTab ?? "site");
  return (
    <main className="page settings">
      <header className="settings-head">
        <div>
          <h1>Settings</h1>
          <p className="lede">The household site, and how often commands are repeated.</p>
        </div>
        {props.authenticated ? (
          <button type="submit" form="site-settings" className="save">
            Save
          </button>
        ) : null}
      </header>
      {props.site.timezone === "UTC" ? (
        <p className="banner">Watering times are UTC until a time zone is set.</p>
      ) : null}
      {props.notice ? <p className="notice">{props.notice}</p> : null}
      {props.authenticated ? null : (
        <p className="login-note">Log in to change the site and the command settings. Style stays on this browser.</p>
      )}
      <div className="tabs" role="tablist" aria-label="Settings">
        <button type="button" role="tab" aria-selected={tab === "site"} onClick={() => setTab("site")}>
          Site
        </button>
        <button type="button" role="tab" aria-selected={tab === "mqtt"} onClick={() => setTab("mqtt")}>
          MQTT
        </button>
      </div>
      {props.authenticated ? (
        <SettingsForm site={props.site} style={props.style} tab={tab} onStyle={props.onStyle} onSave={props.onSave} />
      ) : (
        <SettingsReadout site={props.site} style={props.style} tab={tab} onStyle={props.onStyle} />
      )}
    </main>
  );
}

function SettingsReadout(props: {
  site: SiteSettings;
  style: YardStyle;
  tab: SettingsTab;
  onStyle: (style: YardStyle) => void;
}) {
  return (
    <>
      <section className="settings-block" role="tabpanel" aria-label="Site" hidden={props.tab !== "site"}>
        <div className="site-fields">
          <StyleField style={props.style} onStyle={props.onStyle} />
        </div>
        <p>Time zone {props.site.timezone}</p>
        <p>Latitude {shown(props.site.latitude)}</p>
        <p>Longitude {shown(props.site.longitude)}</p>
        <p className="site-note">Style is saved on this browser. Watering times use the time zone. Set both coordinates, or leave both empty. The yard light uses them.</p>
      </section>
      <section className="settings-block" role="tabpanel" aria-label="MQTT" hidden={props.tab !== "mqtt"}>
        <MqttCopy site={props.site} />
      </section>
    </>
  );
}

function SettingsForm(props: {
  site: SiteSettings;
  style: YardStyle;
  tab: SettingsTab;
  onStyle: (style: YardStyle) => void;
  onSave: (body: SiteRequest) => void;
}) {
  const [timezone, setTimezone] = useState(props.site.timezone);
  const [latitude, setLatitude] = useState(shownField(props.site.latitude));
  const [longitude, setLongitude] = useState(shownField(props.site.longitude));
  const [pumpRepeat, setPumpRepeat] = useState(props.site.pump_repeat_seconds);
  const [pumpRepeatOff, setPumpRepeatOff] = useState(props.site.pump_repeat_off);
  const [solenoidRepeat, setSolenoidRepeat] = useState(props.site.solenoid_repeat_seconds);
  const [solenoidRepeatOff, setSolenoidRepeatOff] = useState(props.site.solenoid_repeat_off);
  const [overrideSeconds, setOverrideSeconds] = useState(props.site.override_seconds);
  const [error, setError] = useState("");
  useEffect(() => {
    setTimezone(props.site.timezone);
    setLatitude(shownField(props.site.latitude));
    setLongitude(shownField(props.site.longitude));
    setPumpRepeat(props.site.pump_repeat_seconds);
    setPumpRepeatOff(props.site.pump_repeat_off);
    setSolenoidRepeat(props.site.solenoid_repeat_seconds);
    setSolenoidRepeatOff(props.site.solenoid_repeat_off);
    setOverrideSeconds(props.site.override_seconds);
    setError("");
  }, [props.site]);
  return (
    <form
      id="site-settings"
      onSubmit={(event) => {
        event.preventDefault();
        const result = siteRequest({
          timezone,
          latitude,
          longitude,
          pumpRepeatSeconds: pumpRepeat,
          pumpRepeatOff,
          solenoidRepeatSeconds: solenoidRepeat,
          solenoidRepeatOff,
          overrideSeconds,
        });
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setError("");
        props.onSave(result);
      }}
    >
      <section className="settings-block" role="tabpanel" aria-label="Site" hidden={props.tab !== "site"}>
        <div className="site-fields">
          <StyleField style={props.style} onStyle={props.onStyle} />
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
            <input aria-label="Latitude" value={latitude} onChange={(event) => setLatitude(event.target.value)} />
          </label>
          <label>
            Longitude
            <input aria-label="Longitude" value={longitude} onChange={(event) => setLongitude(event.target.value)} />
          </label>
        </div>
        <p className="site-note">Style is saved on this browser. Watering times use the time zone. Set both coordinates, or leave both empty. The yard light uses them.</p>
      </section>
      <section className="settings-block" role="tabpanel" aria-label="MQTT" hidden={props.tab !== "mqtt"}>
        <p className="intro">A change still goes out at once. These settings are how often the same command is sent again, so a board does not turn a running output off on its own clock.</p>
        <div className="settings-cards">
          <article>
            <h3>Pumps</h3>
            <div className="settings-controls">
              <label>
                Repeat
                <select
                  aria-label="Pump command repeat"
                  value={pumpRepeat}
                  onChange={(event) => setPumpRepeat(Number(event.target.value))}
                >
                  {PUMP_REPEAT_SECONDS.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {repeatLabel(seconds)}
                    </option>
                  ))}
                </select>
              </label>
              <Choice label="Pump off commands" title="Off commands" value={pumpRepeatOff} onChange={setPumpRepeatOff} />
            </div>
            <div className="settings-copy">
              <p className="limit">The board turns every pump off 3 minutes after the last command it accepted. The repeat has to be shorter than that.</p>
              <p className="note">{pumpOffNote(pumpRepeatOff)}</p>
            </div>
          </article>
          <article>
            <h3>Solenoids</h3>
            <div className="settings-controls">
              <label>
                Repeat
                <select
                  aria-label="Solenoid command repeat"
                  value={solenoidRepeat}
                  onChange={(event) => setSolenoidRepeat(Number(event.target.value))}
                >
                  {SOLENOID_REPEAT_SECONDS.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {repeatLabel(seconds)}
                    </option>
                  ))}
                </select>
              </label>
              <Choice
                label="Solenoid commands while every zone is off"
                title="When all zones are off"
                value={solenoidRepeatOff}
                onChange={setSolenoidRepeatOff}
              />
            </div>
            <div className="settings-copy">
              <p className="limit">The board turns every solenoid off 15 minutes after the last command it accepted. The repeat has to be shorter than that. One command sets every zone on that module.</p>
              <p className="note">{solenoidOffNote(solenoidRepeatOff)}</p>
            </div>
          </article>
          <article>
            <h3>Overrides</h3>
            <div className="settings-controls">
              <label>
                Clear after
                <select
                  aria-label="Clear manual overrides after"
                  value={overrideSeconds === null ? "" : String(overrideSeconds)}
                  onChange={(event) => {
                    const text = event.target.value;
                    setOverrideSeconds(text === "" ? null : Number(text));
                  }}
                >
                  <option value="">Never</option>
                  {OVERRIDE_SECONDS.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {overrideLabel(seconds)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="settings-copy">
              <p className="note">{overrideNote(overrideSeconds)}</p>
            </div>
          </article>
        </div>
      </section>
      {error !== "" ? <p className="warn">{error}</p> : null}
    </form>
  );
}

function MqttCopy(props: { site: SiteSettings }) {
  return (
    <>
      <p className="intro">A change still goes out at once. These settings are how often the same command is sent again, so a board does not turn a running output off on its own clock.</p>
      <p>Pumps repeat {repeatLabel(props.site.pump_repeat_seconds)}</p>
      <p>Off commands {props.site.pump_repeat_off ? "Keep repeating" : "Send once"}</p>
      <p>Solenoids repeat {repeatLabel(props.site.solenoid_repeat_seconds)}</p>
      <p>When all zones are off {props.site.solenoid_repeat_off ? "Keep repeating" : "Send once"}</p>
      <p>Clear after {overrideLabel(props.site.override_seconds)}</p>
    </>
  );
}

function StyleField(props: { style: YardStyle; onStyle: (style: YardStyle) => void }) {
  return (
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
  );
}

function Choice(props: {
  label: string;
  title: string;
  value: boolean;
  onChange: (keep: boolean) => void;
}) {
  return (
    <div>
      <p className="note">{props.title}</p>
      <div className="choice" role="group" aria-label={props.label}>
        <button type="button" aria-pressed={props.value} onClick={() => props.onChange(true)}>
          Keep repeating
        </button>
        <button type="button" aria-pressed={!props.value} onClick={() => props.onChange(false)}>
          Send once
        </button>
      </div>
    </div>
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

/**
 * Describe what a pump off does on the periodic pass.
 *
 * @param repeatOff - True when offs keep repeating.
 * @returns The note beside the pump controls.
 */
function pumpOffNote(repeatOff: boolean): string {
  if (repeatOff) {
    return "Off is sent again on every repeat, for each pump that should be off. A lost off is sent again.";
  }
  return "Off goes out when the pump turns off. That pump then stays quiet until the next change. A pump that should stay on still repeats on.";
}

/**
 * Describe what an all-off solenoid mask does on the periodic pass.
 *
 * @param repeatOff - True when all-off masks keep repeating.
 * @returns The note beside the solenoid controls.
 */
function solenoidOffNote(repeatOff: boolean): string {
  if (repeatOff) {
    return "The all-off command is sent on every repeat.";
  }
  return "The all-off command goes out once. That module then stays quiet until a zone on it changes. Any command to the same board restarts its 15 minute timer, so a quiet module does not time out on its own.";
}

/**
 * Describe when a manual override is cleared.
 *
 * @param seconds - The stored limit, or null when it is kept.
 * @returns The note beside the override control.
 */
function overrideNote(seconds: number | null): string {
  if (seconds === null) {
    return "An override stays until Return to schedule. A schedule start or stop that includes that zone or pump still clears it. A tank sensor held off stays off until it is turned back on.";
  }
  return "Each hand On or Off, and each tank sensor held off, is cleared this long after it was set. A new command restarts that output's timer. A schedule edge that includes the zone or pump still clears it sooner. The zone or pump then follows the schedule. The tank sensor turns back on.";
}
