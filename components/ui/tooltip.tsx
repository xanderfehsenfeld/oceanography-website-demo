import { ReactNode } from "react"

/**
 * The tooltip a map draws for a hovered point: centred above (x, y), in the
 * map's own coordinates. It is not a Radix tooltip because there is no
 * trigger element to attach one to; the anchor is a point on the canvas.
 */
export const Tooltip = ({
  x,
  y,
  children,
}: {
  x: number
  y: number
  children: ReactNode
}) => (
  // Same surface as the other map controls (see .map-surface). Never under
  // the pointer's hit test, or hover would flicker.
  <div
    role="tooltip"
    className="map-surface pointer-events-none absolute z-[600] w-max max-w-[360px] -translate-x-1/2 -translate-y-[calc(100%+13px)] rounded border px-2 py-1 text-xs shadow-md"
    style={{ left: x, top: y }}
  >
    {children}
    <svg
      aria-hidden
      className="absolute top-full left-[calc(50%-8px)] block fill-map-panel"
      width="16"
      height="8"
      viewBox="0 0 30 10"
      preserveAspectRatio="none"
    >
      <polygon points="0,0 30,0 15,10"></polygon>
    </svg>
  </div>
)
