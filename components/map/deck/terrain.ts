import { Layer } from "@deck.gl/core"
import { load } from "@loaders.gl/core"
import { TerrainLoader } from "@loaders.gl/terrain"

/**
 * Terrain for the deck.gl maps.
 *
 * Elevation comes from the public AWS Terrain Tiles (Terrarium encoding). The
 * vector basemap (see basemap.ts) is draped over it.
 *
 * The Terrarium tiles include bathymetry, which would sink the water hundreds
 * of metres below sea level. We clamp every at-or-below-sea-level pixel to a
 * flat surface slightly below the drifters, so:
 *   - the water surface is flat,
 *   - drifters (drawn at z = 0) float just above the water, and
 *   - any land rises above z = 0 and occludes drifters through the depth
 *     buffer, so drifters never appear drawn over land.
 */

export const TERRAIN_EXAGGERATION = 2

/** Elevation (in metres, before exaggeration) that all water is clamped to. */
const WATER_LEVEL_M = -2

export const ELEVATION_TILE_URL =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

/** Terrarium decoder: height = (R * 256 + G + B / 256) - 32768, then exaggerated. */
export const ELEVATION_DECODER = {
  rScaler: 256 * TERRAIN_EXAGGERATION,
  gScaler: 1 * TERRAIN_EXAGGERATION,
  bScaler: (1 / 256) * TERRAIN_EXAGGERATION,
  offset: -32768 * TERRAIN_EXAGGERATION,
}

const WATER_ENCODED = (() => {
  const v = WATER_LEVEL_M + 32768
  return { r: Math.floor(v / 256), g: Math.floor(v % 256), b: 0 }
})()

/**
 * Fetch a Terrarium tile, flatten the sea floor to WATER_LEVEL_M, and hand
 * the result to the TerrainLoader with the options the TerrainLayer gave us.
 */
async function loadClampedElevation(
  url: string,
  loadOptions: Record<string, unknown>,
  signal?: AbortSignal
) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Elevation tile ${url}: ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob(), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  })

  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const px = image.data
  for (let i = 0; i < px.length; i += 4) {
    const encoded = px[i] * 256 + px[i + 1] + px[i + 2] / 256
    // At or below sea level -> flat water surface
    if (encoded <= 32768) {
      px[i] = WATER_ENCODED.r
      px[i + 1] = WATER_ENCODED.g
      px[i + 2] = WATER_ENCODED.b
    }
  }
  ctx.putImageData(image, 0, 0)

  const blob = await canvas.convertToBlob({ type: "image/png" })
  const mesh = (await load(
    await blob.arrayBuffer(),
    TerrainLoader,
    loadOptions
  )) as unknown as TerrainMesh
  addSmoothNormals(mesh)
  return mesh
}

interface TerrainMesh {
  indices: { value: Uint32Array | Uint16Array }
  attributes: {
    POSITION: { value: Float32Array; size: 3 }
    NORMAL?: { value: Float32Array; size: 3 }
  }
}

/**
 * Without normals deck.gl flat-shades every triangle, which looks faceted up
 * close. Add smooth per-vertex normals (area-weighted face normals).
 *
 * Mesh positions are web-mercator common units (512 per world) for x/y and
 * metres for z; deck.gl expects normals as metric east/north/up vectors, so
 * x/y are converted to metres first.
 */
function addSmoothNormals(mesh: TerrainMesh) {
  const pos = mesh.attributes.POSITION.value
  const idx = mesh.indices.value
  const vertexCount = pos.length / 3
  if (!vertexCount) return

  // Metres per common unit at the tile's latitude
  const yMid = pos[1]
  const lat =
    2 * Math.atan(Math.exp((yMid / 512) * 2 * Math.PI - Math.PI)) - Math.PI / 2
  const metersPerUnit = (40075016.686 * Math.cos(lat)) / 512

  const normals = new Float32Array(pos.length)
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3
    const b = idx[t + 1] * 3
    const c = idx[t + 2] * 3
    const ux = (pos[b] - pos[a]) * metersPerUnit
    const uy = (pos[b + 1] - pos[a + 1]) * metersPerUnit
    const uz = pos[b + 2] - pos[a + 2]
    const vx = (pos[c] - pos[a]) * metersPerUnit
    const vy = (pos[c + 1] - pos[a + 1]) * metersPerUnit
    const vz = pos[c + 2] - pos[a + 2]
    // cross(u, v), oriented upward; its length weights by triangle area
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    if (nz < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    for (const v of [a, b, c]) {
      normals[v] += nx
      normals[v + 1] += ny
      normals[v + 2] += nz
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2])
    if (!len) {
      normals[i + 2] = 1 // vertex not used by any triangle
      continue
    }
    normals[i] /= len
    normals[i + 1] /= len
    normals[i + 2] /= len
  }
  mesh.attributes.NORMAL = { value: normals, size: 3 }
}

interface FetchArgs {
  propName: string
  layer: Layer
  loaders?: unknown[]
  loadOptions?: Record<string, unknown> | null
  signal?: AbortSignal
}

// deck.gl's own default `fetch` (resource manager + registered loaders)
const defaultFetch = (
  Layer.defaultProps as unknown as {
    fetch: { value: (url: string, args: FetchArgs) => Promise<unknown> }
  }
).fetch.value

/**
 * Drop-in replacement for a TerrainLayer's `fetch` prop: elevation requests
 * are clamped, everything else (the texture) goes through deck's default.
 */
export const terrainFetch = (url: string, args: FetchArgs) => {
  if (args.propName === "elevationData") {
    return loadClampedElevation(url, args.loadOptions || {}, args.signal)
  }
  return defaultFetch(url, args)
}
