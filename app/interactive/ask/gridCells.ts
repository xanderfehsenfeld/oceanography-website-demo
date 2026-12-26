import { cellSize } from "@/lib/ocean/grid-lines"
import { hold, type Held } from "@/lib/ocean/held"
import { forEachRun, latToCell, lngToCell } from "@/lib/places/regions"

import { boundsOf, KM_PER_DEGREE, type Scene } from "./scenes"
import type { SeaFloor } from "./seaFloor"
import type { OceanWaters, Water } from "./waters"

/** The cells of the model that a scene about its grid shows */
export interface GridCells {
  /** 1 for each that is shown */
  shown: Held<Uint8Array>
  /** Only some waters: the sea goes on past them, and is cut there */
  isCut: boolean
  /** As the assistant tells it (backend/world/ask/scenes.py) */
  size: NonNullable<Scene["cells"]>
}

/** Of a water too small to have cells, how far round it others are shown, km */
const ROUND_SMALL_KM = 1

const waterOf = new WeakMap<SeaFloor, Uint16Array>()
/** The water in the middle of each cell: its place in the waters' list from 1,
 * or 0. All at once, as one at a time is slow for the open sea's many cells */
function watersOfCells(seaFloor: SeaFloor, { grid: waters }: OceanWaters) {
  let found = waterOf.get(seaFloor)
  if (found) return found
  const { lat, lon, cols } = seaFloor.grid
  found = new Uint16Array(lat.length * cols)
  waterOf.set(seaFloor, found)
  const xs = Array.from(lon, (lng) => Math.floor(lngToCell(lng)) - waters.col0)
  const rowsAt = new Map<number, number[]>()
  lat.forEach((lat, r) => {
    const y = Math.floor(latToCell(lat)) - waters.row0
    rowsAt.set(y, [...(rowsAt.get(y) ?? []), r])
  })
  const rows = found
  forEachRun(waters, (y, from, end, value) => {
    const here = rowsAt.get(y)
    if (!here) return
    let [low, high] = [0, cols]
    while (low < high) {
      const middle = (low + high) >> 1
      if (xs[middle] < from) low = middle + 1
      else high = middle
    }
    for (let c = low; c < cols && xs[c] < end; c++)
      for (const r of here) rows[r * cols + c] = value
  })
  return found
}

/** The cells in some waters, or all of the model's without any */
export function gridCellsIn(
  seaFloor: SeaFloor,
  waters: OceanWaters,
  ids: readonly string[]
): GridCells {
  const { grid } = seaFloor
  const depths = seaFloor.depths.array
  const inWater = watersOfCells(seaFloor, waters)
  const wanted = new Set(ids)
  const places = new Set(
    waters.grid.regions.flatMap(({ id }, i) => (wanted.has(id) ? [i + 1] : []))
  )
  const shown = new Uint8Array(depths.length)
  const filled = new Set<number>()
  let count = 0
  let [least, most] = [Infinity, 0]
  for (let cell = 0; cell < shown.length; cell++) {
    const place = inWater[cell]
    if (Number.isNaN(depths[cell])) continue
    if (!wanted.size) shown[cell] = 1
    if (wanted.size ? !places.has(place) : !place) continue
    shown[cell] = 1
    filled.add(place)
    count++
    const [width, height] = cellSize(grid, {
      row: Math.floor(cell / grid.cols),
      col: cell % grid.cols,
    })
    const across = Math.sqrt(width * height)
    least = Math.min(least, across)
    most = Math.max(most, across)
  }
  // How a water without cells falls between those round it
  for (const place of places)
    if (!filled.has(place))
      showRound(seaFloor, waters, waters.grid.regions[place - 1].id, shown)
  return {
    shown: hold(shown),
    isCut: wanted.size > 0,
    size: { count, across: count ? [least, most] : null },
  }
}

function showRound(
  { grid, depths }: SeaFloor,
  waters: OceanWaters,
  id: string,
  shown: Uint8Array
) {
  const bounds = boundsOf(waters, [id])
  if (!bounds) return
  const north = ROUND_SMALL_KM / KM_PER_DEGREE
  const east = north / Math.cos((bounds.south * Math.PI) / 180)
  for (let r = 0; r < grid.rows; r++) {
    if (
      grid.lat[r] < bounds.south - north ||
      grid.lat[r] > bounds.north + north
    )
      continue
    for (let c = 0; c < grid.cols; c++) {
      if (grid.lon[c] < bounds.west - east || grid.lon[c] > bounds.east + east)
        continue
      const cell = r * grid.cols + c
      if (!Number.isNaN(depths.array[cell])) shown[cell] = 1
    }
  }
}

const listed = new Intl.ListFormat("en-US")

/** A scene about the grid, in waters picked on the map besides its own. One
 * about all of the grid is then only about those. */
export function withGridIn(scene: Scene, picked: readonly Water[]): Scene {
  if (scene.layer !== "grid") return scene
  const added = picked.filter(({ id }) => !scene.waters.includes(id))
  if (!added.length) return scene
  const names = added.map(({ name }) => name)
  return {
    ...scene,
    water: listed.format(scene.waters.length ? [scene.water, ...names] : names),
    waters: [...scene.waters, ...added.map(({ id }) => id)],
    // Counted anew (GridCells)
    cells: undefined,
  }
}
