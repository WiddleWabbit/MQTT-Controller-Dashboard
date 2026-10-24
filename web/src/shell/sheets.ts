/**
 * Whether a page fills the width beside the rail.
 *
 * Hardware and Schedules use that width. The yard, the object pages, and
 * Settings stay on the narrower card so the map remains visible.
 *
 * @param page - The open page id.
 * @returns True for Hardware and Schedules.
 */
export function widePage(page: string): boolean {
  return page === "hardware" || page === "schedules";
}

/**
 * Whether a visible surface is drawing the schedule list.
 *
 * The Schedules page always draws it. The bottom summary draws it on the
 * yard, the object pages, and Settings, and only while that summary is
 * open. Hardware hides the summary, so it does not keep the list current.
 *
 * @param page - The open page id.
 * @param barOpen - The remembered summary toggle.
 * @returns True when the list should be read and refreshed.
 */
export function scheduleListVisible(page: string, barOpen: boolean): boolean {
  if (page === "schedules") {
    return true;
  }
  return barOpen && !widePage(page);
}
