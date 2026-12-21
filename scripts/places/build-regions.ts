/**
 * Builds public/data/water-regions.bin, which says which named water a point
 * is in (see lib/places/regions.ts):
 *
 *   pnpm run regions:build
 *
 * The outlines are OpenStreetMap's bays and straits. They were made to meet
 * without overlapping, and follow the same shoreline as the basemap. Small
 * gaps between them and the shore are filled from the nearest region, going
 * through water only, so that a name never crosses a spit or an island.
 *
 * Licence: © OpenStreetMap contributors, Open Database License (ODbL). The
 * output is a database derived from OpenStreetMap, so it is under the ODbL
 * too; the maps already carry the credit.
 *
 * Needs public/data/land-mask.bin (`pnpm run landmask:build`). The download
 * is cached in .cache/places; delete osm-waters.json there to fetch it anew.
 */
import { existsSync, promises as fs } from "fs"
import path from "path"

import {
  decodeLandMask,
  isLand,
  MASK_ZOOM,
} from "../../app/interactive/landMask"
import {
  encodeRegions,
  latToCell,
  lngToCell,
  REGION_ZOOM,
  WaterRegion,
} from "../../lib/places/regions"
import { LngLat } from "./water"

const OUT = "public/data/water-regions.bin"

/** South, west, north, east: as the land mask */
const BOUNDS = "45.5,-125,49.5,-121.95"
const QUERY = `[out:json][timeout:170];
(way["natural"~"^(bay|strait)$"]["name"](${BOUNDS});
relation["natural"~"^(bay|strait)$"]["name"](${BOUNDS}););
out geom;`
const OVERPASS_URL = "https://overpass-api.de/api/interpreter"
const CACHE = ".cache/places/osm-waters.json"

/** How far a region may grow into unnamed water, in cells of about 100 m */
const FILL_CELLS = 20

/** Names that differ from the ones on our maps, by OpenStreetMap id */
const RENAME: Record<string, string> = {
  // Its outline is only the open water off Seattle, from Vashon Island to
  // Whidbey Island: calling that "Puget Sound" would say that East Passage
  // and Elliott Bay are somewhere else
  r13316229: "Central Puget Sound",
  r13316206: "Port Gamble",
}

/** Not salt water */
const LEFT_OUT = new Set([
  "r971481", // Andrews Bay, in Lake Washington
])

/**
 * The basins of Puget Sound, drawn by hand through land and across the
 * sills. A region belongs to the first that holds most of it, so the lines
 * only have to pass between regions, not follow them.
 */
const BASINS: { name: string; outline: LngLat[] }[] = [
  {
    // As in backend/oceanpipe/regions.py
    name: "Hood Canal",
    outline: [
      [-122.66, 47.935],
      [-122.585, 47.935],
      [-122.56, 47.86],
      [-122.6, 47.79],
      [-122.67, 47.75],
      [-122.76, 47.65],
      [-122.8, 47.5],
      [-122.82, 47.45],
      [-122.86, 47.4],
      [-122.89, 47.37],
      [-123.0, 47.33],
      [-123.2, 47.29],
      [-123.2, 47.5],
      [-123.0, 47.85],
      [-122.75, 47.88],
    ],
  },
  {
    // From the Tacoma Narrows on
    name: "South Sound",
    outline: [
      [-123.3, 46.95],
      [-122.5, 46.95],
      [-122.5, 47.22],
      [-122.525, 47.24],
      [-122.525, 47.325],
      [-122.6, 47.325],
      [-122.6, 47.42],
      [-122.85, 47.42],
      [-122.9, 47.33],
      [-123.0, 47.3],
      [-123.3, 47.28],
    ],
  },
  {
    // From Possession Point to Deception Pass, as in components/map/basins.ts
    name: "Whidbey Basin",
    outline: [
      [-122.624, 48.43],
      [-122.6, 48.455],
      [-122.53, 48.453],
      [-122.5, 48.44],
      [-122.306, 48.385],
      [-122.313, 48.236],
      [-122.286, 48.147],
      [-122.247, 48.1],
      [-122.155, 48.029],
      [-122.2, 47.94],
      [-122.285, 47.866],
      [-122.374, 47.902],
      [-122.374, 47.945],
      [-122.43, 48.012],
      [-122.548, 48.01],
      [-122.568, 48.06],
      [-122.588, 48.15],
      [-122.605, 48.184],
      [-122.656, 48.199],
      [-122.736, 48.214],
      [-122.755, 48.246],
      [-122.672, 48.392],
      [-122.668, 48.411],
    ],
  },
  {
    name: "Admiralty Inlet",
    outline: [
      [-122.82, 47.9],
      [-122.7, 47.9],
      [-122.6, 47.92],
      [-122.54, 47.96],
      [-122.53, 48.02],
      [-122.6, 48.23],
      [-122.82, 48.23],
    ],
  },
  {
    name: "Main Basin",
    outline: [
      [-122.76, 47.5],
      [-122.62, 47.33],
      [-122.5, 47.2],
      [-122.2, 47.2],
      [-122.2, 47.9],
      [-122.4, 48.0],
      [-122.55, 48.0],
      [-122.6, 47.92],
      [-122.56, 47.86],
      [-122.6, 47.79],
      [-122.7, 47.77],
    ],
  },
]

interface OsmElement {
  type: "way" | "relation"
  id: number
  tags: { name: string; "name:en"?: string }
  geometry?: { lat: number; lon: number }[]
  members?: { type: string; geometry?: { lat: number; lon: number }[] }[]
}

/** The outlines, from the cache if they are there. */
async function loadOutlines(): Promise<OsmElement[]> {
  if (!existsSync(CACHE)) {
    const response = await fetch(OVERPASS_URL, {
      method: "POST",
      // Overpass turns away clients that do not name themselves
      headers: { "User-Agent": "water-regions-build" },
      body: new URLSearchParams({ data: QUERY }),
    })
    if (!response.ok)
      throw new Error(`Overpass: HTTP ${response.status} (busy? try again)`)
    const text = await response.text()
    // A query that ran out of time still answers 200, with a remark
    const { remark } = JSON.parse(text) as { remark?: string }
    if (remark) throw new Error(`Overpass: ${remark}`)
    await fs.mkdir(path.dirname(CACHE), { recursive: true })
    await fs.writeFile(CACHE, text)
  }
  return JSON.parse(await fs.readFile(CACHE, "utf-8")).elements
}

/** Joins a relation's ways end to end into closed rings. */
function closedRings(element: OsmElement): LngLat[][] | null {
  const ways = (
    element.type === "way"
      ? [element.geometry]
      : (element.members ?? [])
          .filter((member) => member.type === "way")
          .map((member) => member.geometry)
  )
    .filter((way) => way !== undefined)
    .map((way) => way.map(({ lon, lat }): LngLat => [lon, lat]))
  const same = (a: LngLat, b: LngLat) => a[0] === b[0] && a[1] === b[1]
  const rings: LngLat[][] = []
  while (ways.length) {
    let ring = ways.pop()!
    while (!same(ring[0], ring[ring.length - 1])) {
      const end = ring[ring.length - 1]
      const next = ways.findIndex(
        (way) => same(way[0], end) || same(way[way.length - 1], end)
      )
      if (next < 0) return null
      const [way] = ways.splice(next, 1)
      if (!same(way[0], end)) way.reverse()
      ring = ring.concat(way.slice(1))
    }
    rings.push(ring)
  }
  return rings.length ? rings : null
}

/** Calls `fill` for every run of cells whose middles are inside (even-odd). */
function scan(
  rings: LngLat[][],
  rows: number,
  toGrid: (point: LngLat) => LngLat,
  fill: (row: number, from: number, to: number) => void
) {
  const crossings = new Map<number, number[]>()
  for (const ring of rings) {
    const points = ring.map(toGrid)
    for (let i = 0; i + 1 < points.length; i++) {
      let [a, b] = [points[i], points[i + 1]]
      if (a[1] > b[1]) [a, b] = [b, a]
      const last = Math.min(rows, Math.ceil(b[1] - 0.5))
      for (let r = Math.max(0, Math.ceil(a[1] - 0.5)); r < last; r++) {
        const x = a[0] + ((r + 0.5 - a[1]) / (b[1] - a[1])) * (b[0] - a[0])
        const row = crossings.get(r)
        if (row) row.push(x)
        else crossings.set(r, [x])
      }
    }
  }
  for (const [r, xs] of crossings) {
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2)
      fill(r, Math.ceil(xs[i] - 0.5), Math.ceil(xs[i + 1] - 0.5))
  }
}

async function main() {
  const maskFile = await fs.readFile("public/data/land-mask.bin")
  const mask = decodeLandMask(new Uint8Array(maskFile).buffer)
  const scale = 2 ** (MASK_ZOOM - REGION_ZOOM)
  const col0 = mask.col0 / scale
  const row0 = mask.row0 / scale
  const cols = mask.cols / scale
  const rows = mask.rows / scale
  const toGrid = ([lng, lat]: LngLat): LngLat => [
    lngToCell(lng) - col0,
    latToCell(lat) - row0,
  ]

  // Water where any of the mask's finer cells is
  const wet = new Uint8Array(cols * rows)
  for (let r = 0; r < mask.rows; r++)
    for (let c = 0; c < mask.cols; c++)
      if (!isLand(mask, mask.col0 + c, mask.row0 + r))
        wet[Math.floor(r / scale) * cols + Math.floor(c / scale)] = 1

  const elements = await loadOutlines()

  // ── the outlines, the large ones first so that a bay wins over its strait
  const waters = elements.flatMap((element) => {
    const id = `${element.type[0]}${element.id}`
    if (LEFT_OUT.has(id)) return []
    const rings = closedRings(element)
    if (!rings) {
      console.log(
        `left out, not a closed outline: ${element.tags.name} (${id})`
      )
      return []
    }
    const runs: [number, number, number][] = []
    let size = 0
    scan(rings, rows, toGrid, (row, from, to) => {
      from = Math.max(0, from)
      to = Math.min(cols, to)
      if (to <= from) return
      runs.push([row, from, to])
      size += to - from
    })
    const name = RENAME[id] ?? element.tags["name:en"] ?? element.tags.name
    return size ? [{ id, name, runs, size }] : []
  })
  waters.sort((a, b) => b.size - a.size)
  for (const id of Object.keys(RENAME))
    if (!waters.some((water) => water.id === id))
      throw new Error(`${id} (${RENAME[id]}) is no longer in OpenStreetMap`)

  const cells = new Uint16Array(cols * rows)
  let overlap = 0
  waters.forEach(({ runs }, i) => {
    for (const [row, from, to] of runs)
      for (let at = row * cols + from; at < row * cols + to; at++) {
        if (!wet[at]) continue
        if (cells[at]) overlap++
        cells[at] = i + 1
      }
  })

  // ── the gaps, one cell further from the regions at a time ────────────────
  let edge: number[] = []
  for (let at = 0; at < cells.length; at++) if (cells[at]) edge.push(at)
  const named = edge.length
  let filled = 0
  for (let step = 0; step < FILL_CELLS; step++) {
    const next: number[] = []
    for (const at of edge) {
      const c = at % cols
      for (const to of [
        at - cols,
        at + cols,
        c > 0 ? at - 1 : -1,
        c < cols - 1 ? at + 1 : -1,
      ]) {
        if (to < 0 || to >= cells.length || cells[to] || !wet[to]) continue
        cells[to] = cells[at]
        next.push(to)
      }
    }
    filled += next.length
    edge = next
  }

  // ── Puget Sound's basins ─────────────────────────────────────────────────
  const inBasin = BASINS.map(({ outline }) => {
    const inside = new Uint8Array(cols * rows)
    scan([[...outline, outline[0]]], rows, toGrid, (row, from, to) =>
      inside.fill(
        1,
        row * cols + Math.max(0, from),
        row * cols + Math.min(cols, to)
      )
    )
    return inside
  })
  const sizes = new Uint32Array(waters.length)
  const shares = BASINS.map(() => new Uint32Array(waters.length))
  cells.forEach((value, at) => {
    if (!value) return
    sizes[value - 1]++
    inBasin.forEach((inside, b) => (shares[b][value - 1] += inside[at]))
  })
  const all = waters.map(({ id, name }, i): WaterRegion => {
    const b = shares.findIndex((share) => share[i] * 2 > sizes[i])
    const part = Math.max(...shares.map((share) => share[i])) / sizes[i]
    if (part > 0.1 && part < 0.9)
      console.log(`${name} (${id}): ${Math.round(part * 100)}% in one basin`)
    return b < 0 ? { id, name } : { id, name, basin: BASINS[b].name }
  })

  // Those too small to have a cell of their own are not listed
  const place = new Uint16Array(waters.length + 1)
  const regions = all.filter((_, i) => sizes[i] > 0)
  regions.forEach((region, i) => (place[all.indexOf(region) + 1] = i + 1))
  cells.forEach((value, at) => (cells[at] = place[value]))

  const bytes = encodeRegions(
    {
      col0,
      row0,
      cols,
      rows,
      attribution: "© OpenStreetMap contributors, ODbL",
      regions,
    },
    cells
  )
  await fs.writeFile(OUT, bytes)
  for (const { name } of BASINS)
    console.log(
      `${name}: ${regions
        .filter((r) => r.basin === name)
        .map((r) => r.name)
        .join(", ")}`
    )
  console.log(
    `${OUT}: ${regions.length} regions, ${cols} x ${rows} cells, ` +
      `${Math.round(bytes.length / 1024)} KB; ${named} cells named, ` +
      `${filled} filled in, ${overlap} in two outlines`
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
