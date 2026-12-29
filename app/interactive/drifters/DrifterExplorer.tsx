"use client"

import { useRef, useState, type ReactNode } from "react"

import { oneOf, useUrlState } from "@/lib/url-state"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import type { MapCamera, MapFocus } from "@/components/map/deck/deck-map"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"
import MapLegend from "@/app/interactive/ocean/_shared/MapLegend"

import DrifterPathways from "./_pathways/DrifterPathways"
import DrifterTracks from "./_tracks/DrifterTracks"
import { areaById, DRIFTER_AREAS, DRIFTER_VIEWS, type DrifterView } from "./areas"

/** What a link to the page can ask for: `?area=willapa&view=spot` */
export const DRIFTER_URL_STATE = {
  area: oneOf(
    "area",
    DRIFTER_AREAS.map(({ id }) => id),
    DRIFTER_AREAS[0].id
  ),
  view: oneOf("view", DRIFTER_VIEWS, "all"),
}

const VIEWS: Record<DrifterView, { label: string; summary: string }> = {
  all: {
    label: "All drifters",
    summary:
      "Where simulated drifters go over the three days of a LiveOcean forecast. Click a drifter to see its whole path, or the water to follow all the drifters nearby; click where there are none to clear.",
  },
  spot: {
    label: "From one spot",
    summary:
      "Point at the water to see where drifters starting near there go. Click to hold a spot. The two handles under the map set when the drift starts and ends.",
  },
}

/**
 * Every set of simulated drifters on one map: a switch picks the area, which
 * the map flies to, and another whether all the drifters play or only the
 * paths from the spot under the pointer are drawn. Only the area shown is
 * fetched, and one that was shown before is kept.
 */
export default function DrifterExplorer({ children }: { children: ReactNode }) {
  const { values, set, ready } = useUrlState(DRIFTER_URL_STATE)
  const area = areaById(values.area)
  const { view } = values

  // Each view has a map of its own, which opens where the last one was
  const camera = useRef<MapCamera | null>(null)
  const [opening, setOpening] = useState<MapCamera | null>(null)
  // Only an area that the reader picks is flown to: the page opens on its own
  const [focus, setFocus] = useState<MapFocus | null>(null)

  if (!ready) return <ClientMapViewLoadingSkeleton />

  const switches: LandPanel = {
    id: "drifter-switches",
    title: "Area and view",
    // The page cannot be used without it
    priority: 1,
    content: (
      <MapLegend title="Drifters" wide>
        <ToggleGroup
          className="flex w-full min-w-0 flex-wrap"
          aria-label="Area"
          value={area.id}
          onValueChange={(id) => {
            if (!id || id === area.id) return
            const next = areaById(id)
            set({ area: next.id })
            setFocus({ key: next.id, bounds: next.bounds })
          }}
        >
          {DRIFTER_AREAS.map(({ id, short, label }) => (
            <ToggleGroupItem
              key={id}
              value={id}
              title={label}
              className="flex-auto px-1.5"
            >
              {short}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          className="mt-1 flex w-full min-w-0"
          aria-label="View"
          value={view}
          onValueChange={(next) => {
            if (!next || next === view) return
            setOpening(camera.current)
            setFocus(null)
            set({ view: next as DrifterView })
          }}
        >
          {DRIFTER_VIEWS.map((id) => (
            <ToggleGroupItem key={id} value={id} className="flex-auto px-1.5">
              {VIEWS[id].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </MapLegend>
    ),
  }

  const View = view === "all" ? DrifterTracks : DrifterPathways
  return (
    <View
      about={{ title: `Drifters: ${area.label}`, summary: VIEWS[view].summary }}
      area={area}
      camera={opening ?? area.camera}
      focus={focus}
      onCamera={(now) => {
        camera.current = now
      }}
      switches={switches}
    >
      {children}
    </View>
  )
}
