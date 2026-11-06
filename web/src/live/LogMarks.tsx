import type { ReactNode } from "react";
import { toggleLogDirection, toggleLogSlot, type LogDirection } from "./mqttLog";

const SLOTS = [1, 2, 3, 4] as const;

/**
 * Side marks that show inbound or outbound lines.
 *
 * Grey is in and blue is out. Neither pressed shows both. The pressed
 * mark sits on a light grey square. Pressing it again clears the filter.
 *
 * @param props - The lit mark and the change handler.
 * @returns The two marks.
 */
export function DirectionMarks(props: { direction: LogDirection; onChange: (next: LogDirection) => void }) {
  return (
    <div className="dir-switch" role="group" aria-label="Direction">
      <Mark
        label="Show inbound"
        className="in"
        pressed={props.direction === "in"}
        onPress={() => props.onChange(toggleLogDirection(props.direction, "in"))}
      >
        <InboundMark />
      </Mark>
      <Mark
        label="Show outbound"
        className="out"
        pressed={props.direction === "out"}
        onPress={() => props.onChange(toggleLogDirection(props.direction, "out"))}
      >
        <OutboundMark />
      </Mark>
    </div>
  );
}

/**
 * Four bay cells for the controller history.
 *
 * No cell pressed reads every bay. Pressing the lit cell clears it.
 *
 * @param props - The open bay, or null for every bay, and the change handler.
 * @returns The strip.
 */
export function SlotStrip(props: { slot: number | null; onChange: (slot: number | null) => void }) {
  return (
    <div className="slot-strip" role="group" aria-label="Slot">
      {SLOTS.map((slot) => (
        <button
          key={slot}
          type="button"
          aria-label={`Slot ${slot}`}
          title={`Slot ${slot}`}
          aria-pressed={props.slot === slot}
          onClick={() => props.onChange(toggleLogSlot(props.slot, slot))}
        >
          {slot}
        </button>
      ))}
    </div>
  );
}

/**
 * One direction mark.
 *
 * @param props - The accessible name, whether it is lit, and the icon.
 * @returns The button.
 */
function Mark(props: { label: string; className: string; pressed: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={props.className}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  );
}

/** Arrow into a bar. Inbound lines. @returns The icon. */
function InboundMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.4 3.2v9.6M12.8 8H6.4M8.8 5.2 6 8l2.8 2.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Arrow leaving a bar. Outbound lines. @returns The icon. */
function OutboundMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.4 3.2v9.6M6.2 8h6.4M9.4 5.2 12.2 8l-2.8 2.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
