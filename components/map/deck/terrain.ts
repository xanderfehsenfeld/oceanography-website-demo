import { Layer, LayersList } from "@deck.gl/core"
import { TerrainLayer } from "@deck.gl/geo-layers"
import { load } from "@loaders.gl/core"
import { TerrainLoader } from "@loaders.gl/terrain"

/**
 * Terrain for the deck.gl maps.
 *
 * Elevation comes as Terrarium-encoded PNG tiles, either our own bare-earth
 * tiles (USGS 3DEP + NRCan MRDEM, built by the terrain-tiles repo) or the
 * public AWS Terrain Tiles. The vector basemap (see basemap.ts) is draped
 * over it.
 *
 * The AWS tiles include bathymetry, which would sink the water hundreds
 * of metres below sea level. We clamp every at-or-below-sea-level pixel to a
 * flat surface slightly below the drifters, so:
 *   - the water surface is flat,
 *   - drifters (drawn at z = 0) float just above the water, and
 *   - any land rises above z = 0 and occludes drifters through the depth
 *     buffer, so drifters never appear drawn over land.
 * "Water" here is anything below SEA_LEVEL_CLAMP_M.
 */

export const TERRAIN_EXAGGERATION = 2

/** Elevation (in metres, before exaggeration) that all water is clamped to. */
const WATER_LEVEL_M = -2

/**
 * Anything below this elevation counts as water. Not 0: the bare-earth data
 * puts tidal mudflats (e.g. most of Willapa Bay) 1-3 m above sea level,
 * which would otherwise hide drifters in water the basemap shows as water.
 */
const SEA_LEVEL_CLAMP_M = 3

interface ElevationSource {
  url: string
  /** Highest zoom with tiles; deck.gl stretches these when zoomed further. */
  maxZoom: number
  /** Smooth the land on tiles at or below this zoom (SRTM noise). */
  smoothMaxZoom: number
  /** A missing tile (404) is open water rather than an error. */
  missingIsWater: boolean
  attribution: { label: string; href: string }
}

/**
 * Our own bare-earth tiles (github.com/xanderfehsenfeld/terrain-tiles): no
 * forest canopy or radar noise to hide. NEXT_PUBLIC_TERRAIN_TILES_URL can
 * point somewhere else (e.g. a local copy), or be "aws" for the AWS tiles.
 */
const TERRAIN_TILES_URL =
  process.env.NEXT_PUBLIC_TERRAIN_TILES_URL ||
  "https://xanderfehsenfeld.github.io/terrain-tiles/{z}/{x}/{y}.png"

export const ELEVATION_SOURCE: ElevationSource =
  TERRAIN_TILES_URL !== "aws"
  ? {
      url: TERRAIN_TILES_URL,
      maxZoom: 11,
      smoothMaxZoom: -1,
      missingIsWater: true,
      attribution: {
        label: "USGS 3DEP / NRCan MRDEM",
        href: "https://github.com/xanderfehsenfeld/terrain-tiles#sources",
      },
    }
  : {
      url: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
      maxZoom: 14,
      // Zoom <= 10 tiles come from SRTM, a radar surface model that includes
      // the forest canopy and radar noise, which renders as a pebbly texture
      // of "bumps". Zoom >= 11 comes from bare-earth USGS 3DEP.
      smoothMaxZoom: 10,
      missingIsWater: false,
      attribution: {
        label: "Mapzen / AWS Terrain Tiles",
        href: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
      },
    }

/** Terrarium decoder: height = (R * 256 + G + B / 256) - 32768, then exaggerated. */
export const ELEVATION_DECODER = {
  rScaler: 256 * TERRAIN_EXAGGERATION,
  gScaler: 1 * TERRAIN_EXAGGERATION,
  bScaler: (1 / 256) * TERRAIN_EXAGGERATION,
  offset: -32768 * TERRAIN_EXAGGERATION,
}

/**
 * Fetch a Terrarium tile, remove bad pixels, flatten the sea floor to
 * WATER_LEVEL_M, and hand the result to the TerrainLoader with the options the
 * TerrainLayer gave us. Then add smooth normals for lighting.
 */
async function loadClampedElevation(
  url: string,
  loadOptions: Record<string, unknown>,
  signal?: AbortSignal
) {
  const response = await fetch(url, { signal })
  let width = TILE_PX
  let height = TILE_PX
  let heights: Float32Array
  if (response.status === 404 && ELEVATION_SOURCE.missingIsWater) {
    heights = new Float32Array(width * height).fill(WATER_LEVEL_M)
  } else {
    if (!response.ok)
      throw new Error(`Elevation tile ${url}: ${response.status}`)
    const bitmap = await createImageBitmap(await response.blob(), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    })
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    width = canvas.width
    height = canvas.height
    heights = despike(
      decodeTerrarium(ctx.getImageData(0, 0, width, height).data),
      width,
      height
    )
    const tileZoom = Number(url.match(/\/(\d+)\/\d+\/\d+\.png/)?.[1])
    if (tileZoom <= ELEVATION_SOURCE.smoothMaxZoom) {
      heights = smoothLand(heights, width, height, SMOOTHING_PASSES)
    }
  }
  const px = new Uint8ClampedArray(width * height * 4)

  // Near or below sea level -> flat water surface
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] < SEA_LEVEL_CLAMP_M) heights[i] = WATER_LEVEL_M
    const v = heights[i] + 32768
    px[i * 4] = Math.floor(v / 256)
    px[i * 4 + 1] = Math.floor(v % 256)
    px[i * 4 + 2] = Math.round((v % 1) * 256)
  }

  // Hand the result back to the TerrainLoader as an uncompressed BMP: PNG
  // encoding (canvas.convertToBlob) took ~0.8 s per tile.
  const mesh = (await load(encodeBmp(px, width, height), TerrainLoader, {
    ...loadOptions,
    // Meshing a tile on the main thread takes a few ms; loaders.gl's worker
    // has to be downloaded and started first, which cost ~1.5 s per tile.
    worker: false,
  })) as unknown as TerrainMesh

  const bounds = (loadOptions.terrain as { bounds?: number[] } | undefined)
    ?.bounds
  if (bounds) addRasterNormals(mesh, heights, width, height, bounds)
  return mesh
}

/** Encode RGBA pixels as a 24-bit uncompressed BMP. */
function encodeBmp(rgba: Uint8ClampedArray, width: number, height: number) {
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const dataSize = rowSize * height
  const buffer = new ArrayBuffer(54 + dataSize)
  const view = new DataView(buffer)
  // BITMAPFILEHEADER
  view.setUint8(0, 0x42) // "B"
  view.setUint8(1, 0x4d) // "M"
  view.setUint32(2, buffer.byteLength, true)
  view.setUint32(10, 54, true) // pixel data offset
  // BITMAPINFOHEADER
  view.setUint32(14, 40, true)
  view.setInt32(18, width, true)
  view.setInt32(22, height, true) // positive: rows stored bottom-up
  view.setUint16(26, 1, true) // planes
  view.setUint16(28, 24, true) // bits per pixel
  view.setUint32(34, dataSize, true)

  const out = new Uint8Array(buffer, 54)
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4
    const dst = y * rowSize
    for (let x = 0; x < width; x++) {
      out[dst + x * 3] = rgba[src + x * 4 + 2] // B
      out[dst + x * 3 + 1] = rgba[src + x * 4 + 1] // G
      out[dst + x * 3 + 2] = rgba[src + x * 4] // R
    }
  }
  return buffer
}

interface TerrainMesh {
  attributes: {
    POSITION: { value: Float32Array; size: 3 }
    TEXCOORD_0: { value: Float32Array; size: 2 }
    NORMAL?: { value: Float32Array; size: 3 }
  }
}

function decodeTerrarium(px: Uint8ClampedArray) {
  const heights = new Float32Array(px.length / 4)
  for (let i = 0; i < heights.length; i++) {
    heights[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768
  }
  return heights
}

/**
 * The tiles contain occasional single-pixel spikes/pits (e.g. -1394 m in
 * the middle of Kitsap forest). Replace any pixel far from its 3x3 median.
 */
function despike(h: Float32Array, width: number, height: number) {
  const out = new Float32Array(h)
  const window: number[] = []
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      window.length = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          window.push(h[(y + dy) * width + x + dx])
      window.sort((a, b) => a - b)
      const median = window[4]
      const i = y * width + x
      if (Math.abs(h[i] - median) > 30) out[i] = median
    }
  }
  return out
}

const SMOOTHING_PASSES = 2
const TILE_PX = 256

/**
 * Blur land heights using only land pixels, so the coastline stays put and
 * deep water next to the shore doesn't drag the land down.
 */
function smoothLand(
  h: Float32Array,
  width: number,
  height: number,
  passes: number
) {
  const mask = new Float32Array(h.length)
  const masked = new Float32Array(h.length)
  for (let i = 0; i < h.length; i++) {
    if (h[i] >= SEA_LEVEL_CLAMP_M) {
      mask[i] = 1
      masked[i] = h[i]
    }
  }
  let num = masked
  let den = mask
  for (let p = 0; p < passes; p++) {
    num = blur(num, width, height)
    den = blur(den, width, height)
  }
  const out = new Float32Array(h)
  for (let i = 0; i < h.length; i++) {
    // Keep land above sea level so the coastline doesn't change
    if (mask[i]) out[i] = Math.max(SEA_LEVEL_CLAMP_M, num[i] / den[i])
  }
  return out
}

/** Separable [1 4 6 4 1] / 16 blur, edges clamped. */
function blur(h: Float32Array, width: number, height: number) {
  const k = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]
  const tmp = new Float32Array(h.length)
  const out = new Float32Array(h.length)
  const clamp = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let j = -2; j <= 2; j++)
        sum += k[j + 2] * h[y * width + clamp(x + j, width - 1)]
      tmp[y * width + x] = sum
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let j = -2; j <= 2; j++)
        sum += k[j + 2] * tmp[clamp(y + j, height - 1) * width + x]
      out[y * width + x] = sum
    }
  return out
}

/**
 * Per-vertex normals taken from the (lightly blurred) full-resolution height
 * raster rather than from the simplified mesh triangles.
 *
 * Mesh triangles are large and can straddle the coast, which made shading
 * blotchy, tilted the flat water near shore, and left visible seams between
 * tiles. The raster gives the same normal on both sides of a tile edge and an
 * exactly-up normal on water.
 *
 * deck.gl reads normals as metric east/north/up vectors.
 */
function addRasterNormals(
  mesh: TerrainMesh,
  rawHeights: Float32Array,
  width: number,
  height: number,
  [minX, minY, maxX, maxY]: number[]
) {
  const uv = mesh.attributes.TEXCOORD_0.value
  const vertexCount = uv.length / 2
  const h = blur(rawHeights, width, height)

  // Metres per pixel (x/y are web-mercator common units, 512 per world)
  const yMid = (minY + maxY) / 2
  const lat =
    2 * Math.atan(Math.exp((yMid / 512) * 2 * Math.PI - Math.PI)) - Math.PI / 2
  const metersPerUnit = (40075016.686 * Math.cos(lat)) / 512
  const pxX = ((maxX - minX) / width) * metersPerUnit
  const pxY = ((maxY - minY) / height) * metersPerUnit

  const at = (x: number, y: number) =>
    h[
      Math.min(height - 1, Math.max(0, y)) * width +
        Math.min(width - 1, Math.max(0, x))
    ]

  const normals = new Float32Array(vertexCount * 3)
  for (let i = 0; i < vertexCount; i++) {
    const x = Math.round(uv[i * 2] * width)
    const y = Math.round(uv[i * 2 + 1] * height)
    // Gradient of the exaggerated surface; image y points south
    const dzdx =
      ((at(x + 1, y) - at(x - 1, y)) / (2 * pxX)) * TERRAIN_EXAGGERATION
    const dzdy =
      ((at(x, y - 1) - at(x, y + 1)) / (2 * pxY)) * TERRAIN_EXAGGERATION
    const len = Math.hypot(dzdx, dzdy, 1)
    normals[i * 3] = -dzdx / len
    normals[i * 3 + 1] = -dzdy / len
    normals[i * 3 + 2] = 1 / len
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

/**
 * TerrainLayer whose `color` can change after tiles have loaded.
 *
 * deck.gl 9.4's TerrainLayer caches each tile's mesh sublayer and does not
 * list `color` in the tile layer's update triggers, so a new colour never
 * reaches tiles that are already loaded: after a theme switch the land kept
 * the old theme's colour while the draped water changed. Adding the trigger
 * makes the tile layer re-render its sublayers (meshes are kept, nothing is
 * fetched again). Later deck.gl versions do this themselves.
 */
export class RecolorableTerrainLayer<
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  ExtraPropsT extends {} = {},
> extends TerrainLayer<ExtraPropsT> {
  static layerName = "RecolorableTerrainLayer"

  renderLayers(): Layer | null | LayersList {
    const rendered = super.renderLayers()
    if (!this.state.isTiled || !(rendered instanceof Layer)) return rendered
    return rendered.clone({
      updateTriggers: {
        ...rendered.props.updateTriggers,
        renderSubLayers: [...this.props.color],
      },
    })
  }
}
