import { Compass } from "../yard/Compass";
import { scheduleToggleVisible, zoomToggleVisible } from "./sheets";

/**
 * The close-up toggle, the schedule toggle, the yard pencil, and the compass,
 * fixed at the top right.
 *
 * The close-up toggle is mounted on a tank, zone, pump, or controller page.
 * The clock is omitted on the controller page, Hardware, Schedules, and Reports.
 * The compass is mounted only while the yard editor is open. The pencil is
 * mounted on the yard page, when the operator can edit and is not already editing.
 *
 * @param props - Page, heading, whether editing is available, and whether the bar is open.
 * @param props.notice - Sentence under the buttons. Empty hides it.
 * @param props.zoomedIn - True when this object page frames its block.
 * @param props.back - Direction from the look-at point to the camera.
 *   Omitted, the compass uses the home diagonal.
 * @returns The tool buttons.
 */
export function YardTools(props: {
  page: string;
  canEdit: boolean;
  editing: boolean;
  schedulesOpen: boolean;
  zoomedIn: boolean;
  north: number;
  back?: readonly [number, number, number];
  notice?: string;
  onEdit: () => void;
  onToggleZoom: () => void;
  onToggleSchedules: () => void;
  onRotateNorth: () => void;
}) {
  return (
    <div className="yard-tools">
      {props.editing ? <Compass north={props.north} back={props.back} onRotate={props.onRotateNorth} /> : null}
      {zoomToggleVisible(props.page) ? (
        <button type="button" aria-label="Close-up" aria-pressed={props.zoomedIn} onClick={props.onToggleZoom}>
          <FrameIcon />
        </button>
      ) : null}
      {scheduleToggleVisible(props.page) ? (
        <button
          type="button"
          aria-label="Schedules"
          aria-pressed={props.schedulesOpen}
          onClick={props.onToggleSchedules}
        >
          <ClockIcon />
        </button>
      ) : null}
      {props.page === "yard" && props.canEdit && !props.editing ? (
        <button type="button" aria-label="Edit yard" onClick={props.onEdit}>
          <PencilIcon />
        </button>
      ) : null}
      {props.notice ? <p className="tool-note">{props.notice}</p> : null}
    </div>
  );
}

/**
 * Four corners used for the close-up toggle.
 *
 * @returns The icon.
 */
function FrameIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M3.5 7.2V3.5H7.2M10.8 3.5H14.5V7.2M14.5 10.8V14.5H10.8M7.2 14.5H3.5V10.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Clock used for the schedule toggle.
 *
 * @returns The icon.
 */
function ClockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9 6v3.2L11.2 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Pencil used for Edit yard.
 *
 * @returns The icon.
 */
function PencilIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M11.2 3.4l3.4 3.4L7 14.4 3.2 15l.6-3.8 7.4-7.8z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
