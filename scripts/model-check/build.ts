/**
 * Builds public/data/model-check.json, how far LiveOcean is from the bottle
 * casts it is tested against (see lib/ocean/model-check.ts):
 *
 *   pnpm run modelcheck:build
 *
 * Reads the Observations Viewer's files (public/data/combined_bottle_*),
 * which hold each bottle and the model's value at its place, depth and time,
 * and the model's grid and sea floor from the ocean data (OCEAN_DATA_BASE,
 * by default the public bucket). Run it again when either changes.
 *
 * The errors (and their squares) are averaged within each cast and band
 * first, so that a cast counts once however many bottles it has.
 */
import { promises as fs } from "fs"

import {
  parseBottles,
  parseCasts,
  sourceName,
  START_YEAR,
  YEAR_COUNT,
  type FieldKey,
} from "../../app/interactive/observationsviewer/observations"
import { gunzipIfNeeded } from "../../lib/ocean/bytes"
import { decodeBytes } from "../../lib/ocean/encoding"
import { fetchHypoxiaManifest, OCEAN_DATA_BASE } from "../../lib/ocean/fetchers"
import { buildGrid, cellIndex, locateCell } from "../../lib/ocean/grid"
import {
  BAND_EDGES,
  halfOf,
  type CheckBand,
  type CheckCell,
  type CheckField,
  type ModelCheck,
} from "../../lib/ocean/model-check"
import type { GridJson } from "../../lib/ocean/types"
import { decodeRegions, regionAt } from "../../lib/places/regions"

const OUT = "public/data/model-check.json"
/** The same file, for the backend's assistant */
const BACKEND_OUT = "backend/world/data/model-check.json"
const MODEL = "cas7_t0_x4b"
/** The size of a dot's water, degrees: about 11 km, and never two basins */
const CELL_LAT = 0.1
const CELL_LNG = 0.15
/** A bottle within this share of the sea floor's depth is near the bottom */
const NEAR_BOTTOM = 0.8

const KEYS: Partial<Record<FieldKey, CheckField>> = {
  CT: "temp",
  SA: "salt",
  "DO (uM)": "oxygen",
  "NO3 (uM)": "NO3",
}

/** Who measured, short enough for the note on the map */
const SHORT: Record<string, string> = {
  dfo1: "Fisheries and Oceans Canada",
  LineP: "Fisheries and Oceans Canada",
  nceiPNW: "Fisheries and Oceans Canada",
  ecology_nc: "WA Ecology",
  nceiSalish: "WOAC cruises",
  nceiCoastal: "NOAA cruises",
}

const readJson = async (file: string) =>
  JSON.parse(await fs.readFile(file, "utf-8"))

async function get(path: string) {
  const response = await fetch(`${OCEAN_DATA_BASE}/${path}`)
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response
}

async function main() {
  const grid = buildGrid((await (await get("grid.json")).json()) as GridJson)
  const { depth: depthInfo } = await fetchHypoxiaManifest()
  const depth = decodeBytes(
    await gunzipIfNeeded(
      new Uint8Array(
        await (await get(`hypoxia/${depthInfo.file}`)).arrayBuffer()
      )
    ),
    depthInfo.encoding
  )
  const waters = decodeRegions(
    new Uint8Array(await fs.readFile("public/data/water-regions.bin")).buffer
  )

  const depthAt = (lng: number, lat: number) => {
    const cell = locateCell(grid, lat, lng)
    return cell ? depth[cellIndex(grid, cell)] : NaN
  }
  const areaOf = (lng: number, lat: number) => {
    const basin = regionAt(waters, lng, lat)?.basin
    if (basin) return basin
    const floor = depthAt(lng, lat)
    // The pipeline's boxes (backend/oceanpipe/regions.py), smallest first
    for (const id of ["juandefuca", "georgia", "columbia", "shelf"]) {
      const region = grid.regions.find((r) => r.id === id)
      const box = region?.box
      if (!region || !box) continue
      if (id === "shelf" && !(floor <= 200)) continue
      if (
        lat >= box.south &&
        lat <= box.north &&
        lng >= box.west &&
        lng <= box.east
      )
        return region.label
    }
    return lng < -124.5 ? "the open coast" : "other inland waters"
  }

  const sources: string[] = []
  const cells = new Map<string, CheckCell & { casts: number }>()
  let used = 0
  for (let year = START_YEAR; year < START_YEAR + YEAR_COUNT; year++) {
    const [info, measured, model] = await Promise.all(
      ["info", "obs", "mod"].map((kind) =>
        readJson(`public/data/combined_bottle_${year}_${MODEL}_${kind}.json`)
      )
    )
    const bottles = parseBottles(year, measured, model)
    for (const cast of parseCasts(year, info)) {
      const data = bottles.get(cast.id)
      if (!data) continue
      const area = areaOf(cast.lng, cast.lat)
      const key = [
        area,
        Math.floor(cast.lat / CELL_LAT),
        Math.floor(cast.lng / CELL_LNG),
      ].join("/")
      let cell = cells.get(key)
      if (!cell)
        cells.set(
          key,
          (cell = { lng: 0, lat: 0, area, sources: [], sums: {}, casts: 0 })
        )
      cell.lng += cast.lng
      cell.lat += cast.lat
      cell.casts++
      used++
      const name = SHORT[data.source] ?? sourceName(data.source)
      if (!sources.includes(name)) sources.push(name)
      const source = sources.indexOf(name)
      const counted = cell.sources.find(([s]) => s === source)
      if (counted) counted[1]++
      else cell.sources.push([source, 1])

      const half = halfOf((cast.month % 12) + 1)
      const floor = depthAt(cast.lng, cast.lat)
      for (const [key, field] of Object.entries(KEYS)) {
        const profile = data.profiles[key as FieldKey]
        if (!profile?.model) continue
        const errors = new Map<CheckBand, number[]>()
        const push = (band: CheckBand, e: number) =>
          errors.set(band, [...(errors.get(band) ?? []), e])
        let lowest = -1
        profile.depth.forEach((z, i) => {
          const e = profile.model![i] - profile.value[i]
          if (!Number.isFinite(e)) return
          push(BAND_EDGES.find(([, edge]) => z <= edge)![0], e)
          push("column", e)
          lowest = i
        })
        if (lowest >= 0 && profile.depth[lowest] >= NEAR_BOTTOM * floor)
          push("bottom", profile.model[lowest] - profile.value[lowest])

        const bands = (cell.sums[field] ??= {})
        for (const [band, es] of errors) {
          const e = es.reduce((a, b) => a + b, 0) / es.length
          const sums = (bands[band] ??= [
            [0, 0, 0],
            [0, 0, 0],
          ])[half]
          sums[0]++
          sums[1] += e
          sums[2] += es.reduce((a, b) => a + b * b, 0) / es.length
        }
      }
    }
  }

  const round = (x: number, digits: number) => +x.toFixed(digits)
  const check: ModelCheck = {
    model: MODEL,
    years: [START_YEAR, START_YEAR + YEAR_COUNT - 1],
    sources,
    cells: [...cells.values()].map(({ casts, sums, ...cell }) => ({
      ...cell,
      lng: round(cell.lng / casts, 3),
      lat: round(cell.lat / casts, 3),
      sums: Object.fromEntries(
        Object.entries(sums).map(([field, bands]) => [
          field,
          Object.fromEntries(
            Object.entries(bands).map(([band, halves]) => [
              band,
              halves.map(([n, e, s]) => [n, round(e, 2), round(s, 2)]),
            ])
          ),
        ])
      ) as CheckCell["sums"],
    })),
  }
  await fs.writeFile(OUT, JSON.stringify(check))
  await fs.copyFile(OUT, BACKEND_OUT)
  const { size } = await fs.stat(OUT)
  console.log(
    `${OUT}: ${used} casts in ${check.cells.length} cells, ${Math.round(size / 1000)} kB`
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
