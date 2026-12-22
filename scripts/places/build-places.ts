/**
 * Builds `public/data/places.json`: the named water bodies the maps label
 * and site search finds.
 *
 *   pnpm run places:build [-- --cache <dir>]
 *
 * What is in the file is decided by hand, in `curation.ts`. This script
 * adds to each entry what the gazetteers know (the official spelling, an
 * id, a point to start from), settles the label point in the middle of the
 * water and refuses to write a label that would sit on land.
 *
 * Sources and licences:
 *
 *   - USGS Geographic Names Information System (GNIS), Domestic Names,
 *     state files for Washington and Oregon. Public domain (US Government
 *     work). https://www.usgs.gov/tools/geographic-names-information-system-gnis
 *   - Canadian Geographical Names Database (CGNDB), Natural Resources
 *     Canada, British Columbia file (names supplied by the BC Geographical
 *     Names Office). Open Government Licence - Canada, which asks for the
 *     statement "Contains information licensed under the Open Government
 *     Licence - Canada". It is shown on the site's credits page.
 *     https://natural-resources.canada.ca/earth-sciences/geography/download-geographical-names-data/9245
 *   - By hand (`source: "hand"` in curation.ts): the informal basin names
 *     oceanographers use for Puget Sound, and undersea canyons and banks,
 *     which neither gazetteer file carries.
 *
 * Label points are tested against the basemap's water polygons
 * (OpenMapTiles from OpenStreetMap, the coastline of record: see the specs'
 * "Decisions"). Nothing is copied from them into the output.
 *
 * Downloads go to a cache directory that is not committed (`.cache/places`
 * by default, which .gitignore already covers).
 */
import { promises as fs } from "fs"
import path from "path"
import { inflateRawSync } from "zlib"

import { CuratedPlace, PLACES } from "./curation"
import { cached, LngLat, Water, WaterKind } from "./water"

const OUT_FILE = path.join(process.cwd(), "public/data/places.json")
/** Names and positions only, for the backend's assistant */
const BACKEND_FILE = path.join(process.cwd(), "backend/world/data/places.json")

/**
 * West, south, east, north: where the maps have a basemap to label. South
 * and west are the basemap tile set's edges; east and north are the limits
 * of the map camera.
 */
export const DOMAIN: [number, number, number, number] = [
  -129.08, 45.11, -121.5, 51.67,
]

const GNIS_URL = (state: string) =>
  `https://prd-tnm.s3.amazonaws.com/StagedProducts/GeographicNames/DomesticNames/DomesticNames_${state}_Text.zip`
const CGNDB_URL =
  "https://ftp.cartes.canada.ca/pub/nrcan_rncan/vector/geobase_cgn_toponyme/prov_csv_eng/cgn_bc_csv_eng.zip"

const ATTRIBUTION = [
  {
    name: "U.S. Geological Survey, Geographic Names Information System (GNIS)",
    url: "https://www.usgs.gov/tools/geographic-names-information-system-gnis",
    licence: "Public domain (US Government work)",
  },
  {
    name: "Natural Resources Canada, Canadian Geographical Names Database (CGNDB)",
    url: "https://natural-resources.canada.ca/earth-sciences/geography/download-geographical-names-data/9245",
    licence: "Open Government Licence - Canada",
    statement:
      "Contains information licensed under the Open Government Licence - Canada.",
  },
  {
    name: "Basin names and undersea features added by hand",
    url: "https://github.com/xanderfehsenfeld/oceanography-website-demo/blob/main/scripts/places/curation.ts",
  },
]

/** Site zoom a search result opens at, by rank (0 is never labelled) */
const VIEW_ZOOM = [8, 8, 10, 11, 12, 13]

// ── downloads ───────────────────────────────────────────────────────────────

/** The one file in a zip whose name matches; enough of the format for that. */
function unzipEntry(zip: Buffer, match: RegExp): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error("not a zip file")
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString("utf-8", at + 46, at + 46 + nameLength)
    if (match.test(name)) {
      const start =
        local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(start, start + size)
      return (method === 0 ? data : inflateRawSync(data)).toString("utf-8")
    }
    at += 46 + nameLength + extraLength + commentLength
  }
  throw new Error(`no ${match} in the zip file`)
}

// ── gazetteers ──────────────────────────────────────────────────────────────

interface GazetteerEntry {
  name: string
  point: LngLat
}

/** One CSV record, with quoted fields ("a, b" and "" for a quote). */
function csvFields(line: string): string[] {
  const out: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') field += line[++i]
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ",") {
      out.push(field)
      field = ""
    } else field += c
  }
  out.push(field)
  return out
}

async function loadGazetteers(
  cacheDir: string,
  wanted: Set<string>
): Promise<Map<string, GazetteerEntry>> {
  const found = new Map<string, GazetteerEntry>()

  if ([...wanted].some((id) => id.startsWith("gnis:"))) {
    for (const state of ["WA", "OR"]) {
      const zip = await cached(cacheDir, `gnis_${state}.zip`, GNIS_URL(state))
      if (!zip) throw new Error(`GNIS file for ${state} not found`)
      // feature_id|feature_name|feature_class|…|prim_lat_dec|prim_long_dec|…
      const lines = unzipEntry(zip, /DomesticNames_\w+\.txt$/).split(/\r?\n/)
      const header = lines[0].replace(/^\uFEFF/, "").split("|")
      const lat = header.indexOf("prim_lat_dec")
      const lng = header.indexOf("prim_long_dec")
      for (const line of lines.slice(1)) {
        const id = `gnis:${line.slice(0, line.indexOf("|"))}`
        if (!wanted.has(id) || found.has(id)) continue
        const fields = line.split("|")
        found.set(id, {
          name: fields[1],
          point: [Number(fields[lng]), Number(fields[lat])],
        })
      }
    }
  }

  if ([...wanted].some((id) => id.startsWith("cgndb:"))) {
    const zip = await cached(cacheDir, "cgn_bc.zip", CGNDB_URL)
    if (!zip) throw new Error("CGNDB file for British Columbia not found")
    const lines = unzipEntry(zip, /\.csv$/).split(/\r?\n/)
    const header = csvFields(lines[0].replace(/^\uFEFF/, ""))
    const name = header.indexOf("Geographical Name")
    const lat = header.indexOf("Latitude")
    const lng = header.indexOf("Longitude")
    for (const line of lines.slice(1)) {
      const id = `cgndb:${line.slice(0, line.indexOf(","))}`
      if (!wanted.has(id)) continue
      const fields = csvFields(line)
      found.set(id, {
        name: fields[name],
        point: [Number(fields[lng]), Number(fields[lat])],
      })
    }
  }

  return found
}

// ── label points ────────────────────────────────────────────────────────────

const METERS_PER_DEGREE = 111_320
const STEP_M = 100
/**
 * By rank: how far a gazetteer's point may be moved to find mid-water, and
 * the distance from shore beyond which more is no better. Small features
 * get little of both, or their label would leave them for the open water
 * next door.
 */
const SEARCH_M = [2500, 2500, 2500, 2500, 1500, 800]
const CLEARANCE_CAP_M = [1500, 1500, 1500, 1500, 800, 400]
/** A point placed by hand is only fine-tuned */
const PLACED_SEARCH_M = 600
/** A metre further from where the label was put must gain this much room */
const MOVE_COST = 0.5

const offset = ([lng, lat]: LngLat, east: number, north: number): LngLat => [
  lng + east / (METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180)),
  lat + north / METERS_PER_DEGREE,
]

/**
 * The point near `start` with the most room around it: the middle of the
 * channel. Returns the point, how far it moved and its distance from shore
 * (0 when there is no water within `radiusM` at all).
 */
async function settle(
  water: Water,
  kind: WaterKind,
  start: LngLat,
  radiusM: number,
  capM: number
) {
  const reach = Math.round(radiusM / STEP_M)
  const cap = Math.round(capM / STEP_M)
  const half = reach + cap
  const side = 2 * half + 1
  const wet = new Uint8Array(side * side)
  await Promise.all(
    Array.from(wet, async (_, i) => {
      const col = (i % side) - half
      const row = Math.floor(i / side) - half
      if (await water.at(offset(start, col * STEP_M, row * STEP_M), kind))
        wet[i] = 1
    })
  )

  const clearance = (col: number, row: number) => {
    let nearest = cap
    for (let dr = -cap; dr <= cap; dr++)
      for (let dc = -cap; dc <= cap; dc++) {
        if (wet[(row + dr + half) * side + col + dc + half]) continue
        nearest = Math.min(nearest, Math.hypot(dr, dc))
      }
    return nearest
  }

  let best = { col: 0, row: 0, score: -Infinity, clearance: 0 }
  for (let row = -reach; row <= reach; row++)
    for (let col = -reach; col <= reach; col++) {
      const moved = Math.hypot(col, row)
      if (moved > reach || !wet[(row + half) * side + col + half]) continue
      const room = clearance(col, row)
      const score = room - MOVE_COST * moved
      if (score > best.score) best = { col, row, score, clearance: room }
    }

  return {
    point: offset(start, best.col * STEP_M, best.row * STEP_M),
    movedM: Math.hypot(best.col, best.row) * STEP_M,
    clearanceM: best.clearance * STEP_M,
  }
}

const mercatorY = (lat: number) =>
  Math.asinh(Math.tan((lat * Math.PI) / 180)) * (180 / Math.PI)

/**
 * The angle of the line a → b on a north-up map, in degrees anticlockwise
 * from east, turned so that text along it reads left to right.
 */
function axisAngle([a, b]: [LngLat, LngLat]): number {
  const degrees =
    (Math.atan2(mercatorY(b[1]) - mercatorY(a[1]), b[0] - a[0]) * 180) / Math.PI
  const upright = degrees > 90 ? degrees - 180 : degrees <= -90 ? degrees + 180 : degrees
  return Math.round(upright)
}

const slug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

const round = (v: number, places: number) => Number(v.toFixed(places))
const isLand = (place: CuratedPlace) =>
  place.kind === "land" || place.kind === "city"

// ── build ───────────────────────────────────────────────────────────────────

async function main() {
  const cacheFlag = process.argv.indexOf("--cache")
  const cacheDir = path.resolve(
    cacheFlag > 0 ? process.argv[cacheFlag + 1] : ".cache/places"
  )

  const gazetteer = await loadGazetteers(
    cacheDir,
    new Set(PLACES.map((place) => place.source))
  )
  const water = new Water(cacheDir)
  const problems: string[] = []
  const notes: string[] = []
  const features = []

  for (const place of PLACES) {
    const entry = gazetteer.get(place.source)
    if (place.source !== "hand" && !entry) {
      problems.push(`${place.name}: ${place.source} is not in the gazetteer files`)
      continue
    }
    const placed: LngLat | undefined =
      place.at ??
      (place.axis && [
        (place.axis[0][0] + place.axis[1][0]) / 2,
        (place.axis[0][1] + place.axis[1][1]) / 2,
      ])
    let label = placed ?? entry?.point
    if (!label) {
      problems.push(`${place.name}: needs "at" or "axis" (no gazetteer point)`)
      continue
    }

    if (!isLand(place)) {
      // A gazetteer's point may be at the feature's mouth or on its shore,
      // so look further from it than from a point placed by hand
      const settled = await settle(
        water,
        // Salt water for the sea's names: a pond beside an inlet must not
        // pass for the inlet
        place.water ??
          (place.kind === "lake" || place.kind === "river-mouth" ? "any" : "sea"),
        label,
        placed ? Math.min(PLACED_SEARCH_M, SEARCH_M[place.rank]) : SEARCH_M[place.rank],
        CLEARANCE_CAP_M[place.rank]
      )
      if (settled.clearanceM === 0) {
        problems.push(
          `${place.name}: no water near ${label.join(", ")} in the basemap` +
            (entry ? ` (gazetteer: ${entry.point.join(", ")})` : "")
        )
        continue
      }
      if (settled.movedM > 0)
        notes.push(
          `${place.name}: moved ${settled.movedM.toFixed(0)} m to mid-water` +
            ` (${settled.clearanceM.toFixed(0)} m from shore)`
        )
      label = settled.point
    }

    const [west, south, east, north] = DOMAIN
    if (label[0] < west || label[0] > east || label[1] < south || label[1] > north)
      problems.push(`${place.name}: ${label.join(", ")} is outside the map`)

    // The gazetteer's spelling is an alias when the map uses another name
    const aliases = [
      ...(entry && entry.name !== place.name ? [entry.name] : []),
      ...(place.aliases ?? []),
    ].filter((alias, i, all) => all.indexOf(alias) === i)

    label = [round(label[0], 4), round(label[1], 4)]
    features.push({
      type: "Feature",
      id: slug(place.name),
      properties: {
        name: place.name,
        kind: place.kind,
        rank: place.rank,
        label,
        ...(place.angle !== undefined
          ? { angle: place.angle }
          : place.axis
            ? { angle: axisAngle(place.axis) }
            : {}),
        view: {
          lat: label[1],
          lng: label[0],
          zoom: place.zoom ?? VIEW_ZOOM[place.rank],
        },
        ...(aliases.length ? { aliases } : {}),
        source: place.source,
      },
      geometry: { type: "Point", coordinates: label },
    })
  }

  const ids = new Set<string>()
  for (const feature of features) {
    if (ids.has(feature.id)) problems.push(`two places are called ${feature.id}`)
    ids.add(feature.id)
  }

  notes.forEach((note) => console.log(note))
  if (problems.length) {
    problems.forEach((problem) => console.error(`✗ ${problem}`))
    throw new Error(`${problems.length} place(s) need fixing in curation.ts`)
  }

  // One feature per line: small, and a changed place is a one-line diff
  const json = [
    "{",
    `"type": "FeatureCollection",`,
    `"attribution": ${JSON.stringify(ATTRIBUTION)},`,
    `"bbox": ${JSON.stringify(DOMAIN)},`,
    `"features": [`,
    features.map((feature) => JSON.stringify(feature)).join(",\n"),
    "]",
    "}",
    "",
  ].join("\n")
  await fs.writeFile(OUT_FILE, json)

  const forBackend = features.map(({ properties, geometry }) =>
    JSON.stringify({
      name: properties.name,
      kind: properties.kind,
      lat: geometry.coordinates[1],
      lon: geometry.coordinates[0],
    })
  )
  await fs.writeFile(BACKEND_FILE, `[\n  ${forBackend.join(",\n  ")}\n]\n`)

  const byRank = features.reduce<Record<number, number>>((count, feature) => {
    const { rank } = feature.properties
    count[rank] = (count[rank] ?? 0) + 1
    return count
  }, {})
  console.log(
    `${features.length} places → ${path.relative(process.cwd(), OUT_FILE)}` +
      ` (${(json.length / 1024).toFixed(1)} KB); by rank: ${JSON.stringify(byRank)}`
  )
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
