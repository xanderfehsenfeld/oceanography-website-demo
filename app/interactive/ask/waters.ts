import {
  cellToLat,
  cellToLng,
  loadRegions,
  type RegionGrid,
} from "@/lib/places/regions"

import type { River } from "./scenes"

/**
 * The waters of the whole model, from `pnpm run waters:build`: a grid that
 * says which one a point is in, and their smoothed outlines to draw.
 */
export type Ring = [number, number][]

export interface Water {
  id: string
  name: string
  /** Its size, in the region grid's cells */
  cells: number
}

export interface WaterShape {
  water: Water
  /** The outline and its holes. It goes some way inland: the map cuts it off */
  polygon: Ring[]
}

export interface WaterBorder {
  between: [Water, Water]
  path: Ring
}

/** A place on land by the sea (scripts/places/build-lands.ts) */
export interface Land {
  name: string
  /** The ids of the waters round it, the largest share first */
  waters: string[]
  /** Not to be looked for in a question: it can be an ordinary word */
  quiet?: boolean
}

export interface OceanWaters {
  /** What a question can name besides the waters; not to be picked itself */
  lands: Land[]
  grid: RegionGrid
  byId: Map<string, Water>
  shapes: WaterShape[]
  borders: WaterBorder[]
}

export interface OutlinesFile {
  col0: number
  row0: number
  /** Coordinates are whole numbers of 1 / precision of a cell */
  precision: number
  waters: Water[]
  /** Lines are x, y steps from the point before, the first from 0, 0 */
  shapes: { water: number; rings: number[][] }[]
  borders: { between: [number, number]; line: number[] }[]
}

export function decodeOutlines(file: OutlinesFile) {
  const unpack = (steps: number[]): Ring => {
    const line: Ring = []
    let [x, y] = [0, 0]
    for (let i = 0; i < steps.length; i += 2) {
      x += steps[i]
      y += steps[i + 1]
      line.push([
        cellToLng(file.col0 + x / file.precision),
        cellToLat(file.row0 + y / file.precision),
      ])
    }
    return line
  }
  return {
    byId: new Map(file.waters.map((water) => [water.id, water])),
    shapes: file.shapes.map(({ water, rings }): WaterShape => ({
      water: file.waters[water],
      polygon: rings.map(unpack),
    })),
    borders: file.borders.map(({ between: [a, b], line }): WaterBorder => ({
      between: [file.waters[a], file.waters[b]],
      path: unpack(line),
    })),
  }
}

export async function fetchWaters(): Promise<OceanWaters> {
  const [grid, response, lands] = await Promise.all([
    loadRegions("/data/ocean-waters.bin"),
    fetch("/data/ocean-waters.json"),
    fetch("/data/lands.json"),
  ])
  if (!grid || !response.ok || !lands.ok)
    throw new Error("The waters could not be loaded")
  return {
    grid,
    lands: (await lands.json()) as Land[],
    ...decodeOutlines((await response.json()) as OutlinesFile),
  }
}

/** A water narrower than this has no borders drawn: they would run together */
const SMALLEST_PX = 16

/** Whether a border's two waters are large enough to tell apart at a zoom */
export const isDrawnAt = ({ between }: WaterBorder, zoom: number) =>
  // A cell is 1/512 px at zoom 0
  Math.sqrt(Math.min(...between.map(({ cells }) => cells))) * 2 ** (zoom - 9) >=
  SMALLEST_PX

/** What is drawn of a water: longitude, latitude and, on the raised sea, z */
export interface Outline {
  shapes: { polygon: (Ring | [number, number, number][])[] }[]
  borders: { path: Ring | [number, number, number][] }[]
}

/**
 * An outline on the raised sea. It goes some way inland, where there is no sea
 * to stand on: there it is as high as the rest of it on average.
 */
export function raiseOutline(
  { shapes, borders }: Outline,
  liftAt: (lng: number, lat: number) => number
): Outline {
  const lifts = new Map<string, number>()
  const lines = [
    ...shapes.flatMap(({ polygon }) => polygon),
    ...borders.map(({ path }) => path),
  ]
  for (const [lng, lat] of lines.flat())
    lifts.set(`${lng},${lat}`, liftAt(lng, lat))
  const known = [...lifts.values()].filter((z) => z > 0)
  const mean = known.reduce((sum, z) => sum + z, 0) / (known.length || 1)
  const raise = (line: Outline["borders"][number]["path"]) =>
    line.map(([lng, lat]): [number, number, number] => [
      lng,
      lat,
      lifts.get(`${lng},${lat}`) || mean,
    ])
  return {
    shapes: shapes.map(({ polygon }) => ({ polygon: polygon.map(raise) })),
    borders: borders.map(({ path }) => ({ path: raise(path) })),
  }
}

/** A patch of fresh water and the river it is put down to (world/ask/plumes.py) */
export interface Plume {
  river: string
  salinity: number
  surroundings: number
  areaKm2: number
  outline: { type: "MultiPolygon"; coordinates: Ring[][] }
}

/** The plumes now, and where every river of the region meets the sea */
export async function fetchPlumes(): Promise<{
  plumes: Plume[]
  rivers?: River[]
}> {
  const response = await fetch("/api/ask/plumes")
  if (!response.ok) throw new Error("The plumes could not be loaded")
  return (await response.json()) as { plumes: Plume[]; rivers?: River[] }
}

/** Even-odd: inside the outline and not in a hole */
export function isInside(polygon: Ring[], lng: number, lat: number): boolean {
  let inside = false
  for (const ring of polygon)
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length]
      if (
        ay > lat !== by > lat &&
        lng < ax + ((lat - ay) / (by - ay)) * (bx - ax)
      )
        inside = !inside
    })
  return inside
}

export const plumeAt = (plumes: Plume[], lng: number, lat: number) =>
  plumes.find(({ outline }) =>
    outline.coordinates.some((polygon) => isInside(polygon, lng, lat))
  ) ?? null
