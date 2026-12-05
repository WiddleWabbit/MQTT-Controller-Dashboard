/** Phase word from `P/slot/N/pump/now`. */
export type PumpPhase = "off" | "held" | "running" | "fault";

/** One `pump/now` sample. Flags are stored and not shown on the everyday card. */
export interface PumpNowSample {
  phase: PumpPhase;
  power_good: boolean;
  enabled: boolean;
  cycled: boolean;
  millivolts: number;
  milliamps: number;
  run_seconds: number;
  received_at: number;
}

/** One `pump/cycle` sample. Voltages other than the peak stay off the everyday card. */
export interface PumpCycleSample {
  peak_millivolts: number;
  minimum_millivolts: number;
  peak_milliamps: number;
  average_millivolts: number;
  average_milliamps: number;
  soft_start_ms: number;
  power_good_ms: number;
  run_seconds: number;
  received_at: number;
}

/** One `pump/totals` sample. Seconds are lifetime conducting time. */
export interface PumpTotalsSample {
  cycles: number;
  seconds: number;
  peak_millivolts: number;
  peak_milliamps: number;
  failed_starts: number;
  last_run_seconds: number;
  received_at: number;
}

/**
 * Latest pump sample on one channel.
 * A missing part has not been seen. `stale` follows the newest present part.
 */
export interface PumpStats {
  stale: boolean;
  now?: PumpNowSample;
  cycle?: PumpCycleSample;
  totals?: PumpTotalsSample;
}

/** Phase word from `P/slot/N/solenoid/M/cycle`. */
export type SolenoidPhase = "none" | "live" | "closed";

/** One `solenoid/M/cycle` sample. Quiet current and the drop peak stay off the everyday card. */
export interface SolenoidCycleSample {
  phase: SolenoidPhase;
  average_hold_milliamps: number;
  average_ripple_milliamps: number;
  falls: number;
  minimum_milliamps: number;
  maximum_milliamps: number;
  average_drop_milliamps: number;
  seconds: number;
  received_at: number;
}

/** One `solenoid/M/totals` sample. Seconds are lifetime time held. */
export interface SolenoidTotalsSample {
  holds: number;
  seconds: number;
  falls: number;
  average_drop_milliamps: number;
  average_hold_milliamps: number;
  received_at: number;
}

/**
 * Latest solenoid sample on one output.
 * A missing part has not been seen. `stale` follows the newest present part.
 */
export interface SolenoidStats {
  stale: boolean;
  cycle?: SolenoidCycleSample;
  totals?: SolenoidTotalsSample;
}

/** One reported sensor, solenoid, or pump channel. */
export interface ReportedChannel {
  prefix: string;
  slot: number;
  kind: "sensor" | "solenoid" | "pump";
  channel: number | null;
  payload: string;
  received_at: number;
  stale: boolean;
  /** Firmware fault word, such as `slow-start`. Null when none is known. Absent on an older snapshot. */
  fault_reason?: string | null;
  /**
   * Latest pump or solenoid sample.
   * Absent when none has been seen, and on an older snapshot.
   * A pump sample has `now`. A solenoid sample has `phase` on its cycle or `holds` on its totals.
   */
  stats?: PumpStats | SolenoidStats;
}

/** One motherboard slot. Slot lines are not stale-badged. */
export interface SlotView {
  prefix: string;
  slot: number;
  state: string;
  kind: string | null;
  address: string | null;
  type_id: string | null;
  reason: string | null;
  /** Daughter board revision. Absent on an older snapshot. */
  board?: number | null;
  /** Daughter firmware revision. Absent on an older snapshot. */
  firmware?: number | null;
  received_at: number | null;
  address_warning: boolean;
}

/** One desired solenoid output, pump slot, or sensor input held off. */
export interface DesiredBit {
  prefix: string;
  slot: number;
  kind: "solenoid" | "pump" | "sensor";
  channel: number | null;
  on: boolean;
  manual_hold: boolean;
}

/** One stored MQTT line for a controller bay. */
export interface MqttLogLine {
  received_at: number;
  direction: "in" | "out";
  topic: string;
  payload: string;
  object_id: string | null;
}

/** Display name for one registered controller. */
export interface ControllerName {
  prefix: string;
  name: string;
  /** Controller board revision. Absent until `{id}/controller` arrives. */
  board?: number | null;
  /** Controller firmware revision. Absent until `{id}/controller` arrives. */
  firmware?: number | null;
}

/** Full snapshot pushed by the watcher. */
export interface WatchSnapshot {
  type?: "snapshot";
  mqtt_connected: boolean;
  prefixes: string[];
  /** Display names. Absent on an older snapshot, which uses the prefix. */
  controllers?: ControllerName[];
  slots: SlotView[];
  reported: ReportedChannel[];
  desired: DesiredBit[];
  active_schedule_ids: string[];
  cutoff_unprotected: { prefix: string; slot: number }[];
  /**
   * Solar elevation and azimuth in degrees.
   * Null when the site has no coordinates. Absent on an older snapshot.
   */
  sun?: { elevation: number; azimuth: number } | null;
  /**
   * Current forecast hour. Null when weather is hidden or no hour is stored.
   * Absent on an older snapshot.
   */
  weather?: {
    grade: "clear" | "cloud" | "rain" | "storm" | "fog";
    temperature_c: number | null;
    precipitation_mm: number | null;
    weather_code: number | null;
  } | null;
  /** When the forecast was accepted. Null until the first reading. Absent on an older snapshot. */
  weather_fetched_at?: string | null;
  /** When the last forecast attempt failed. Null after a reading is accepted. */
  weather_failed_at?: string | null;
  /** Short reason for that attempt. Null when the last attempt succeeded. */
  weather_failure?: string | null;
  /** Tank fills computed by the server. Absent on an older snapshot. */
  levels?: {
    object_id: string;
    litres: number | null;
    fill_fraction: number;
    raw: number | null;
  }[];
}
