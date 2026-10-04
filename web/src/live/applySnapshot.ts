import type { ReportedChannel, SlotView, WatchSnapshot } from "./types";

/**
 * Replace the page state with a server snapshot.
 *
 * Snapshots are complete. A channel missing from the next message is gone.
 *
 * @param _current - The snapshot already on screen. Unused because the server sends the whole document.
 * @param message - The latest snapshot from `GET /api/live` or the WebSocket.
 * @returns The snapshot the page should render.
 */
export function applySnapshot(
  _current: WatchSnapshot | null,
  message: WatchSnapshot,
): WatchSnapshot {
  return message;
}

/**
 * Whether a channel row shows the stale badge.
 *
 * @param channel - One reported channel from the snapshot.
 * @returns True when the server marked the channel stale.
 */
export function channelShowsStale(channel: ReportedChannel): boolean {
  return channel.stale;
}

/**
 * Whether a slot row shows the stale badge.
 *
 * Slot lines are published only when they change, so age is not staleness.
 *
 * @param _slot - One slot from the snapshot.
 * @returns Always false.
 */
export function slotShowsStale(_slot: SlotView): boolean {
  return false;
}

/**
 * Text for a slot line.
 *
 * @param slot - One slot from the snapshot.
 * @returns A short label such as `Online Sensor` or `Fault Nack`.
 */
export function slotLabel(slot: SlotView): string {
  if (slot.state === "unseen") {
    return "Unseen";
  }
  if (slot.state === "online") {
    return `Online ${slot.kind ?? ""}`.trim();
  }
  if (slot.state === "unsupported") {
    return `Unsupported ${slot.type_id ?? ""}`.trim();
  }
  if (slot.state === "fault") {
    return slot.reason ? `Fault ${slot.reason}` : "Fault";
  }
  return slot.state.charAt(0).toUpperCase() + slot.state.slice(1);
}

/**
 * Text for a channel row.
 *
 * @param channel - One reported channel.
 * @returns `Pump`, `Sensor 2`, or `Solenoid 1`.
 */
export function channelTitle(channel: ReportedChannel): string {
  const name = channel.kind.charAt(0).toUpperCase() + channel.kind.slice(1);
  if (channel.channel === null) {
    return name;
  }
  return `${name} ${channel.channel}`;
}
