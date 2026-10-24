/**
 * The schedule id that appeared after a create was saved.
 *
 * @param previousIds - Ids known before the list refreshed.
 * @param nextIds - Ids in the refreshed list.
 * @returns The new id when exactly one appeared, otherwise null.
 */
export function adoptedScheduleId(previousIds: readonly string[], nextIds: readonly string[]): string | null {
  const known = new Set(previousIds);
  const added = nextIds.filter((id) => !known.has(id));
  if (added.length !== 1) {
    return null;
  }
  return added[0] ?? null;
}

/**
 * The selection to keep after the schedule list changes.
 *
 * A blank form stays blank. A selected id that disappeared falls back to the
 * first remaining schedule.
 *
 * @param selectedId - The open schedule, or null for a blank form.
 * @param nextIds - Ids in the refreshed list.
 * @returns The id to show, or null for a blank form.
 */
export function keptScheduleId(selectedId: string | null, nextIds: readonly string[]): string | null {
  if (selectedId !== null && nextIds.includes(selectedId)) {
    return selectedId;
  }
  if (selectedId === null) {
    return null;
  }
  return nextIds[0] ?? null;
}
