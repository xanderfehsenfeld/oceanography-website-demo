import { DEPTH_SCALE, landRise, seaFloorHeight } from "./bathymetry"
import { Martini } from "./martini"
import { decodeHq16 } from "./hq16"
import { decodePng, type DecodedPng } from "./png"

/**
 * Everything that happens to one elevation tile between the network and the
 * GPU: fetch, decode, clean, flatten the water, mesh, skirts and normals.
 *
 * No React, no deck.gl and no DOM beyond fetch and DecompressionStream,
 * so it runs in the terrain worker (terrain.worker.ts) and,
 * where workers are unavailable, on the main thread unchanged.
 */

export const TERRAIN_EXAGGERATION = 2

/** Elevation (in metres, before exaggeration) that all water is clamped to. */
export const WATER_LEVEL_M = -2

/**
 * Anything below this elevation counts as water and is flattened. Not 0: the
 * bare-earth data puts tidal mudflats (e.g. most of Willapa Bay) and tidal
 * rivers 1-3 m above sea level, and they would otherwise rise above the
 * drifters drawn at z = 0 and hide them through the depth buffer. (What is
 * drawn as land or water is decided by the basemap's polygons, see
 * water-mask.ts; this only keeps low ground out of the way of the data.)
 */
export const SEA_LEVEL_CLAMP_M = 3

export const TILE_PX = 256
const GRID = TILE_PX + 1

/** A tile with no water in it is meshed this much more coarsely */
export const INLAND_ERROR_FACTOR = 4

/**
 * Longest short side of a mesh triangle, in pixels of the tile. Flat ground
 * would otherwise mesh into triangles as large as the tile, thousands of
 * screen pixels across when zoomed in, and the GPU interpolates across a
 * triangle with a precision of about 1/2000 of its size: positions inside it
 * (where the coastline cuts it, see terrain.ts) came out in 2-pixel steps.
 */
const MAX_TRIANGLE_LEG_PX = 16

/** Pixels further than this from their neighbourhood's median are spikes (m) */
const SPIKE_THRESHOLD_M = 30

/** How a tile set's files hold heights (see terrain-manifest.ts) */
export type TileEncoding = "terrarium" | "hq16"

export interface TileJob {
  /** The tile file; null where the tile set has no tile (drawn flat) */
  url: string | null
  /** Terrarium PNGs unless the manifest says otherwise */
  encoding?: TileEncoding
  /** Tile bounds in web-mercator common units: minX, minY, maxX, maxY */
  bounds: [number, number, number, number]
  /**
   * First-version tile set: single-pixel spikes are removed here. Version 2
   * tiles are cleaned when they are built (on the whole raster, so tile
   * edges are covered too), and a 3 x 3 median next to their deep water
   * would move shore pixels.
   */
  legacy: boolean
  /** Height error allowed in the mesh of a shore tile, exaggerated metres */
  meshMaxError: number
  /**
   * `floor` meshes the sea floor instead of the land: depths compressed
   * (see bathymetry.ts), everything at or above sea level flat at the
   * shore's height. Only for tile sets with bathymetry.
   */
  surface?: "land" | "floor"
}

export interface TileMesh {
  /** x, y in common units, z in exaggerated metres */
  positions: Float32Array
  texCoords: Float32Array
  /** metric east / north / up */
  normals: Float32Array
  indices: Uint32Array
  /** Height range of the surface (without skirts), exaggerated metres */
  minZ: number
  maxZ: number
  /** Triangles in the surface, without skirts */
  triangles: number
  /** No water anywhere in the tile */
  inland: boolean
  /**
   * Sea floor only: the depth in metres at each vertex, three times over
   * (it travels as the mesh's vertex colour).
   */
  depths?: Float32Array
}

// ─── fetch and decode ────────────────────────────────────────────────────────

/** Heights from Terrarium pixels, `channels` bytes each (R, G, B first) */
export function decodeTerrarium(
  px: Uint8ClampedArray | Uint8Array,
  channels = 4
) {
  const heights = new Float32Array(px.length / channels)
  for (let i = 0; i < heights.length; i++) {
    const p = i * channels
    heights[i] = px[p] * 256 + px[p + 1] + px[p + 2] / 256 - 32768
  }
  return heights
}

const abortIf = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
}

let canvas: OffscreenCanvas | undefined

/**
 * The old way to read a tile: through a canvas. Only for an image the
 * JavaScript decoder cannot read (see png.ts for why it is not the rule).
 */
async function decodeWithCanvas(bytes: Uint8Array, url: string) {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  })
  try {
    if (bitmap.width !== TILE_PX || bitmap.height !== TILE_PX)
      throw new Error(
        `Elevation tile ${url}: ${bitmap.width} x ${bitmap.height} px`
      )
    canvas ??= new OffscreenCanvas(TILE_PX, TILE_PX)
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!
    ctx.globalCompositeOperation = "copy"
    ctx.drawImage(bitmap, 0, 0)
    return decodeTerrarium(ctx.getImageData(0, 0, TILE_PX, TILE_PX).data)
  } finally {
    bitmap.close()
  }
}

/** Heights of a tile in metres, or null when the tile does not exist (404). */
export async function loadHeights(
  url: string,
  signal?: AbortSignal,
  encoding: TileEncoding = "terrarium"
): Promise<Float32Array | null> {
  const response = await fetch(url, { signal })
  // A missing tile is open water in the first tile set; the second is never
  // asked for one (see terrain-manifest.ts)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Elevation tile ${url}: ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  abortIf(signal)
  if (encoding === "hq16") {
    const tile = await decodeHq16(bytes)
    if (tile.size !== TILE_PX)
      throw new Error(`Elevation tile ${url}: ${tile.size} x ${tile.size} px`)
    return tile.heights
  }
  // The file's own bytes, never through a canvas: a canvas may change a
  // channel by one, which here is a 256 m spike (png.ts)
  let png: DecodedPng
  try {
    png = await decodePng(bytes)
  } catch (error) {
    console.warn(`Elevation tile ${url}: read through a canvas (${error})`)
    return decodeWithCanvas(bytes, url)
  }
  abortIf(signal)
  if (png.width !== TILE_PX || png.height !== TILE_PX)
    throw new Error(`Elevation tile ${url}: ${png.width} x ${png.height} px`)
  return decodeTerrarium(png.data, png.channels)
}

// ─── cleaning ────────────────────────────────────────────────────────────────

/**
 * The first tile set contains occasional single-pixel spikes and pits (e.g.
 * -1394 m in the middle of Kitsap forest). Replace any pixel far from the
 * median of its 3 x 3 neighbourhood. At the tile's edge the neighbourhood is
 * what there is of it (6 pixels, 4 in a corner): edge pixels used to be
 * skipped, which left spikes exactly where two tiles have to agree.
 */
export function despike(h: Float32Array, width: number, height: number) {
  const out = new Float32Array(h)
  const window = new Float32Array(9)
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1)
    const y1 = Math.min(height - 1, y + 1)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1)
      const x1 = Math.min(width - 1, x + 1)
      // insertion sort of the neighbourhood
      let n = 0
      for (let yy = y0; yy <= y1; yy++)
        for (let xx = x0; xx <= x1; xx++) {
          const v = h[yy * width + xx]
          let k = n++
          while (k > 0 && window[k - 1] > v) {
            window[k] = window[k - 1]
            k--
          }
          window[k] = v
        }
      const median =
        n & 1 ? window[n >> 1] : (window[n / 2 - 1] + window[n / 2]) / 2
      const i = y * width + x
      if (Math.abs(h[i] - median) > SPIKE_THRESHOLD_M) out[i] = median
    }
  }
  return out
}

/**
 * Low ground and water become one flat level just below the data.
 * Returns whether the tile had any.
 */
export function flattenWater(h: Float32Array) {
  let hasWater = false
  for (let i = 0; i < h.length; i++) {
    // also catches NaN; nothing on Earth is outside this range
    if (!(h[i] > -12000 && h[i] < 9000)) h[i] = WATER_LEVEL_M
    if (h[i] < SEA_LEVEL_CLAMP_M) {
      h[i] = WATER_LEVEL_M
      hasWater = true
    }
  }
  return hasWater
}

/** Height the land is drawn at: from the flattened level up (bathymetry.ts) */
export const landHeight = (height: number) =>
  WATER_LEVEL_M + landRise(height - WATER_LEVEL_M)

const minmod = (a: number, b: number) =>
  a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b

/**
 * Heights at the pixel corners: a (size + 1)-square grid from size-square
 * pixels, each corner the mean of the four pixels around it.
 *
 * A pixel's value belongs to its centre, but a mesh needs values on the
 * tile's edges, where two tiles meet. Taking the edge pixel's value there
 * (as the loaders.gl mesher did) leaves neighbouring tiles a whole pixel's
 * slope apart along every seam. Here the surface is continued half a pixel
 * past the edge instead, from each side, so the two tiles agree except where
 * the slope itself changes. The continuation is switched off at a change of
 * direction or a step (a shoreline), where it would overshoot.
 */
export function cornerGrid(h: Float32Array, size = TILE_PX) {
  const padded = size + 2
  const p = new Float32Array(padded * padded)
  const at = (x: number, y: number) => h[y * size + x]
  for (let y = 0; y < size; y++) {
    const row = (y + 1) * padded
    for (let x = 0; x < size; x++) p[row + x + 1] = at(x, y)
    p[row] = at(0, y) + minmod(at(0, y) - at(1, y), at(1, y) - at(2, y))
    p[row + size + 1] =
      at(size - 1, y) +
      minmod(
        at(size - 1, y) - at(size - 2, y),
        at(size - 2, y) - at(size - 3, y)
      )
  }
  for (let x = 0; x < size; x++) {
    p[x + 1] = at(x, 0) + minmod(at(x, 0) - at(x, 1), at(x, 1) - at(x, 2))
    p[(size + 1) * padded + x + 1] =
      at(x, size - 1) +
      minmod(
        at(x, size - 1) - at(x, size - 2),
        at(x, size - 2) - at(x, size - 3)
      )
  }
  // the four corners of the padding, continued from the three values
  // around each (exact where the ground is a plane)
  const last = size + 1
  const corner = (i: number, dx: number, dy: number) => {
    p[i] = p[i + dx] + p[i + dy * padded] - p[i + dx + dy * padded]
  }
  corner(0, 1, 1)
  corner(last, -1, 1)
  corner(last * padded, 1, -1)
  corner(last * padded + last, -1, -1)

  const grid = size + 1
  const out = new Float32Array(grid * grid)
  for (let y = 0; y < grid; y++)
    for (let x = 0; x < grid; x++) {
      const i = y * padded + x
      out[y * grid + x] =
        (p[i] + p[i + 1] + p[i + padded] + p[i + padded + 1]) / 4
    }
  return out
}

/** Separable [1 4 6 4 1] / 16 blur, edges clamped. */
export function blur(h: Float32Array, width: number, height: number) {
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

// ─── meshing ─────────────────────────────────────────────────────────────────

let martini: Martini | undefined

/** Metres per web-mercator common unit (512 per world) at a tile's latitude */
function metersPerUnit(minY: number, maxY: number) {
  const yMid = (minY + maxY) / 2
  const lat =
    2 * Math.atan(Math.exp((yMid / 512) * 2 * Math.PI - Math.PI)) - Math.PI / 2
  return (40075016.686 * Math.cos(lat)) / 512
}

/**
 * Mesh a tile's heights (metres, one per pixel; modified in place).
 *
 * Normals come from the lightly blurred height grid, not from the mesh's
 * triangles: triangles are large and straddle the coast, which made shading
 * blotchy and left seams between tiles. The grid gives the same normal on
 * both sides of a tile edge and an exactly-up normal on water.
 */
export function buildMesh(heights: Float32Array, job: TileJob): TileMesh {
  const [minX, minY, maxX, maxY] = job.bounds
  const isFloor = job.surface === "floor"
  let inland = false
  let depthGrid: Float32Array | undefined
  if (isFloor) {
    // depth, 0 on land
    for (let i = 0; i < heights.length; i++)
      heights[i] = heights[i] < 0 ? -heights[i] : 0
    depthGrid = cornerGrid(heights)
  } else {
    if (job.legacy) heights = despike(heights, TILE_PX, TILE_PX)
    inland = !flattenWater(heights)
  }
  const ground = depthGrid ?? cornerGrid(heights)
  const grid = ground.map(isFloor ? seaFloorHeight : landHeight)

  martini ??= new Martini(GRID)
  const maxError = job.meshMaxError * (inland ? INLAND_ERROR_FACTOR : 1)
  const { vertices, triangles } = martini.mesh(
    // Martini's errors are in the grid's units; the mesh is exaggerated
    martini.errors(grid),
    maxError / TERRAIN_EXAGGERATION,
    MAX_TRIANGLE_LEG_PX
  )
  const surfaceVertices = vertices.length / 2

  // Skirts: a strip hanging from each edge, so that a height difference
  // between two tiles (they are meshed separately, and may be of different
  // zooms) shows the land's own colour instead of a crack. Tall enough for
  // the mesh error of both tiles and for the difference between a tile and
  // one half its resolution.
  const metres = metersPerUnit(minY, maxY)
  const pixelMeters = ((maxX - minX) / TILE_PX) * metres
  const skirt =
    2 * maxError + 0.25 * pixelMeters * TERRAIN_EXAGGERATION * DEPTH_SCALE
  const sides: number[][] = [[], [], [], []]
  for (let i = 0; i < surfaceVertices; i++) {
    const x = vertices[i * 2]
    const y = vertices[i * 2 + 1]
    if (y === 0) sides[0].push(i)
    if (y === TILE_PX) sides[1].push(i)
    if (x === 0) sides[2].push(i)
    if (x === TILE_PX) sides[3].push(i)
  }
  sides.forEach((side, s) =>
    side.sort((a, b) =>
      s < 2
        ? vertices[a * 2] - vertices[b * 2]
        : vertices[a * 2 + 1] - vertices[b * 2 + 1]
    )
  )
  const skirtVertices = sides.reduce((n, side) => n + side.length, 0)
  const skirtTriangles = sides.reduce((n, side) => n + 2 * (side.length - 1), 0)

  const vertexCount = surfaceVertices + skirtVertices
  const positions = new Float32Array(vertexCount * 3)
  const texCoords = new Float32Array(vertexCount * 2)
  const normals = new Float32Array(vertexCount * 3)
  const depths = depthGrid && new Float32Array(vertexCount * 3)
  const indices = new Uint32Array(triangles.length + skirtTriangles * 3)
  indices.set(triangles)

  // The land is shaded by its true shape: as steep as it is drawn, every slope
  // away from the sun would be the same darkest grey
  const smooth = blur(isFloor ? grid : ground, GRID, GRID)
  const sample = (x: number, y: number) =>
    smooth[
      Math.min(GRID - 1, Math.max(0, y)) * GRID +
        Math.min(GRID - 1, Math.max(0, x))
    ]
  const xScale = (maxX - minX) / TILE_PX
  const yScale = (maxY - minY) / TILE_PX
  const pixelMetersY = yScale * metres
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < surfaceVertices; i++) {
    const x = vertices[i * 2]
    const y = vertices[i * 2 + 1]
    const z = grid[y * GRID + x] * TERRAIN_EXAGGERATION
    positions[i * 3] = minX + x * xScale
    // image y points south
    positions[i * 3 + 1] = maxY - y * yScale
    positions[i * 3 + 2] = z
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
    texCoords[i * 2] = x / TILE_PX
    texCoords[i * 2 + 1] = y / TILE_PX
    if (depths && depthGrid)
      depths.fill(depthGrid[y * GRID + x], i * 3, i * 3 + 3)
    // Gradient of that surface, exaggerated
    const dzdx =
      ((sample(x + 1, y) - sample(x - 1, y)) / (2 * pixelMeters)) *
      TERRAIN_EXAGGERATION
    const dzdy =
      ((sample(x, y - 1) - sample(x, y + 1)) / (2 * pixelMetersY)) *
      TERRAIN_EXAGGERATION
    const length = Math.hypot(dzdx, dzdy, 1)
    normals[i * 3] = -dzdx / length
    normals[i * 3 + 1] = -dzdy / length
    normals[i * 3 + 2] = 1 / length
  }

  let v = surfaceVertices
  let t = triangles.length
  for (const side of sides) {
    for (let k = 0; k < side.length; k++) {
      const top = side[k]
      // Same place, lower; the top's normal, so the strip is shaded like
      // the edge it hangs from
      positions[v * 3] = positions[top * 3]
      positions[v * 3 + 1] = positions[top * 3 + 1]
      positions[v * 3 + 2] = positions[top * 3 + 2] - skirt
      texCoords[v * 2] = texCoords[top * 2]
      texCoords[v * 2 + 1] = texCoords[top * 2 + 1]
      normals[v * 3] = normals[top * 3]
      normals[v * 3 + 1] = normals[top * 3 + 1]
      normals[v * 3 + 2] = normals[top * 3 + 2]
      depths?.copyWithin(v * 3, top * 3, top * 3 + 3)
      if (k > 0) {
        const previousTop = side[k - 1]
        indices[t++] = previousTop
        indices[t++] = top
        indices[t++] = v - 1
        indices[t++] = v - 1
        indices[t++] = top
        indices[t++] = v
      }
      v++
    }
  }

  return {
    positions,
    texCoords,
    normals,
    indices,
    minZ,
    maxZ,
    triangles: triangles.length / 3,
    inland,
    depths,
  }
}

/** One tile, from URL to mesh. */
export async function buildTile(
  job: TileJob,
  signal?: AbortSignal
): Promise<TileMesh> {
  abortIf(signal)
  const heights = job.url
    ? await loadHeights(job.url, signal, job.encoding)
    : null
  abortIf(signal)
  return buildMesh(
    heights ?? new Float32Array(TILE_PX * TILE_PX).fill(WATER_LEVEL_M),
    job
  )
}

/** The buffers of a mesh, to hand it between threads without copying. */
export const meshBuffers = (mesh: TileMesh) => [
  mesh.positions.buffer,
  mesh.texCoords.buffer,
  mesh.normals.buffer,
  mesh.indices.buffer,
  ...(mesh.depths ? [mesh.depths.buffer] : []),
]
