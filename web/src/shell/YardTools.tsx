/**
 * Schedule toggle and the edit pencil, fixed at the top right.
 *
 * The pencil is the only edit control. It is mounted when the operator
 * can edit and is not already editing.
 *
 * @param props - Whether editing is available and whether the bar is open.
 * @returns The two tool buttons, or the schedule button alone.
 */
export function YardTools(props: {
  canEdit: boolean;
  editing: boolean;
  schedulesOpen: boolean;
  onEdit: () => void;
  onToggleSchedules: () => void;
}) {
  return (
    <div className="yard-tools">
      <button
        type="button"
        aria-label="Schedules"
        aria-pressed={props.schedulesOpen}
        onClick={props.onToggleSchedules}
      >
        <ClockIcon />
      </button>
      {props.canEdit && !props.editing ? (
        <button type="button" aria-label="Edit yard" onClick={props.onEdit}>
          <PencilIcon />
        </button>
      ) : null}
    </div>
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
