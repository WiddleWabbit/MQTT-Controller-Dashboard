/**
 * Whether a page fills the width beside the rail.
 *
 * Hardware, Schedules, Reports, and Settings use that width. The yard
 * and the object pages stay on the narrower card so the map remains visible.
 *
 * @param page - The open page id.
 * @returns True for Hardware, Schedules, Reports, and Settings.
 */
export function widePage(page: string): boolean {
  return page === "hardware" || page === "schedules" || page === "reports" || page === "settings";
}

/**
 * Whether the window should show the phone frame.
 *
 * At 700px and below the yard is not drawn. Wider than that, the rail
 * and the cards stay as they are.
 *
 * @param widthPx - Viewport width in CSS pixels.
 * @returns True when the phone frame is the shell.
 */
export function phoneLayout(widthPx: number): boolean {
  return widthPx <= 700;
}

/**
 * Whether the top-right schedule clock is mounted.
 *
 * Hardware, Schedules, Reports, and Settings fill the width, so the clock
 * sits on the card. The controller page hides it too. The yard and the
 * other object pages keep it.
 *
 * @param page - The open page id.
 * @returns False on the controller page and the full-width pages.
 */
export function scheduleToggleVisible(page: string): boolean {
  return !widePage(page) && page !== "controller";
}

/**
 * Whether the bottom schedule summary is drawn.
 *
 * It follows the remembered clock choice, and only on a page that still
 * shows that clock. The controller page, Hardware, Schedules, Reports,
 * and Settings leave the summary off, so an open choice is not stranded
 * without a close control. The choice itself stays remembered.
 *
 * @param page - The open page id.
 * @param barOpen - The remembered summary toggle.
 * @returns True when the summary should be on screen.
 */
export function scheduleSummaryVisible(page: string, barOpen: boolean): boolean {
  return barOpen && scheduleToggleVisible(page);
}

/**
 * Whether a visible surface is drawing the schedule list.
 *
 * The Schedules page always draws it. The bottom summary draws it on the
 * yard and the tank, zone, and pump pages, and only while that summary
 * is open. The controller page, Hardware, Reports, Settings, and a closed
 * summary leave the list alone. The yard still loads the list, so a running
 * schedule can draw its lines while this is false.
 *
 * @param page - The open page id.
 * @param barOpen - The remembered summary toggle.
 * @returns True when the summary or the Schedules page is showing the list.
 */
export function scheduleListVisible(page: string, barOpen: boolean): boolean {
  if (page === "schedules") {
    return true;
  }
  return scheduleSummaryVisible(page, barOpen);
}

/**
 * The schedule the yard draws because someone chose it.
 *
 * The Schedules page owns that choice while it is open. Anywhere else,
 * the bottom summary owns it, and only while that summary is on screen.
 * A starting, running, or stopping schedule is drawn from its phase and
 * does not need this id.
 *
 * @param page - The open page id.
 * @param pageFocusId - Schedule open on the Schedules page.
 * @param barOpen - The remembered summary toggle.
 * @param summaryFocusId - Schedule chosen in the summary.
 * @returns The chosen schedule id, or null when nothing is chosen.
 */
export function yardScheduleFocus(
  page: string,
  pageFocusId: string | null,
  barOpen: boolean,
  summaryFocusId: string | null,
): string | null {
  if (page === "schedules") {
    return pageFocusId;
  }
  if (!scheduleSummaryVisible(page, barOpen)) {
    return null;
  }
  return summaryFocusId;
}

/**
 * Whether the top-right close-up button is mounted.
 *
 * Tanks, zones, pumps, and controllers can leave the camera on the
 * overview. The yard is already that view. Hardware, Schedules, Reports,
 * and Settings do not frame one block.
 *
 * @param page - The open page id.
 * @returns True on a tank, zone, pump, or controller page.
 */
export function zoomToggleVisible(page: string): boolean {
  return page === "tank" || page === "zone" || page === "pump" || page === "controller";
}

/**
 * Whether the camera frames the block on the card.
 *
 * A zoomed-out tank, zone, pump, or controller page keeps the yard
 * overview. The card's block is still drawn: its lines, its open tank,
 * and the fade stay. Every other page frames whatever block it has.
 *
 * @param page - The open page id.
 * @param zoomedIn - Remembered close-up for an object page. Ignored elsewhere.
 * @returns False only on a zoomed-out object page.
 */
export function cameraCloseUp(page: string, zoomedIn: boolean): boolean {
  return !(zoomToggleVisible(page) && !zoomedIn);
}

/**
 * Block the yard camera flies to.
 *
 * Edit mode stays on the overview. A tank, zone, pump, or controller page
 * whose close-up is off also stays on the overview. Every other page
 * passes the focused block through. The drawing uses the card's block
 * either way.
 *
 * @param page - The open page id.
 * @param focusId - Block the card is showing. Null is the overview.
 * @param zoomedIn - Remembered close-up for an object page. Ignored elsewhere.
 * @param editing - True while Edit yard is open.
 * @returns The block to frame, or null for the yard overview.
 */
export function cameraFocusId(
  page: string,
  focusId: string | null,
  zoomedIn: boolean,
  editing: boolean,
): string | null {
  if (editing || !cameraCloseUp(page, zoomedIn)) {
    return null;
  }
  return focusId;
}
