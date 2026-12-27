import type { ReactNode } from "react"

/** A name just above a point of the map, or below it */
export const Tag = ({
  x,
  y,
  isBelow = false,
  children,
}: {
  x: number
  y: number
  isBelow?: boolean
  children: ReactNode
}) => (
  <span
    aria-hidden
    className="map-surface pointer-events-none absolute top-0 left-0 z-[5] rounded border px-1.5 py-0.5 text-center text-xs font-medium whitespace-nowrap"
    style={{
      transform: `translate(${x}px, ${y}px) translate(-50%, ${isBelow ? "14px" : "calc(-100% - 12px)"})`,
    }}
  >
    {children}
  </span>
)
