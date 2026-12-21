import type { Viewport } from "@deck.gl/core"

import type { Box } from "@/lib/ocean/types"

/** An area of the sea with a value of its own, named on the map */
export interface MapRegion {
  id: string
  label: string
  /** As it is to be read, e.g. "+1.8 °C" */
  value: string
  /** Where the label goes */
  lat: number
  lng: number
  /** `center` (default): over that point. `right`: beginning at it. */
  align?: "center" | "right"
  /** Outlined on the water. Only for a region that is all the water in it. */
  box?: Box | null
}

/** Room a label takes, px: about, since it is only to keep them apart */
const CHAR_PX = 6.2
const PADDING_PX = 14
const HEIGHT_PX = 34

const roomFor = ({ label, value, align }: MapRegion, x: number, y: number) => {
  const width = Math.max(label.length, value.length) * CHAR_PX + PADDING_PX
  return {
    left: align === "right" ? x : x - width / 2,
    right: align === "right" ? x + width : x + width / 2,
    top: y - HEIGHT_PX / 2,
    bottom: y + HEIGHT_PX / 2,
  }
}

/**
 * The regions' names and values on the map, each at its place. Where two
 * would overlap (a small map, or one zoomed out) the first in the list is
 * shown. They let the pointer through: the water under them can be pointed
 * at and pinned as anywhere else.
 */
export default function RegionLabels({
  regions,
  viewport,
}: {
  regions: MapRegion[]
  viewport: Viewport
}) {
  const taken: ReturnType<typeof roomFor>[] = []
  const shown = regions.flatMap((region) => {
    const [x, y] = viewport.project([region.lng, region.lat])
    if (x < 0 || y < 0 || x > viewport.width || y > viewport.height) return []
    const room = roomFor(region, x, y)
    const overlaps = taken.some(
      (other) =>
        room.left < other.right &&
        other.left < room.right &&
        room.top < other.bottom &&
        other.top < room.bottom
    )
    if (overlaps) return []
    taken.push(room)
    return [{ region, x, y }]
  })

  return (
    <ul aria-label="Averages by region" data-testid="region-labels">
      {shown.map(({ region: { id, label, value, align }, x, y }) => (
        <li
          key={id}
          data-region={id}
          className="map-surface pointer-events-none absolute top-0 left-0 z-[5] rounded border px-1.5 py-0.5 text-center text-[11px] leading-tight whitespace-nowrap"
          style={{
            transform: `translate(${x}px, ${y}px) translate(${align === "right" ? "0" : "-50%"}, -50%)`,
          }}
        >
          {label}
          <strong className="block text-xs tabular-nums">{value}</strong>
        </li>
      ))}
    </ul>
  )
}
