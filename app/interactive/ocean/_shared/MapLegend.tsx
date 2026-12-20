import type { ReactNode } from "react"

/**
 * Card for the colour bar inside the map, like the colour bar in the
 * LiveOcean movies. Uses the shared map surface, which is nearly opaque, so
 * it reads over any field colours.
 */
export default function MapLegend({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div
      className="w-60 max-w-full map-surface rounded border px-2.5 py-1.5 shadow"
      data-testid="map-legend"
    >
      <div className="mb-1 text-xs font-semibold">{title}</div>
      {children}
    </div>
  )
}
