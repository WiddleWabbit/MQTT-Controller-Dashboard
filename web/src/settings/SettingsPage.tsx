import { useEffect, useState } from "react";
import type { SiteSettings } from "../schedules/form";
import type { YardStyle } from "../yard/appearance";
import {
  HISTORY_YEARS,
  MQTT_WEEKS,
  OVERRIDE_SECONDS,
  PUMP_REPEAT_SECONDS,
  SOLENOID_REPEAT_SECONDS,
  WEATHER_INTERVAL_HOURS,
  failureLabel,
  fetchedLabel,
  historyLabel,
  messageLabel,
  overrideLabel,
  rainMinimumLabel,
  repeatLabel,
  siteRequest,
  timezoneChoices,
  timezoneLabel,
  weatherIntervalLabel,
  type SiteRequest,
} from "./site";

type SettingsTab = "site" | "weather" | "mqtt";

/**
 * Show the household site, the forecast, and the command repeats.
 *
 * Site, Weather, and MQTT are tabs on the full-width page. Logged-out
 * visitors can read the stored values. Signed-in operators save them with
 * `PUT /api/site`. Both coordinates are sent, or neither.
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
          <p className="lede">The household site, the forecast, and how often commands are repeated.</p>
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
        <p className="login-note">Log in to change the site, the weather, and the command settings. Style stays on this browser.</p>
      )}
      <div className="tabs" role="tablist" aria-label="Settings">
        <button type="button" role="tab" aria-selected={tab === "site"} onClick={() => setTab("site")}>
          Site
        </button>
        <button type="button" role="tab" aria-selected={tab === "weather"} onClick={() => setTab("weather")}>
          Weather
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
        <p>Time zone {timezoneLabel(props.site.timezone)}</p>
        <p>Latitude {shown(props.site.latitude)}</p>
        <p>Longitude {shown(props.site.longitude)}</p>
        <p>Keep history {historyLabel(props.site.history_years)}</p>
        <p className="site-note">Style is saved on this browser. Watering times use the time zone. Set both coordinates, or leave both empty. The yard light uses them.</p>
      </section>
      <section className="settings-block" role="tabpanel" aria-label="Weather" hidden={props.tab !== "weather"}>
        <WeatherCopy site={props.site} />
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
  const [weatherShown, setWeatherShown] = useState(props.site.weather_shown);
  const [weatherFetch, setWeatherFetch] = useState(props.site.weather_fetch);
  const [weatherInterval, setWeatherInterval] = useState(props.site.weather_interval_hours);
  const [weatherRain, setWeatherRain] = useState(String(props.site.weather_rain_mm));
  const [historyYears, setHistoryYears] = useState(props.site.history_years);
  const [mqttWeeks, setMqttWeeks] = useState(props.site.mqtt_retention_weeks);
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
    setWeatherShown(props.site.weather_shown);
    setWeatherFetch(props.site.weather_fetch);
    setWeatherInterval(props.site.weather_interval_hours);
    setWeatherRain(String(props.site.weather_rain_mm));
    setHistoryYears(props.site.history_years);
    setMqttWeeks(props.site.mqtt_retention_weeks);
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
          weatherShown,
          weatherFetch,
          weatherIntervalHours: weatherInterval,
          weatherRain,
          historyYears,
          mqttWeeks,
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
            <select aria-label="Time zone" value={timezone} onChange={(event) => setTimezone(event.target.value)}>
              {timezoneChoices(props.site.timezone).map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Latitude
            <input aria-label="Latitude" value={latitude} onChange={(event) => setLatitude(event.target.value)} />
          </label>
          <label>
            Longitude
            <input aria-label="Longitude" value={longitude} onChange={(event) => setLongitude(event.target.value)} />
          </label>
          <label>
            Keep history
            <select
              aria-label="Keep history"
              value={historyYears}
              onChange={(event) => setHistoryYears(Number(event.target.value))}
            >
              {HISTORY_YEARS.map((years) => (
                <option key={years} value={years}>
                  {historyLabel(years)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="site-note">Style is saved on this browser. Watering times use the time zone. Set both coordinates, or leave both empty. The yard light uses them.</p>
      </section>
      <section className="settings-block" role="tabpanel" aria-label="Weather" hidden={props.tab !== "weather"}>
        <p className="intro">The current hour is drawn on the yard. A new forecast replaces a stored reading only when that reading is supplied.</p>
        <div className="settings-cards">
          <article>
            <h3>Display</h3>
            <div className="settings-controls">
              <Buttons
                title="On the yard"
                label="Weather on the yard"
                value={weatherShown ? "show" : "hide"}
                options={[
                  { id: "show", label: "Show" },
                  { id: "hide", label: "Hide" },
                ]}
                onChange={(value) => setWeatherShown(value === "show")}
              />
              <label>
                Rain from
                <span className="measure">
                  <input
                    aria-label="Minimum rain on the yard"
                    inputMode="decimal"
                    value={weatherRain}
                    onChange={(event) => setWeatherRain(event.target.value)}
                  />
                  <span>mm</span>
                </span>
              </label>
            </div>
            <div className="settings-copy">
              <p className="note">{displayNote(weatherShown)}</p>
              <p className="note">Rain and storm need at least this much in the current hour. Less than that, or no rainfall figure, draws cloud.</p>
            </div>
          </article>
          <article>
            <h3>Forecast</h3>
            <div className="settings-controls">
              <Buttons
                title="Fetch"
                label="Fetching the forecast"
                value={weatherFetch ? "on" : "off"}
                options={[
                  { id: "on", label: "On" },
                  { id: "off", label: "Off" },
                ]}
                onChange={(value) => setWeatherFetch(value === "on")}
              />
              <Buttons
                title="Every"
                label="Forecast fetch"
                value={String(weatherInterval)}
                options={WEATHER_INTERVAL_HOURS.map((hours) => ({
                  id: String(hours),
                  label: weatherIntervalLabel(hours),
                }))}
                onChange={(value) => setWeatherInterval(Number(value))}
              />
            </div>
            <div className="settings-copy">
              <p className="note">{fetchNote(weatherFetch)}</p>
              <p className="note">The forecast uses the latitude, longitude, and time zone on Site.</p>
              <p className="note">Last fetched {fetchedLabel(props.site.weather_fetched_at, props.site.timezone)}</p>
              <FailureNote site={props.site} />
              <p className="note">Weather data by Open-Meteo.com</p>
            </div>
          </article>
        </div>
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
          <article>
            <h3>Messages</h3>
            <div className="settings-controls">
              <label>
                Keep messages
                <select
                  aria-label="Keep messages"
                  value={mqttWeeks}
                  onChange={(event) => setMqttWeeks(Number(event.target.value))}
                >
                  {MQTT_WEEKS.map((weeks) => (
                    <option key={weeks} value={weeks}>
                      {messageLabel(weeks)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="settings-copy">
              <p className="note">Inbound reports and outbound commands older than this are deleted. Readings and runs use the history setting on Site.</p>
            </div>
          </article>
        </div>
      </section>
      {error !== "" ? <p className="warn">{error}</p> : null}
    </form>
  );
}

/**
 * Show the last failed forecast attempt.
 *
 * @param props - The stored site.
 * @param props.site - Includes the failure time and the short reason.
 * @returns The sentence, or nothing when the last attempt was accepted.
 */
function FailureNote(props: { site: SiteSettings }) {
  const text = failureLabel(props.site.weather_failed_at, props.site.timezone, props.site.weather_failure);
  if (text === null) {
    return null;
  }
  return <p className="note">{text}</p>;
}

function WeatherCopy(props: { site: SiteSettings }) {
  return (
    <>
      <p className="intro">The current hour is drawn on the yard. A new forecast replaces a stored reading only when that reading is supplied.</p>
      <p>On the yard {props.site.weather_shown ? "Shown" : "Hidden"}</p>
      <p>Rain from {rainMinimumLabel(props.site.weather_rain_mm)}</p>
      <p>Fetching {props.site.weather_fetch ? "On" : "Off"}</p>
      <p>Every {weatherIntervalLabel(props.site.weather_interval_hours)}</p>
      <p>Last fetched {fetchedLabel(props.site.weather_fetched_at, props.site.timezone)}</p>
      <FailureNote site={props.site} />
      <p className="site-note">The forecast uses the latitude, longitude, and time zone on Site.</p>
      <p className="site-note">Weather data by Open-Meteo.com</p>
    </>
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
      <p>Keep messages {messageLabel(props.site.mqtt_retention_weeks)}</p>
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

function Buttons<T extends string>(props: {
  title: string;
  label: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <p className="note">{props.title}</p>
      <div className="choice" role="group" aria-label={props.label}>
        {props.options.map((option) => (
          <button key={option.id} type="button" aria-pressed={option.id === props.value} onClick={() => props.onChange(option.id)}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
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
 * Describe whether the current hour is drawn.
 *
 * @param shown - True when the yard uses the forecast.
 * @returns The note beside the display control.
 */
function displayNote(shown: boolean): string {
  if (shown) {
    return "The current hour is drawn on the yard: clear, cloud, rain, storm, or fog.";
  }
  return "The yard stays clear. The stored forecast is kept.";
}

/**
 * Describe whether a forecast is requested.
 *
 * @param fetchForecast - True when the interval is active.
 * @returns The note beside the fetch control.
 */
function fetchNote(fetchForecast: boolean): string {
  if (fetchForecast) {
    return "A forecast is requested on this interval, including when the process starts and the stored one is older than that.";
  }
  return "Fetching stays off. The stored forecast is kept.";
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
