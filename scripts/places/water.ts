/**
 * The basemap's water, for checking where labels sit: its vector tiles'
 * `water` polygons (OpenMapTiles, from OpenStreetMap), drawn into bitmaps.
 * The basemap's coastline is the coastline of record for the maps, so a
 * label is "in the water" when it is in the water here.
 */
import { existsSync, promises as fs } from "fs"
import path from "path"

import { load } from "@loaders.gl/core"
import { MVTLoader } from "@loaders.gl/mvt"

export type LngLat = [number, number]

const WATER_TILES = "https://xanderfehsenfeld.github.io/openmap-tiles-demo"
export const WATER_ZOOM = 11

/** A download, kept in `cacheDir`; null when the server has no such file. */
export async function cached(
  cacheDir: string,
  name: string,
  url: string
): Promise<Buffer | null> {
  const file = path.join(cacheDir, name)
  if (existsSync(file)) return fs.readFile(file)
  const response = await fetch(url)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, bytes)
  return bytes
}

/** Pixels along a side of a tile's bitmap */
export const RASTER = 512
export const tileX = (lng: number) => ((lng + 180) / 360) * 2 ** WATER_ZOOM
export const tileY = (lat: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) *
  2 ** WATER_ZOOM

interface WaterFeature {
  geometry: { type: string; coordinates: unknown }
  properties: { class?: string }
}

/** What counts as water for a label: the sea alone, or lakes and rivers too */
export type WaterKind = "sea" | "any"

/** A tile's water polygons as a bitmap (even-odd scanline fill). */
function rasterize(features: WaterFeature[], x0: number, y0: number) {
  const bits = new Uint8Array(RASTER * RASTER)
  for (const { geometry } of features) {
    const polygons = (
      geometry.type === "Polygon"
        ? [geometry.coordinates]
        : geometry.type === "MultiPolygon"
          ? geometry.coordinates
          : []
    ) as LngLat[][][]
    for (const rings of polygons) {
      const edges: [number, number, number, number][] = []
      for (const ring of rings) {
        const points = ring.map(([lng, lat]) => [
          (tileX(lng) - x0) * RASTER,
          (tileY(lat) - y0) * RASTER,
        ])
        for (let i = 0; i + 1 < points.length; i++) {
          const [ax, ay] = points[i]
          const [bx, by] = points[i + 1]
          if (ay !== by) edges.push(ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay])
        }
      }
      for (let row = 0; row < RASTER; row++) {
        const y = row + 0.5
        const crossings: number[] = []
        for (const [ax, ay, bx, by] of edges)
          if (ay <= y && y < by) crossings.push(ax + ((y - ay) / (by - ay)) * (bx - ax))
        crossings.sort((a, b) => a - b)
        for (let i = 0; i + 1 < crossings.length; i += 2) {
          const from = Math.max(0, Math.ceil(crossings[i] - 0.5))
          const to = Math.min(RASTER - 1, Math.floor(crossings[i + 1] - 0.5))
          for (let col = from; col <= to; col++) bits[row * RASTER + col] = 1
        }
      }
    }
  }
  return bits
}

export class Water {
  private tiles = new Map<string, Promise<Record<WaterKind, Uint8Array> | null>>()
  constructor(private cacheDir: string) {}

  /** A tile's bitmaps (RASTER x RASTER); null when the basemap has no such tile */
  tile(x: number, y: number) {
    const key = `${x}/${y}`
    let tile = this.tiles.get(key)
    if (!tile) {
      tile = (async () => {
        const bytes = await cached(
          this.cacheDir,
          `water/${WATER_ZOOM}_${x}_${y}.pbf`,
          `${WATER_TILES}/${WATER_ZOOM}/${x}/${y}.pbf`
        )
        if (!bytes) return null
        const parsed = (await load(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          MVTLoader,
          {
            mvt: {
              shape: "geojson",
              coordinates: "wgs84",
              tileIndex: { x, y, z: WATER_ZOOM },
              layers: ["water"],
            },
          }
        )) as WaterFeature[] | { features: WaterFeature[] }
        const features = Array.isArray(parsed) ? parsed : parsed.features
        return {
          any: rasterize(features, x, y),
          // OpenMapTiles' class for salt water
          sea: rasterize(
            features.filter((feature) => feature.properties.class === "ocean"),
            x,
            y
          ),
        }
      })()
      this.tiles.set(key, tile)
    }
    return tile
  }

  /** Whether the basemap draws water of that kind here. */
  async at([lng, lat]: LngLat, kind: WaterKind = "any"): Promise<boolean> {
    const fx = tileX(lng)
    const fy = tileY(lat)
    const x = Math.floor(fx)
    const y = Math.floor(fy)
    const tile = await this.tile(x, y)
    if (!tile) return false
    const bits = tile[kind]
    return (
      bits[Math.floor((fy - y) * RASTER) * RASTER + Math.floor((fx - x) * RASTER)] === 1
    )
  }
}

