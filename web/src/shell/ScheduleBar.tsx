import type { ScheduleRow } from "../schedules/form";
import { objectNames, scheduleWhen } from "../schedules/summary";
import type { SceneObject } from "../yard/types";

/**
 * Bottom summary of the schedules.
 *
 * The sentences match the Schedules page. Editing stays on that page.
 * A closed bar renders nothing.
 *
 * @param props - The rows, the yard names, and whether the bar is open.
 * @returns The summary, or null.
 */
export function ScheduleBar(props: {
  open: boolean;
  schedules: ScheduleRow[];
  objects: SceneObject[];
}) {
  if (!props.open) {
    return null;
  }
  return (
    <aside className="schedule-bar frost" aria-label="Schedule summary">
      {props.schedules.length === 0 ? <p className="empty">No schedules yet.</p> : null}
      {props.schedules.map((row) => (
        <article key={row.id}>
          <h2>{row.name}</h2>
          <p>{row.enabled ? "Enabled" : "Disabled"}</p>
          <p>{row.phase}</p>
          <p>{scheduleWhen(row.days, row.start_minute, row.duration_seconds)}</p>
          <p>Zones {objectNames(row.zone_ids, props.objects)}</p>
          <p>Pump {objectNames([row.pump_id], props.objects)}</p>
          <p>{row.next_edge === null ? "No next run" : `Next ${row.next_edge}`}</p>
        </article>
      ))}
    </aside>
  );
}
