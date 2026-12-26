/**
 * Builds `lands.json`: the islands and towns by the sea, each with the waters
 * round it, so that "the currents around Orcas Island" can be answered. They
 * are no waters themselves and cannot be picked on the map.
 *
 *   pnpm run lands:build
 *
 * Run it after `pnpm run waters:build`, whose waters it refers to by id.
 * Written twice: for the Ask the Data page and for its assistant. Needs the
 * network the first time: OpenStreetMap (cached in .cache/places).
 *
 * © OpenStreetMap contributors, ODbL.
 */
import { promises as fs } from "fs"

import { decodeRegions } from "../../lib/places/regions"
import { cellsOf, watersRound } from "./lands"
import { closedRings, overpass, type OsmElement } from "./osm-waters"
import type { LngLat } from "./water"

const WATERS = "public/data/ocean-waters.bin"
const OUT = ["public/data/lands.json", "backend/world/data/lands.json"]
const BOUNDS = "44.15,-127.25,51.0,-121.8"
const CACHE = ".cache/places/osm-lands.json"
const QUERY = `[out:json][timeout:170];
(way["place"="island"]["name"](${BOUNDS});
relation["place"="island"]["name"](${BOUNDS});
node["place"~"^(city|town|village)$"]["name"](${BOUNDS}););
out geom;`

/** Smaller islands than this are rocks that nobody asks about, km² */
const LEAST_KM2 = 0.5
/**
 * What OpenStreetMap has no outline for, by the names of waters and basins.
 * The San Juan Islands are with the groups of waters: `GROUPS` in
 * backend/world/ask/waters.py and `ALSO_CALLED` in app/interactive/ask/scenes.ts.
 */
const BY_HAND: Record<string, string[]> = {
  "Gulf Islands": [
    "Strait of Georgia",
    "Swanson Channel",
    "Trincomali Channel",
    "Stuart Channel",
    "Satellite Channel",
  ],
  "Kitsap Peninsula": ["Hood Canal", "Central Puget Sound"],
  "Olympic Peninsula": [
    "Strait of Juan de Fuca",
    "Washington shelf",
    "Hood Canal",
  ],
}
/** Names that mostly mean something else in a question */
const WORDS = new Set(["Delta", "Mission", "Seaside", "Shoreline"])

export interface Land {
  name: string
  kind: "island" | "city" | "town" | "village" | "area"
  /** None for an area by hand */
  lat?: number
  lon?: number
  /** The ids of the waters round it, the largest share first */
  waters: string[]
  /** Not to be looked for in a question: it can be an ordinary word */
  quiet?: true
}

const km2 = (ring: LngLat[]) => {
  let twice = 0
  for (let i = 0; i + 1 < ring.length; i++)
    twice += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
  const lat = (ring[0][1] * Math.PI) / 180
  return (Math.abs(twice) / 2) * 111.2 ** 2 * Math.cos(lat)
}
const round = (value: number) => Math.round(value * 1e4) / 1e4

async function main() {
  const bytes = await fs.readFile(WATERS)
  const grid = decodeRegions(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  )
  const cells = cellsOf(grid)

  /** With how large or populous each is: of two of a name the larger is meant */
  const found: { land: Land; size: number }[] = []
  for (const element of await overpass<OsmElement>(QUERY, CACHE)) {
    const { tags } = element
    const name = (tags["name:en"] ?? tags.name).trim()
    const kind = tags.place as Land["kind"]
    let shore: LngLat[]
    let size: number
    if (element.type === "node") {
      shore = [[element.lon!, element.lat!]]
      size = Number(tags.population) || 0
    } else {
      // The outer shore: an island's lakes are no concern here
      const [ring] = (closedRings(element) ?? []).sort(
        (a, b) => km2(b) - km2(a)
      )
      if (!ring || km2(ring) < LEAST_KM2) continue
      shore = ring
      size = km2(ring)
    }
    const waters = watersRound(grid, cells, shore)
    if (!waters.length) continue
    const [lons, lats] = [0, 1].map((d) => shore.map((point) => point[d]))
    const middle = (values: number[]) => {
      const [low, high] = values.reduce(
        ([low, high], v) => [Math.min(low, v), Math.max(high, v)],
        [Infinity, -Infinity]
      )
      return round((low + high) / 2)
    }
    const isPlain =
      kind === "island"
        ? /\bIsland$/.test(name)
        : kind !== "village" && !WORDS.has(name)
    found.push({
      size,
      land: {
        name,
        kind,
        lat: middle(lats),
        lon: middle(lons),
        waters,
        ...(!isPlain && { quiet: true }),
      },
    })
  }
  for (const [name, waters] of Object.entries(BY_HAND)) {
    const ids = waters.flatMap((water) => {
      const own = grid.regions.filter(
        (region) => region.name === water || region.basin === water
      )
      if (!own.length) throw new Error(`${name}: there is no ${water}`)
      return own.map(({ id }) => id)
    })
    found.push({
      size: Infinity,
      land: { name, kind: "area", waters: [...new Set(ids)] },
    })
  }

  // An island before a town on it, then the larger
  found.sort((a, b) => b.size - a.size)
  const lands = new Map<string, Land>()
  // Also the name that several waters share: "Lang Bay near Skagit Bay"
  const isWater = new Set(
    grid.regions.flatMap(({ name, basin }) =>
      [name, name.split(" near ")[0], basin ?? name].map((water) =>
        water.toLowerCase()
      )
    )
  )
  for (const { land } of found)
    if (!isWater.has(land.name.toLowerCase()) && !lands.has(land.name))
      lands.set(land.name, land)
  const list = [...lands.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
  const text = `[\n${list.map((land) => JSON.stringify(land)).join(",\n")}\n]\n`
  for (const file of OUT) await fs.writeFile(file, text)
  console.log(`${list.length} lands, ${(text.length / 1024).toFixed(0)} KB`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
