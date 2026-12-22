"use client"

import { useState } from "react"

import { ELEVATION_SOURCE } from "./deck/terrain"
import { TerrainAttribution } from "./deck/terrain-manifest"

/**
 * A source's name short enough for the attribution line: up to its first
 * bracket, comma or colon ("NOAA National Centers for Environmental
 * Information: coastal digital elevation models (…)" is a paragraph).
 */
export const shortSourceName = (name: string) => name.split(/[(,:]/)[0].trim()

/**
 * The terrain's sources as the tile set's manifest lists them, one link per
 * organisation. OpenStreetMap is left out: it is credited for the basemap
 * already, on the same line.
 */
export function terrainSources(sources: TerrainAttribution[]) {
  const seen = new Set<string>()
  return sources
    .map((source) => ({ ...source, label: shortSourceName(source.name) }))
    .filter(({ label }) => {
      if (/openstreetmap/i.test(label) || seen.has(label)) return false
      seen.add(label)
      return true
    })
}

/**
 * The gazetteers behind the place names (public/data/places.json). GNIS is
 * public domain; the Canadian names come under the Open Government Licence
 * - Canada, which asks for this statement and a link to the licence.
 */
const PLACE_NAME_SOURCES = [
  {
    label: "USGS GNIS",
    url: "https://www.usgs.gov/tools/geographic-names-information-system-gnis",
    title:
      "U.S. Geological Survey, Geographic Names Information System. Public domain.",
  },
  {
    label: "NRCan CGNDB",
    url: "https://open.canada.ca/en/open-government-licence-canada",
    title:
      "Canadian Geographical Names Database, Natural Resources Canada. Contains information licensed under the Open Government Licence - Canada.",
  },
]

export const Attribution = ({
  sources,
  placeNames = false,
  compact = false,
}: {
  /** From the terrain tile set's manifest; without it, the built-in credit */
  sources?: TerrainAttribution[]
  /** Whether the map can show place names, whose sources are then credited */
  placeNames?: boolean
  /**
   * One short line (the OpenStreetMap credit) and a button that shows the
   * rest: for small maps, which the full credits would half cover
   */
  compact?: boolean
}) => {
  const [open, setOpen] = useState(false)
  const listed = sources ? terrainSources(sources) : []
  if (compact && !open)
    return (
      <div className="flex justify-end">
        <div className="map-surface flex items-center gap-1 rounded-tl px-1.5 text-[11px] leading-5 [&_a]:underline [&_a]:underline-offset-2">
          &copy;{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank">
            OpenStreetMap
          </a>
          <button
            type="button"
            aria-label="All map credits"
            aria-expanded={false}
            className="ml-0.5 inline-flex size-4 cursor-pointer items-center justify-center rounded-full border border-current text-[10px] leading-none font-semibold opacity-70 hover:opacity-100"
            onClick={() => setOpen(true)}
          >
            i
          </button>
        </div>
      </div>
    )
  return (
    <div className="flex justify-end">
      <div className="map-surface rounded-tl px-1.5 text-right text-[11px] leading-5 [&_a]:underline [&_a]:underline-offset-2">
        <a href="https://deck.gl" target="_blank">
          deck.gl
        </a>{" "}
        &copy;{" "}
        <a href="https://openmaptiles.org/" target="_blank">
          OpenMapTiles
        </a>{" "}
        &copy;{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank">
          OpenStreetMap
        </a>{" "}
        contributors · Terrain:{" "}
        {listed.length === 0 ? (
          <a href={ELEVATION_SOURCE.attribution.href} target="_blank">
            {ELEVATION_SOURCE.attribution.label}
          </a>
        ) : (
          listed.map((source, i) => (
            <span key={source.label}>
              {i > 0 && ", "}
              <a
                href={source.url}
                target="_blank"
                title={[source.name, source.licence].filter(Boolean).join(". ")}
              >
                {source.label}
              </a>
            </span>
          ))
        )}
        {placeNames && (
          <>
            {" "}
            · Names:{" "}
            {PLACE_NAME_SOURCES.map((source, i) => (
              <span key={source.label}>
                {i > 0 && ", "}
                <a href={source.url} target="_blank" title={source.title}>
                  {source.label}
                </a>
              </span>
            ))}
          </>
        )}
        {compact && (
          <button
            type="button"
            aria-label="Fewer map credits"
            aria-expanded
            className="ml-1.5 cursor-pointer no-underline opacity-70 hover:opacity-100"
            onClick={() => setOpen(false)}
          >
            ×
          </button>
        )}
      </div>
    </div>
  )
}
