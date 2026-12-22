import type { LandGrid } from "./place"

/**
 * The map as a grid of cells that are free for a panel or not (see
 * place.ts), made from the basemap's own water polygons: the coastline the
 * data is clipped to is the one the panels keep off.
 */

/** Side of a grid cell, px. Panels are placed to this precision. */
export const CELL_PX = 8
/** Free space kept along the map's edges, px */
export const EDGE_MARGIN_PX = 8
/** Space kept around the map's own controls, px */
const CONTROL_MARGIN_PX = 8

export type LngLat = [number, number] | [number, number, number]

export interface WaterShape {
  geometry: { type: string; coordinates: unknown } | null
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * A flat, north-up Web Mercator picture of `bounds`, `width` x `height` px:
 * where a longitude and a latitude fall in it.
 */
export function mercatorMapping(
  [west, south, east, north]: [number, number, number, number],
  width: number,
  height: number
) {
  const mercator = (lat: number) =>
    Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  const top = mercator(north)
  const xScale = width / (east - west)
  const yScale = height / (top - mercator(south))
  return {
    x: (lng: number) => (lng - west) * xScale,
    y: (lat: number) => (top - mercator(lat)) * yScale,
  }
}

/** Map px to a pixel of the water picture, where the camera is looking */
export const PICTURE_PX = 6
/** The water picture is never larger than this on a side, px */
const PICTURE_MAX = 1536

/**
 * Size of the water picture for `bounds` seen at `zoom` (deck.gl's): one
 * pixel for every PICTURE_PX of the map at the centre of the view.
 */
export function pictureSize(
  [west, south, east, north]: [number, number, number, number],
  zoom: number
) {
  const world = 512 * 2 ** zoom
  const mercator = (lat: number) =>
    Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  const across = ((east - west) / 360) * world
  const down = ((mercator(north) - mercator(south)) / (2 * Math.PI)) * world
  const shrink = Math.max(PICTURE_PX, across / PICTURE_MAX, down / PICTURE_MAX)
  return {
    width: Math.max(1, Math.ceil(across / shrink)),
    height: Math.max(1, Math.ceil(down / shrink)),
  }
}

type Ring = LngLat[]

function polygonsOf(shape: WaterShape): Ring[][] {
  const geometry = shape.geometry
  if (!geometry) return []
  if (geometry.type === "Polygon") return [geometry.coordinates as Ring[]]
  if (geometry.type === "MultiPolygon") return geometry.coordinates as Ring[][]
  return []
}

/**
 * The water as a picture of `cols` x `rows` pixels, one byte each: 1 where
 * any water falls in the pixel. `projection` says where a longitude and a
 * latitude are in the picture (mercatorMapping). Drawn with the 2D canvas, which fills polygons with their holes
 * (islands) correctly and antialiases, so a cell the shore only clips still
 * counts as water. Null where there is no canvas (tests, old browsers).
 */
export function rasterizeWater(
  shapes: WaterShape[],
  projection: { x: (lng: number) => number; y: (lat: number) => number },
  cols: number,
  rows: number
): Uint8Array | null {
  const canvas =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(cols, rows)
      : typeof document !== "undefined"
        ? Object.assign(document.createElement("canvas"), {
            width: cols,
            height: rows,
          })
        : null
  const context = canvas?.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
    | undefined
  if (!context) return null

  context.fillStyle = "#000"
  for (const shape of shapes)
    for (const rings of polygonsOf(shape)) {
      context.beginPath()
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const x = projection.x(ring[i][0])
          const y = projection.y(ring[i][1])
          if (i === 0) context.moveTo(x, y)
          else context.lineTo(x, y)
        }
        context.closePath()
      }
      context.fill("evenodd")
    }

  const { data } = context.getImageData(0, 0, cols, rows)
  const water = new Uint8Array(cols * rows)
  for (let i = 0; i < water.length; i++) water[i] = data[i * 4 + 3] > 0 ? 1 : 0
  return water
}

/** A grid cell is tested at up to this many points a side */
const MAX_SAMPLES = 12

/**
 * Which cells of the map's grid show water, from the flat water picture.
 * `lattice` holds, for each corner of the grid's cells ((cols + 1) x
 * (rows + 1) of them, row by row), the x and y in the picture of the ground
 * seen at that point of the map. That is all this needs to know of the
 * camera, so it is the same for a map seen from above and a tilted one,
 * where the far cells cover much more ground than the near ones: a cell is
 * tested at as many points as it spans pixels of the picture.
 */
export function sampleWater(
  picture: Uint8Array,
  width: number,
  height: number,
  lattice: Float32Array,
  cols: number,
  rows: number
): Uint8Array {
  const water = new Uint8Array(cols * rows)
  const corner = (c: number, r: number) => 2 * (r * (cols + 1) + c)
  const clamp = (v: number, max: number) =>
    v < 0 ? 0 : v >= max ? max - 1 : Math.floor(v)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const a = corner(c, r)
      const b = corner(c + 1, r)
      const d = corner(c, r + 1)
      const e = corner(c + 1, r + 1)
      const xs = [lattice[a], lattice[b], lattice[d], lattice[e]]
      const ys = [
        lattice[a + 1],
        lattice[b + 1],
        lattice[d + 1],
        lattice[e + 1],
      ]
      // Ground that cannot be found (above the horizon) is not land
      if (![...xs, ...ys].every(Number.isFinite)) {
        water[r * cols + c] = 1
        continue
      }
      const span = Math.max(
        Math.max(...xs) - Math.min(...xs),
        Math.max(...ys) - Math.min(...ys)
      )
      const steps = Math.min(MAX_SAMPLES, Math.max(1, Math.ceil(span)))
      search: for (let j = 0; j <= steps; j++) {
        const v = j / steps
        for (let i = 0; i <= steps; i++) {
          const u = i / steps
          const x =
            (1 - v) * ((1 - u) * xs[0] + u * xs[1]) +
            v * ((1 - u) * xs[2] + u * xs[3])
          const y =
            (1 - v) * ((1 - u) * ys[0] + u * ys[1]) +
            v * ((1 - u) * ys[2] + u * ys[3])
          if (picture[clamp(y, height) * width + clamp(x, width)]) {
            water[r * cols + c] = 1
            break search
          }
        }
      }
    }
  return water
}

/**
 * The grid for a map of `width` x `height` px: the water, plus the map's
 * edges and the rectangles of its own controls (`blocked`, in map px).
 */
export function buildGrid({
  width,
  height,
  water,
  blocked = [],
  cell = CELL_PX,
}: {
  width: number
  height: number
  /** From sampleWater: one byte per cell of this grid */
  water: Uint8Array
  blocked?: Rect[]
  cell?: number
}): LandGrid {
  const { cols, rows } = gridSize(width, height, cell)
  const blockedCells = new Uint8Array(cols * rows)
  const fill = (x0: number, y0: number, x1: number, y1: number) => {
    const c0 = Math.max(0, Math.floor(x0 / cell))
    const r0 = Math.max(0, Math.floor(y0 / cell))
    const c1 = Math.min(cols, Math.ceil(x1 / cell))
    const r1 = Math.min(rows, Math.ceil(y1 / cell))
    for (let r = r0; r < r1; r++)
      if (c0 < c1) blockedCells.fill(1, r * cols + c0, r * cols + c1)
  }
  // The edges: a panel never touches the frame
  fill(0, 0, width, EDGE_MARGIN_PX)
  fill(0, 0, EDGE_MARGIN_PX, height)
  fill(0, height - EDGE_MARGIN_PX, width, rows * cell)
  fill(width - EDGE_MARGIN_PX, 0, cols * cell, height)
  for (const { x, y, width: w, height: h } of blocked)
    fill(
      x - CONTROL_MARGIN_PX,
      y - CONTROL_MARGIN_PX,
      x + w + CONTROL_MARGIN_PX,
      y + h + CONTROL_MARGIN_PX
    )
  const taken = water.map((wet, i) => wet | blockedCells[i])
  return { cols, rows, cell, taken, water, blocked: blockedCells }
}

/** Cells across and down: whole cells only, so every cell is on the map. */
export const gridSize = (width: number, height: number, cell = CELL_PX) => ({
  cols: Math.max(1, Math.floor(width / cell)),
  rows: Math.max(1, Math.floor(height / cell)),
})
