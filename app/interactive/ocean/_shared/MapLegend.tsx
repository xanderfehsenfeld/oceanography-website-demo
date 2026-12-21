import { useContext, type ReactNode } from "react"

import { InLandPanelCard } from "@/components/map/deck/land/in-card"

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
  // The maps show their legend as a land panel, which draws the card
  const inCard = useContext(InLandPanelCard)
  return (
    <div
      className={
        inCard
          ? `${wide ? "w-max min-w-56" : "w-56"} max-w-full`
          : `${wide ? "w-max min-w-64" : "w-64"} max-w-full map-surface rounded border px-2.5 py-1.5 shadow`
      }
      data-testid="map-legend"
    >
      <div className="mb-1 text-xs font-semibold">{title}</div>
      {children}
    </div>
  )
}
