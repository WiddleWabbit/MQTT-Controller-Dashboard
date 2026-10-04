import type { ReportedChannel } from "../live/types";
import type { BindingItem, BoxDescriptor } from "./types";

/**
 * Zones and pumps whose bound channel currently reports on.
 *
 * @param blocks - Boxes from the layout.
 * @param bindings - Links from objects to hardware.
 * @param reported - Live channel rows.
 * @returns Object ids that should shift colour or pulse.
 */
export function activeObjectIds(
  blocks: BoxDescriptor[],
  bindings: BindingItem[],
  reported: ReportedChannel[],
): Set<string> {
  const ids = new Set<string>();
  for (const block of blocks) {
    if (block.type !== "zone" && block.type !== "pump") {
      continue;
    }
    const kind = block.type === "zone" ? "solenoid" : "pump";
    const binding = bindings.find((item) => item.object_id === block.id && item.kind === kind);
    if (binding === undefined) {
      continue;
    }
    const row = reported.find((item) => {
      if (item.prefix !== binding.prefix || item.slot !== binding.slot || item.kind !== kind) {
        return false;
      }
      if (kind === "pump") {
        return true;
      }
      return item.channel === binding.channel;
    });
    if (row?.payload === "on") {
      ids.add(block.id);
    }
  }
  return ids;
}
