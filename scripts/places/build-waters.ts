/**
 * Builds the waters of the whole ocean model, for the Ask the Data page and
 * its assistant:
 *
 *   pnpm run waters:build
 *
 *   - ocean-waters.bin: which water a point is in (lib/places/regions.ts), as
 *     water-regions.bin but from Oregon to Queen Charlotte Strait, with the
 *     open sea divided too;
 *   - ocean-waters.json: the same waters' outlines, smoothed, for the map;
 *   - backend/world/data/water-cells.bin.gz: the water each cell of the
 *     model's grid is in.
 *
 * Inside the box of water-regions.bin (`pnpm run regions:build`) it is that
 * file; outside, OpenStreetMap's bays and straits. What has no name there is
 * the open sea, divided by us: by coast, and at 200 m into shelf and deep
 * water. Needs the network: OpenStreetMap (cached in .cache/places) and the
 * model's grid and depths.
 *
 * Licence: as water-regions.bin, © OpenStreetMap contributors, ODbL.
 */
import { promises as fs } from "fs"
import { gzipSync } from "zlib"

import {
  decodeLandMask,
  isLand,
  MASK_ZOOM,
} from "../../app/interactive/landMask"
import { decodeBytes } from "../../lib/ocean/encoding"
import {
  fetchGrid,
  fetchHypoxiaDepth,
  fetchHypoxiaManifest,
} from "../../lib/ocean/fetchers"
import {
  cellToLat,
  cellToLng,
  decodeRegions,
  encodeRegions,
  forEachRun,
  latToCell,
  lngToCell,
  REGION_ZOOM,
  type WaterRegion,
} from "../../lib/places/regions"
import { closedRings, loadOutlines, scan } from "./osm-waters"
import { patches, traceOutlines, type Point } from "./outlines"
import { withOwnNames } from "./own-names"
import type { LngLat } from "./water"

const NAMED = "public/data/water-regions.bin"
const OUT = "public/data/ocean-waters.bin"
const OUTLINES_OUT = "public/data/ocean-waters.json"
const BACKEND_OUT = "backend/world/data/ocean-waters.bin"
const CELLS_OUT = "backend/world/data/water-cells.bin.gz"

/** The model's grid, and a little */
const [SOUTH, WEST, NORTH, EAST] = [44.15, -127.25, 51.85, -121.8]
const OSM_BOUNDS = "41.9,-130.1,52.1,-121.9"
const OSM_CACHE = ".cache/places/osm-waters-wide.json"

/** Where the shelf ends, m */
const SHELF_DEPTH = 200
/** The outer coast from south to north; water west of it is the open sea */
const OUTER_COAST: LngLat[] = [
  [-123.9, 44],
  [-123.87, 46.2],
  [-124.03, 46.25],
  [-124.0, 47],
  [-124.6, 48.2],
  [-124.72, 48.39],
  [-124.75, 48.62],
  [-125.3, 48.87],
  [-126.0, 49.25],
  [-127.0, 49.95],
  [-128.4, 50.8],
]
const COASTS = [
  { south: 48.45, name: "Vancouver Island" },
  { south: 46.25, name: "Washington" },
  { south: -90, name: "Oregon" },
]
/** River water the model holds and OpenStreetMap has no bay for */
const RIVERS = [
  { name: "Columbia River estuary", box: [46.1, -124.04, 46.35, -122.5] },
  { name: "Fraser River", box: [49.05, -123.2, 49.3, -121.8] },
]

/** How far a water may grow over model cells without a name, in cells */
const FILL_CELLS = 150
/**
 * How far the outlines go inland, in cells of about 100 m: the map clips them
 * to its own shoreline, which is finer than the model's
 */
const INLAND_CELLS = 15
/** A patch smaller than this becomes part of what is around it */
const SMALL_PATCH = 12
/** The open sea's borders follow the model's cells, up to 3 km wide */
const OPEN_SEA_TOLERANCE = 12
/** Outline coordinates are whole numbers of 1/4 cell */
const PRECISION = 4

const coastAt = (lat: number) => {
  const i = OUTER_COAST.findIndex(([, y]) => y > lat)
  if (i < 1) return i ? -128.4 : OUTER_COAST[0][0]
  const [[ax, ay], [bx, by]] = [OUTER_COAST[i - 1], OUTER_COAST[i]]
  return ax + ((lat - ay) / (by - ay)) * (bx - ax)
}

/** For each cell of a side, the nearest of the model's (ascending) places */
function nearestOf(places: ArrayLike<number>, at: number[]): Int32Array {
  return Int32Array.from(at, (value) => {
    let best = 0
    for (let i = 1; i < places.length; i++)
      if (Math.abs(places[i] - value) < Math.abs(places[best] - value)) best = i
    return best
  })
}

async function main() {
  const named = decodeRegions(new Uint8Array(await fs.readFile(NAMED)).buffer)
  const mask = decodeLandMask(
    new Uint8Array(await fs.readFile("public/data/land-mask.bin")).buffer
  )
  const model = await fetchGrid()
  const depth = decodeBytes(
    await fetchHypoxiaDepth(),
    (await fetchHypoxiaManifest()).depth.encoding
  )

  const col0 = Math.floor(lngToCell(WEST))
  const row0 = Math.floor(latToCell(NORTH))
  const cols = Math.ceil(lngToCell(EAST)) - col0
  const rows = Math.ceil(latToCell(SOUTH)) - row0
  const size = cols * rows
  const lngs = Array.from({ length: cols }, (_, c) => cellToLng(col0 + c + 0.5))
  const lats = Array.from({ length: rows }, (_, r) => cellToLat(row0 + r + 0.5))
  const modelCol = nearestOf(model.lon, lngs)
  const modelRow = nearestOf(model.lat, lats)
  const modelCell = (at: number) =>
    modelRow[Math.floor(at / cols)] * model.cols + modelCol[at % cols]

  // ── what is known already ────────────────────────────────────────────────
  const cells = new Uint16Array(size)
  const waters: (WaterRegion & { openSea?: boolean })[] = [...named.regions]
  forEachRun(named, (row, col, end, value) => {
    const start = (row + named.row0 - row0) * cols + named.col0 - col0
    cells.fill(value, start + col, start + end)
  })
  /** 0 outside the land mask, 1 land, 2 water (lakes too) */
  const mapped = new Uint8Array(size)
  const scale = 2 ** (MASK_ZOOM - REGION_ZOOM)
  for (let r = 0; r < mask.rows / scale; r++)
    for (let c = 0; c < mask.cols / scale; c++) {
      const [x, y] = [
        mask.col0 / scale + c - col0,
        mask.row0 / scale + r - row0,
      ]
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue
      let water = false
      for (let i = 0; i < scale * scale; i++)
        water ||= !isLand(
          mask,
          mask.col0 + c * scale + (i % scale),
          mask.row0 + r * scale + Math.floor(i / scale)
        )
      mapped[y * cols + x] = water ? 2 : 1
    }
  const isModelWater = (at: number) => Number.isFinite(depth[modelCell(at)])

  // ── bays and straits beyond that box, the large ones first ───────────────
  const toGrid = ([lng, lat]: LngLat): LngLat => [
    lngToCell(lng) - col0,
    latToCell(lat) - row0,
  ]
  const outside = (await loadOutlines(OSM_BOUNDS, OSM_CACHE)).flatMap(
    (element) => {
      const found: number[] = []
      let inModel = false
      const rings = closedRings(element)
      if (rings)
        scan(rings, rows, toGrid, (row, from, to) => {
          for (let c = Math.max(0, from); c < Math.min(cols, to); c++) {
            const at = row * cols + c
            if (mapped[at]) continue
            found.push(at)
            inModel ||= isModelWater(at)
          }
        })
      return inModel ? [{ element, found }] : []
    }
  )
  outside.sort((a, b) => b.found.length - a.found.length)
  for (const { element, found } of outside) {
    const id = `${element.type[0]}${element.id}`
    let i = waters.findIndex((water) => water.id === id)
    if (i < 0)
      i =
        waters.push({
          id,
          name: element.tags["name:en"] ?? element.tags.name,
        }) - 1
    for (const at of found) cells[at] = i + 1
  }

  // ── the open sea and the rivers ──────────────────────────────────────────
  const valueOf = (name: string, openSea: boolean) => {
    let i = waters.findIndex((water) => water.name === name && !water.basin)
    if (i < 0)
      i =
        waters.push({
          id: name.toLowerCase().replaceAll(" ", "-"),
          name,
          ...(openSea && { openSea }),
        }) - 1
    return i + 1
  }
  for (let at = 0; at < size; at++) {
    if (cells[at] || mapped[at] === 1 || !isModelWater(at)) continue
    const lat = lats[Math.floor(at / cols)]
    const lng = lngs[at % cols]
    if (lng < coastAt(lat)) {
      const coast = COASTS.find(({ south }) => lat >= south)!.name
      cells[at] = valueOf(
        depth[modelCell(at)] < SHELF_DEPTH
          ? `${coast} shelf`
          : `Open ocean off ${coast}`,
        true
      )
    } else {
      const river = RIVERS.find(
        ({ box: [south, west, north, east] }) =>
          lat > south && lat < north && lng > west && lng < east
      )
      if (river) cells[at] = valueOf(river.name, false)
    }
  }

  /** Gives cells without a water that of a neighbour, a cell at a time */
  const grow = (steps: number, may: (at: number) => boolean) => {
    let edge: number[] = []
    for (let at = 0; at < size; at++) if (cells[at]) edge.push(at)
    for (let step = 0; step < steps && edge.length; step++) {
      const next: number[] = []
      for (const at of edge) {
        const c = at % cols
        for (const to of [
          at - cols,
          at + cols,
          c > 0 ? at - 1 : -1,
          c < cols - 1 ? at + 1 : -1,
        ]) {
          if (to < 0 || to >= size || cells[to] || !may(to)) continue
          cells[to] = cells[at]
          next.push(to)
        }
      }
      edge = next
    }
  }
  const dropSmall = () => {
    const { ids, sizes } = patches(cells, cols)
    for (let at = 0; at < size; at++)
      if (sizes[ids[at]] < SMALL_PATCH) cells[at] = 0
  }
  grow(FILL_CELLS, (at) => mapped[at] !== 1 && isModelWater(at))
  // What the model's coarse shore leaves out, along the real one
  grow(20, (at) => mapped[at] === 2)

  // Listed only when they have a cell; numbered again
  const listed = () => {
    const counts = new Uint32Array(waters.length + 1)
    for (const value of cells) counts[value]++
    return counts
  }
  const counts = listed()
  const place = new Uint16Array(waters.length + 1)
  let kept = waters.filter((_, i) => counts[i + 1] > 0)
  kept.forEach((water, i) => (place[waters.indexOf(water) + 1] = i + 1))
  for (let at = 0; at < size; at++) cells[at] = place[cells[at]]

  const header = {
    col0,
    row0,
    cols,
    rows,
    attribution: named.attribution,
  }
  const encoded = () => encodeRegions({ ...header, regions: kept }, cells)
  kept = withOwnNames(decodeRegions(encoded().buffer as ArrayBuffer))
  const bytes = encoded()
  await fs.writeFile(OUT, bytes)
  await fs.writeFile(BACKEND_OUT, bytes)

  // ── inland, so that no gap shows at the shore ────────────────────────────
  dropSmall()
  // not into lakes: the map would colour them
  grow(INLAND_CELLS, (at) => mapped[at] !== 2 || isModelWater(at))

  const modelCells = new Uint16Array(model.rows * model.cols)
  let missed = 0
  for (let r = 0; r < model.rows; r++)
    for (let c = 0; c < model.cols; c++) {
      const i = r * model.cols + c
      if (!Number.isFinite(depth[i])) continue
      const x = Math.floor(lngToCell(model.lon[c])) - col0
      const y = Math.floor(latToCell(model.lat[r])) - row0
      modelCells[i] = cells[y * cols + x] ?? 0
      if (!modelCells[i]) missed++
    }
  await fs.writeFile(
    CELLS_OUT,
    gzipSync(new Uint8Array(modelCells.buffer), { level: 9 })
  )

  const { shapes, borders } = traceOutlines(cells, cols, rows, (a, b) =>
    kept[a - 1].openSea && kept[b - 1].openSea ? OPEN_SEA_TOLERANCE : 1
  )
  /** Each point as its step from the one before */
  const pack = (line: Point[]) => {
    let [x, y] = [0, 0]
    return line.flatMap(([px, py]) => {
      const [nx, ny] = [Math.round(px * PRECISION), Math.round(py * PRECISION)]
      const step = [nx - x, ny - y]
      ;[x, y] = [nx, ny]
      return step
    })
  }
  const final = listed()
  const json = JSON.stringify({
    attribution: named.attribution,
    col0,
    row0,
    precision: PRECISION,
    waters: kept.map(({ id, name }, i) => ({ id, name, cells: final[i + 1] })),
    shapes: shapes.map(({ value, rings }) => ({
      water: value - 1,
      rings: rings.map(pack),
    })),
    borders: borders.map(({ between, line }) => ({
      between: between.map((value) => value - 1),
      line: pack(line),
    })),
  })
  await fs.writeFile(OUTLINES_OUT, json)

  const kb = (data: string | Uint8Array) =>
    `${Math.round(data.length / 1024)} KB (${Math.round(gzipSync(data).length / 1024)} KB zipped)`
  console.log(`${cols} x ${rows} cells, ${kept.length} waters`)
  console.log(`${OUT}: ${kb(bytes)}`)
  console.log(
    `${OUTLINES_OUT}: ${kb(json)}, ${shapes.length} shapes, ${borders.length} borders`
  )
  console.log(`${missed} of the model's water cells are in no water`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
