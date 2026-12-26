"use client"

import { ReactNode, useState } from "react"
import type { PickingInfo } from "@deck.gl/core"
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers"

import { nearestStation } from "@/lib/ocean/sections"
import type { SectionDefinition } from "@/lib/ocean/types"
import { shownUnit } from "@/lib/units"
import DeckMap, { toSiteZoom } from "@/components/map/deck/deck-map"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"
import { useUnitSystem } from "@/components/settings/unit-system"

import { PIN_COLORS } from "../_shared/pins"

/**
 * About half the window (more on a phone, where the time controls and the
 * credits leave the lines less room), so the section under the map starts on the first screen.
 */
const HEIGHT_CLASSES =
  "min-h-[max(22rem,68vh)] max-h-[max(22rem,68vh)] sm:min-h-[max(22rem,47vh)] sm:max-h-[max(22rem,47vh)]"

const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const
/** How close (px) the pointer has to be to a line to count as on it */
const NEAR_PX = 14

type Color = [number, number, number]
const rgb = (hex: string): Color => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

interface Line {
  id: string
  path: [number, number][]
}

export interface SectionMapProps {
  /** lat, lng, zoom (site scale) */
  initialCamera: number[]
  sections: SectionDefinition[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** station of the selected section to mark, e.g. the one hovered in the plot */
  station: number | null
  /** Called with the selected section's station under the pointer, or null */
  onHoverStation: (station: number | null) => void
  onCameraChange: (camera: { lat: number; lng: number; zoom: number }) => void
  /** Which line: the first land panel, at the top of the map without land */
  legend?: ReactNode
  controls: ReactNode
  /** Legend, switches, charts: on the land when there is room (see DeckMap) */
  landPanels?: LandPanel[]
}

/**
 * The map for the cross-sections page: the preset lines, the chosen one
 * emphasised, and a marker that follows the pointer along it.
 */
export default function SectionMap({
  initialCamera,
  sections,
  selectedId,
  onSelect,
  station,
  onHoverStation,
  onCameraChange,
  legend,
  controls,
  landPanels,
}: SectionMapProps) {
  const distanceUnit = shownUnit("km", useUnitSystem())
  // The line under the pointer, for the cursor
  const [near, setNear] = useState<string | null>(null)

  const lines: Line[] = sections.map((s) => ({
    id: s.id,
    path: s.lon.map((lon, i) => [lon, s.lat[i]] as [number, number]),
  }))
  const selected = sections.find((s) => s.id === selectedId) ?? null

  /** The nearest station of a section if the pointer is on its line. */
  const stationUnder = (info: PickingInfo, section: SectionDefinition) => {
    if (!info.coordinate || !info.viewport) return null
    const hit = nearestStation(section, info.coordinate[0], info.coordinate[1])
    const [x, y] = info.viewport.project([
      section.lon[hit.station],
      section.lat[hit.station],
    ])
    return Math.hypot(x - info.x, y - info.y) <= NEAR_PX ? hit.station : null
  }
  const sectionUnder = (info: PickingInfo) =>
    // the chosen line first: where two lines run close, it wins
    [...sections]
      .sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId))
      .find((s) => stationUnder(info, s) !== null) ?? null

  return (
    <DeckMap
      initialLat={initialCamera[0]}
      initialLong={initialCamera[1]}
      zoom={initialCamera[2]}
      initialPitch={0}
      fullscreenScale={false}
      heightClassName={HEIGHT_CLASSES}
      hoverTarget={near ? "clickable" : "none"}
      onHover={(info) => {
        const under = sectionUnder(info)
        setNear(under?.id ?? null)
        onHoverStation(
          selected && under === selected ? stationUnder(info, selected) : null
        )
      }}
      onClick={(info) => {
        const under = sectionUnder(info)
        if (under) onSelect(under.id)
      }}
      onPointerLeave={() => {
        setNear(null)
        onHoverStation(null)
      }}
      onViewportChange={(viewport) =>
        onCameraChange({
          lat: viewport.latitude,
          lng: viewport.longitude,
          zoom: toSiteZoom(viewport.zoom),
        })
      }
      // The lines are the page's furniture, not data: they cross land (the
      // casing keeps them readable there), so they are not clipped to water
      overlayLayers={({ isDark }) => {
        const accent = rgb(PIN_COLORS[isDark ? "dark" : "light"][1])
        const ink: Color = isDark ? [239, 239, 239] : [25, 25, 25]
        const paper: Color = isDark ? [20, 20, 20] : [255, 255, 255]
        const isSelected = (line: Line) => line.id === selectedId
        return [
          // A casing under each line keeps it readable over land and water
          new PathLayer<Line>({
            id: "section-casings",
            data: lines,
            getPath: (line) => line.path,
            getColor: paper,
            getWidth: (line) => (isSelected(line) ? 7 : 5),
            widthUnits: "pixels",
            jointRounded: true,
            capRounded: true,
            parameters: ON_TOP,
            updateTriggers: { getWidth: selectedId },
          }),
          new PathLayer<Line>({
            id: "section-lines",
            // the chosen line is drawn last, on top of the others
            data: [...lines].sort(
              (a, b) => Number(isSelected(a)) - Number(isSelected(b))
            ),
            getPath: (line) => line.path,
            getColor: (line) => (isSelected(line) ? accent : ink),
            getWidth: (line) => (isSelected(line) ? 4 : 2),
            widthUnits: "pixels",
            jointRounded: true,
            capRounded: true,
            parameters: ON_TOP,
            updateTriggers: {
              getWidth: selectedId,
              getColor: [selectedId, isDark],
            },
          }),
          selected &&
            station !== null &&
            station < selected.lon.length &&
            new ScatterplotLayer<[number, number]>({
              id: "section-station",
              data: [[selected.lon[station], selected.lat[station]]],
              getPosition: (p) => p,
              getRadius: 7,
              radiusUnits: "pixels",
              getFillColor: [255, 255, 255],
              getLineColor: [0, 0, 0],
              getLineWidth: 2.5,
              lineWidthUnits: "pixels",
              stroked: true,
              parameters: ON_TOP,
            }),
        ]
      }}
      overlay={({ viewport }) => (
        <>
          {/* Which end is which: the plot's left edge is 0 km */}
          {selected &&
            [0, selected.lon.length - 1].map((i) => {
              const [x, y] = viewport.project([
                selected.lon[i],
                selected.lat[i],
              ])
              return (
                <span
                  key={i}
                  className="pointer-events-none absolute z-[5] -translate-x-1/2 translate-y-2 rounded bg-black/70 px-1 text-[11px] whitespace-nowrap text-white tabular-nums"
                  style={{ left: x, top: y }}
                  data-testid={i === 0 ? "line-start" : "line-end"}
                >
                  {distanceUnit.text(i === 0 ? 0 : selected.lengthKm, 0)}
                </span>
              )
            })}
        </>
      )}
      controls={controls}
      landPanels={[
        ...(legend ? [{ id: "legend", priority: 1, content: legend }] : []),
        ...(landPanels ?? []),
      ]}
    />
  )
}
