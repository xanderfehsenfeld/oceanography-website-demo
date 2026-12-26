/** Reading OpenStreetMap's bays and straits, for the region builds. */
import { existsSync, promises as fs } from "fs"
import path from "path"

import { LngLat } from "./water"

const OVERPASS_URL = "https://overpass-api.de/api/interpreter"
const query = (bounds: string) => `[out:json][timeout:170];
(way["natural"~"^(bay|strait)$"]["name"](${bounds});
relation["natural"~"^(bay|strait)$"]["name"](${bounds}););
out geom;`

export interface OsmElement {
  type: "node" | "way" | "relation"
  id: number
  tags: {
    name: string
    "name:en"?: string
    place?: string
    population?: string
  }
  /** Of a node */
  lat?: number
  lon?: number
  geometry?: { lat: number; lon: number }[]
  members?: { type: string; geometry?: { lat: number; lon: number }[] }[]
}

/** What a query finds, from the cache if it is there. */
export async function overpass<T>(data: string, cache: string): Promise<T[]> {
  if (!existsSync(cache)) {
    const response = await fetch(OVERPASS_URL, {
      method: "POST",
      // Overpass turns away clients that do not name themselves
      headers: { "User-Agent": "water-regions-build" },
      body: new URLSearchParams({ data }),
    })
    if (!response.ok)
      throw new Error(`Overpass: HTTP ${response.status} (busy? try again)`)
    const text = await response.text()
    // A query that ran out of time still answers 200, with a remark
    const { remark } = JSON.parse(text) as { remark?: string }
    if (remark) throw new Error(`Overpass: ${remark}`)
    await fs.mkdir(path.dirname(cache), { recursive: true })
    await fs.writeFile(cache, text)
  }
  return JSON.parse(await fs.readFile(cache, "utf-8")).elements
}

/** The named bays and straits. */
export const loadOutlines = (
  /** South, west, north, east */
  bounds: string,
  cache: string
) => overpass<OsmElement>(query(bounds), cache)

/** Joins a relation's ways end to end into closed rings. */
export function closedRings(element: OsmElement): LngLat[][] | null {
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
export function scan(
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
