/**
 * Where the land is, for keeping drifter paths in the water: a bitmap in Web
 * Mercator with square cells of about 50 m, made from the basemap's own water
 * polygons by `pnpm run landmask:build` (scripts/drifters/build-land-mask.ts).
 */

/** The mask covers the world in 2 ** MASK_ZOOM cells a side */
export const MASK_ZOOM = 19

const WORLD = 2 ** MASK_ZOOM

export interface LandMask {
  /** The first cell's column and row, counted from the world's top left */
  col0: number
  row0: number
  cols: number
  rows: number
  /** One bit per cell, row by row, 1 = land; each row starts a new byte */
  bits: Uint8Array
}

export const lngToCell = (lng: number) => ((lng + 180) / 360) * WORLD
export const latToCell = (lat: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * WORLD
export const cellToLng = (x: number) => (x / WORLD) * 360 - 180
export const cellToLat = (y: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI

/** Whether a world cell is land. Outside the mask nothing is known to be. */
export function isLand(mask: LandMask, col: number, row: number): boolean {
  const c = col - mask.col0
  const r = row - mask.row0
  if (c < 0 || r < 0 || c >= mask.cols || r >= mask.rows) return false
  const stride = (mask.cols + 7) >> 3
  return ((mask.bits[r * stride + (c >> 3)] >> (c & 7)) & 1) === 1
}

/** Bytes before the runs: col0, row0, cols and rows, as little-endian uint32 */
const HEADER_BYTES = 16

/**
 * The mask as a small file. Each row is runs of cells, water first, then land,
 * and so on to the row's end; a run's length is a varint (7 bits a byte, low
 * bits first, the top bit set when more follow).
 */
export function encodeLandMask(mask: LandMask): Uint8Array {
  const { col0, row0, cols, rows } = mask
  const bytes = [
    ...new Uint8Array(Uint32Array.of(col0, row0, cols, rows).buffer),
  ]
  const push = (length: number) => {
    while (length > 127) {
      bytes.push((length & 127) | 128)
      length >>= 7
    }
    bytes.push(length)
  }
  for (let r = 0; r < rows; r++) {
    let land = false
    let start = 0
    for (let c = 0; c < cols; c++) {
      if (isLand(mask, col0 + c, row0 + r) === land) continue
      push(c - start)
      start = c
      land = !land
    }
    push(cols - start)
  }
  return Uint8Array.from(bytes)
}

export function decodeLandMask(buffer: ArrayBuffer): LandMask {
  const header = new DataView(buffer, 0, HEADER_BYTES)
  const [col0, row0, cols, rows] = [0, 4, 8, 12].map((i) =>
    header.getUint32(i, true)
  )
  const bytes = new Uint8Array(buffer, HEADER_BYTES)
  const stride = (cols + 7) >> 3
  const bits = new Uint8Array(stride * rows)
  let at = 0
  for (let r = 0; r < rows; r++) {
    let land = false
    for (let c = 0; c < cols; land = !land) {
      let length = 0
      let shift = 0
      let byte
      do {
        if (at >= bytes.length) throw new Error("The land mask is cut short")
        byte = bytes[at++]
        length |= (byte & 127) << shift
        shift += 7
      } while (byte & 128)
      const end = Math.min(cols, c + length)
      if (land)
        for (let i = c; i < end; i++) bits[r * stride + (i >> 3)] |= 1 << (i & 7)
      c = end
    }
  }
  return { col0, row0, cols, rows, bits }
}

export const LAND_MASK_URL = "/data/land-mask.bin"

/** Null when it cannot be had: the paths are then drawn without it. */
export async function loadLandMask(): Promise<LandMask | null> {
  try {
    // In full: a worker started from a blob: URL cannot resolve a path
    const response = await fetch(new URL(LAND_MASK_URL, globalThis.origin))
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return decodeLandMask(await response.arrayBuffer())
  } catch (error) {
    console.warn("Drifter paths may cross land: no land mask.", error)
    return null
  }
}
