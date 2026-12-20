import type { ReactNode } from "react"

/**
 * Card for the colour bar inside the map, like the colour bar in the
 * LiveOcean movies. Uses the shared map surface, which is nearly opaque, so
 * it reads over any field colours.
 */
export default function MapLegend({
  title,
  children,
  wide = false,
}: {
  title: string
  children: ReactNode
  /** as wide as its widest row, for a card holding a long row of buttons */
  wide?: boolean
}) {
  return (
    <div
      className={`${wide ? "w-max min-w-64" : "w-64"} max-w-full map-surface rounded border px-2.5 py-1.5 shadow`}
      data-testid="map-legend"
    >
      <div className="mb-1 text-xs font-semibold">{title}</div>
      {children}
    </div>
  )
}
