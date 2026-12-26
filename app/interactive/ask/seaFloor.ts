import type { Viewport } from "@deck.gl/core"

import { decodeBytes } from "@/lib/ocean/encoding"
import {
  fetchGrid,
  fetchHypoxiaDepth,
  fetchHypoxiaManifest,
} from "@/lib/ocean/fetchers"
import { cellIndex, nearestDataCell, type OceanGrid } from "@/lib/ocean/grid"
import { hold, type Held } from "@/lib/ocean/held"
import { depthZ } from "@/components/map/deck/terrain"

/** How deep the sea is in each cell of the model, m; NaN on land */
export interface SeaFloor {
  grid: OceanGrid
  depths: Held<Float32Array>
}

export async function fetchSeaFloor(): Promise<SeaFloor> {
  const [grid, bytes, manifest] = await Promise.all([
    fetchGrid(),
    fetchHypoxiaDepth(),
    fetchHypoxiaManifest(),
  ])
  return { grid, depths: hold(decodeBytes(bytes, manifest.depth.encoding)) }
}

/** Cells from the shore that still count as the water beside them */
const NEAR_CELLS = 1

/** How deep it is at a place, m, or null on land */
export function depthAt({ grid, depths }: SeaFloor, lng: number, lat: number) {
  const cell = nearestDataCell(
    grid,
    lat,
    lng,
    (cell) => !Number.isNaN(depths.array[cellIndex(grid, cell)]),
    NEAR_CELLS
  )
  return cell && depths.array[cellIndex(grid, cell)]
}

const STEPS = 64

/**
 * The place seen under a pixel: where the line of sight first meets the sea
 * floor or, with `level`, the level sheet at that depth above it. On a tilted
 * map that is not the place on the surface over which the pointer is.
 */
export function placeOnFloor(
  viewport: Pick<Viewport, "unproject" | "zoom">,
  [x, y]: [number, number],
  depthOf: (lng: number, lat: number) => number | null,
  /** The most it can be, m */
  deepest: number,
  level = Infinity
): [number, number] {
  const at = (z: number) =>
    viewport.unproject([x, y], { targetZ: z }) as [number, number]
  const isUnder = (z: number) => {
    const [lng, lat] = at(z)
    const depth = depthOf(lng, lat)
    return depth === null || depthZ(Math.min(depth, level), viewport.zoom) >= z
  }
  const bottom = depthZ(Math.min(deepest, level), viewport.zoom)
  let above = 0
  for (let i = 0; i <= STEPS; i++) {
    const z = (bottom * i) / STEPS
    if (isUnder(z)) {
      let under = z
      for (let j = 0; j < 6; j++) {
        const middle = (above + under) / 2
        if (isUnder(middle)) under = middle
        else above = middle
      }
      return at(under).slice(0, 2) as [number, number]
    }
    above = z
  }
  return at(bottom).slice(0, 2) as [number, number]
}
