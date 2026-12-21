/**
 * Builds public/data/land-mask.bin, which keeps the drifter paths off the
 * land (see app/interactive/landMask.ts), from the basemap's water polygons:
 *
 *   pnpm run landmask:build
 *
 * Only needed again when the basemap's tiles change or drifters are released
 * outside BOUNDS. Tiles are cached in .cache/places, as for `places:build`.
 */
import { promises as fs } from "fs"
import path from "path"

import {
  encodeLandMask,
  isLand,
  LandMask,
  MASK_ZOOM,
} from "../../app/interactive/landMask"
import { RASTER, tileX, tileY, Water, WATER_ZOOM } from "../places/water"

/** West, south, east, north: the drifter forecasts, with room to spare */
const BOUNDS = [-125, 45.5, -121.95, 49.5]
const OUT = "public/data/land-mask.bin"

/** Cells along a side of a tile, and bitmap pixels along a side of a cell */
const TILE_CELLS = 2 ** (MASK_ZOOM - WATER_ZOOM)
const PIXELS = RASTER / TILE_CELLS

async function main() {
  const [west, south, east, north] = BOUNDS
  const x0 = Math.floor(tileX(west))
  const x1 = Math.floor(tileX(east))
  const y0 = Math.floor(tileY(north))
  const y1 = Math.floor(tileY(south))

  const cols = (x1 - x0 + 1) * TILE_CELLS
  const rows = (y1 - y0 + 1) * TILE_CELLS
  const stride = (cols + 7) >> 3
  const mask: LandMask = {
    col0: x0 * TILE_CELLS,
    row0: y0 * TILE_CELLS,
    cols,
    rows,
    bits: new Uint8Array(stride * rows),
  }

  const water = new Water(path.resolve(".cache/places"))
  let missing = 0
  for (let y = y0; y <= y1; y++) {
    const row = await Promise.all(
      Array.from({ length: x1 - x0 + 1 }, (_, i) => water.tile(x0 + i, y))
    )
    row.forEach((tile, i) => {
      // No tile: nothing is known, so nothing is land
      if (!tile) return void missing++
      for (let r = 0; r < TILE_CELLS; r++)
        for (let c = 0; c < TILE_CELLS; c++) {
          let wet = 0
          for (let v = 0; v < PIXELS; v++)
            for (let u = 0; u < PIXELS; u++)
              wet += tile.any[(r * PIXELS + v) * RASTER + c * PIXELS + u]
          if (wet * 2 >= PIXELS * PIXELS) continue
          const col = i * TILE_CELLS + c
          mask.bits[((y - y0) * TILE_CELLS + r) * stride + (col >> 3)] |=
            1 << (col & 7)
        }
    })
  }

  let land = 0
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      if (isLand(mask, mask.col0 + c, mask.row0 + r)) land++

  const bytes = encodeLandMask(mask)
  await fs.writeFile(OUT, bytes)
  console.log(
    `${OUT}: ${cols} x ${rows} cells, ${Math.round((100 * land) / cols / rows)}% land, ` +
      `${Math.round(bytes.length / 1024)} KB, ${missing} tiles missing`
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
