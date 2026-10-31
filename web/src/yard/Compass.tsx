import { compassNeedleDegrees } from "./frame";

/**
 * North button for the top-right tools.
 *
 * A click turns the stored north 45 degrees clockwise. The needle points
 * at world north as the camera sees it.
 *
 * @param props - Heading, the camera direction, and the click handler.
 * @param props.north - Degrees clockwise from -Z.
 * @param props.back - Direction from the look-at point to the camera.
 *   Omitted uses the home diagonal.
 * @param props.onRotate - Called when the control is clicked.
 * @returns The compass button.
 */
export function Compass(props: {
  north: number;
  back?: readonly [number, number, number];
  onRotate: () => void;
}) {
  const angle = (Math.round(compassNeedleDegrees(props.north, props.back) * 10) / 10).toFixed(1);
  return (
    <button type="button" className="compass" aria-label="North" onClick={props.onRotate}>
      <svg viewBox="0 0 32 32" aria-hidden="true" style={{ transform: `rotate(${angle}deg)` }}>
        <circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="M16 5.2 L17.5 16 L16 14.2 L14.5 16 Z" fill="currentColor" />
        <path d="M16 26.6 L15.2 18.2 L16.8 18.2 Z" fill="currentColor" opacity="0.4" />
      </svg>
    </button>
  );
}
