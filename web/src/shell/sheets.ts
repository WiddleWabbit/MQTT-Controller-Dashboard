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
