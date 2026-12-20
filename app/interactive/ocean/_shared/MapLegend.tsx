import type { ReactNode } from "react"

/**
 * Card for the colour bar inside the map, like the colour bar in the
 * LiveOcean movies. Always dark, so it reads over any field colours.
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
      className="w-56 max-w-full rounded bg-black/70 px-2.5 py-1.5 text-white shadow backdrop-blur-sm"
      data-testid="map-legend"
    >
      <div className="mb-1 text-xs font-semibold">{title}</div>
      {children}
    </div>
  )
}
