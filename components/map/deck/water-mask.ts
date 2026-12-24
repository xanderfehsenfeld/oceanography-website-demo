import { CompositeLayer, Layer, type LayersList } from "@deck.gl/core"
import { MaskExtension } from "@deck.gl/extensions"
import { TileLayer } from "@deck.gl/geo-layers"
import {
  GeoJsonLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
} from "@deck.gl/layers"
import { load } from "@loaders.gl/core"
import { MVTLoader } from "@loaders.gl/mvt"

import { BASEMAP_TILES, TILE_DEBOUNCE_MS } from "./basemap"
import { SmoothMaskExtension } from "./smooth-mask"

/**
 * The basemap's water as masks for deck.gl's MaskExtension: give a layer
 * `extensions: [new MaskExtension()]` and `maskId: <a mask layer's id>` and
 * it is only drawn over that water. The coastline is then the basemap's own.
 * DeckMap uses two:
 *
 *   - all water (sea, lakes, rivers) clips the data layers, so nothing is
 *     painted over land;
 *   - the sea alone cuts the land out of the terrain, which gives the coast a
 *     sharp edge at any zoom (see terrain.ts).
 *
 * A third, the water the model has (`holdsData`), is only made while the
 * water's height is drawn (height-layer.ts).
 *
 * Why not an MVTLayer with `operation: "mask"`: it keeps features in
 * tile-local coordinates, which the mask effect can't place, so the mask
 * comes out empty. Here the tiles are loaded as longitude/latitude GeoJSON.
 *
 * The basemap tiles stop at 43.5 N and 129.08 W. Outside them there are no
 * water polygons, so there is no telling land from sea. Both masks cover
 * that area (`beyondTiles`): the data is not clipped there, and the terrain
 * is cut away rather than drawn as land over what may be sea (its coarse
 * tiles reach past the bounds). West of the tiles the flat water shows
 * through (it is all Pacific there); elsewhere the map's background does.
 */
export type MaskedWater = "all" | "sea" | "model"

interface WaterMaskProps {
  water: MaskedWater
  /** Called once, when the mask first covers the view */
  onReady?: () => void
}

type Ring = [number, number][]

const rectangle = (w: number, s: number, e: number, n: number): Ring => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
]

/** The parts of `bounds` that the basemap tiles don't cover. */
export function beyondTiles(
  [west, south, east, north]: [number, number, number, number],
  [tWest, tSouth, tEast, tNorth] = BASEMAP_TILES.bounds
): Ring[] {
  const out: Ring[] = []
  if (south < tSouth) out.push(rectangle(west, south, east, tSouth))
  if (north > tNorth) out.push(rectangle(west, tNorth, east, north))
  const s = Math.max(south, tSouth)
  const n = Math.min(north, tNorth)
  if (s < n) {
    if (west < tWest) out.push(rectangle(west, s, tWest, n))
    if (east > tEast) out.push(rectangle(tEast, s, east, n))
  }
  return out
}

/** Far more than any map shows; the masks only need "everywhere" */
const EVERYWHERE: [number, number, number, number] = [-179, -80, 179, 80]
const BEYOND_TILES = beyondTiles(EVERYWHERE)
const CORNERS: [number, number][] = [
  [EVERYWHERE[0], EVERYWHERE[1]],
  [EVERYWHERE[2], EVERYWHERE[3]],
]

export interface WaterFeature {
  geometry: { type: string; coordinates: unknown } | null
  properties: { class?: string }
}

/** OpenMapTiles' class for salt water; the rest are lakes, rivers, ponds */
export const isSea = (feature: WaterFeature) =>
  feature.properties.class === "ocean"

/**
 * Water the model has values in, so nothing may be put over it: the sea
 * and the rivers (the model runs up the Columbia and the Fraser, which the
 * basemap classes as rivers). Lakes and ponds are not in the model.
 */
const NO_DATA_WATER = new Set(["lake", "pond", "swimming_pool"])
export const holdsData = (feature: WaterFeature) =>
  !NO_DATA_WATER.has(feature.properties.class ?? "")

// Both masks draw the same tiles, so they are fetched and parsed once.
// (Not cancelled when one mask stops waiting: the other usually still is,
// and a tile is a few kilobytes.)
const TILE_CACHE_SIZE = 256
const tileCache = new Map<string, Promise<WaterFeature[]>>()
const KEPT = {
  sea: { of: isSea, done: new WeakMap<WaterFeature[], WaterFeature[]>() },
  model: { of: holdsData, done: new WeakMap<WaterFeature[], WaterFeature[]>() },
}

export function loadWater(
  url: string,
  index: { x: number; y: number; z: number }
): Promise<WaterFeature[]> {
  let tile = tileCache.get(url)
  if (!tile) {
    tile = (async () => {
      const response = await fetch(url)
      // A missing tile has no water polygons (open ocean tiles exist)
      if (!response.ok) return []
      const parsed = (await load(await response.arrayBuffer(), MVTLoader, {
        mvt: {
          shape: "geojson",
          coordinates: "wgs84",
          tileIndex: index,
          layers: ["water"],
        },
      })) as WaterFeature[] | { features: WaterFeature[] }
      return Array.isArray(parsed) ? parsed : parsed.features
    })()
    // A failed tile is asked for again next time
    tile.catch(() => tileCache.delete(url))
    tileCache.set(url, tile)
    if (tileCache.size > TILE_CACHE_SIZE)
      tileCache.delete(tileCache.keys().next().value!)
  }
  return tile
}

/** Tile zoom at which the land overlay reads the water: plenty for 12 px cells */
const OVERLAY_MAX_TILE_ZOOM = 10

const tileColumn = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z
const tileRow = (lat: number, z: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z

/**
 * The basemap's water polygons (sea, lakes, rivers) over `bounds`, as
 * longitude/latitude GeoJSON: what the masks are made of, for code that
 * needs to know where the water is (land/, which puts panels on the land).
 * Uses the same tile cache as the masks. Outside the tile set there is
 * nothing to return: see `beyondTiles`.
 */
export async function waterFeaturesIn(
  [west, south, east, north]: [number, number, number, number],
  zoom: number
): Promise<WaterFeature[]> {
  const [tWest, tSouth, tEast, tNorth] = BASEMAP_TILES.bounds
  const w = Math.max(west, tWest)
  const e = Math.min(east, tEast)
  const s = Math.max(south, tSouth)
  const n = Math.min(north, tNorth)
  if (w >= e || s >= n) return []
  const z = Math.min(
    OVERLAY_MAX_TILE_ZOOM,
    BASEMAP_TILES.maxZoom,
    Math.max(BASEMAP_TILES.minZoom, Math.floor(zoom))
  )
  const last = 2 ** z - 1
  const clampIndex = (i: number) => Math.min(last, Math.max(0, Math.floor(i)))
  const tiles: Promise<WaterFeature[]>[] = []
  for (let x = clampIndex(tileColumn(w, z)); x <= clampIndex(tileColumn(e, z)); x++)
    for (let y = clampIndex(tileRow(n, z)); y <= clampIndex(tileRow(s, z)); y++)
      tiles.push(
        loadWater(
          BASEMAP_TILES.url
            .replace("{z}", String(z))
            .replace("{x}", String(x))
            .replace("{y}", String(y)),
          { x, y, z }
        )
      )
  return (await Promise.all(tiles)).flat()
}

const featuresFor = (water: MaskedWater, all: WaterFeature[]) => {
  if (water === "all") return all
  const { of, done } = KEPT[water]
  let kept = done.get(all)
  if (!kept) done.set(all, (kept = all.filter(of)))
  return kept
}

class WaterMaskLayer extends CompositeLayer<WaterMaskProps> {
  static layerName = "WaterMaskLayer"

  declare state: { reported?: boolean }

  renderLayers(): Layer[] {
    const { water, onReady } = this.props
    return [
      new TileLayer(
        this.getSubLayerProps({
          id: "tiles",
          data: BASEMAP_TILES.url,
          minZoom: BASEMAP_TILES.minZoom,
          maxZoom: BASEMAP_TILES.maxZoom,
          extent: BASEMAP_TILES.bounds,
          debounceTime: TILE_DEBOUNCE_MS,
          pickable: false,
          getTileData: ({
            url,
            index,
          }: {
            url?: string | null
            index: { x: number; y: number; z: number }
          }) => (url ? loadWater(url, index) : []),
          onViewportLoad: () => {
            if (this.state.reported) return
            this.state.reported = true
            onReady?.()
          },
          renderSubLayers: (props: {
            id: string
            data: WaterFeature[]
            operation?: string
          }) =>
            new GeoJsonLayer({
              id: props.id,
              data: featuresFor(water, props.data ?? []) as never,
              operation: props.operation as never,
              stroked: false,
              pickable: false,
            }),
        })
      ),
      new SolidPolygonLayer<Ring>(
          this.getSubLayerProps({
            id: "beyond-tiles",
            data: BEYOND_TILES,
            getPolygon: (ring: Ring) => ring,
            pickable: false,
          })
        ),
      // Draws nothing, but gives the mask bounds that cover any view. A mask
      // whose layers are all outside the view (no sea in sight) is otherwise
      // not rendered at all, and layers using it sample a stale one.
      new ScatterplotLayer<[number, number]>(
        this.getSubLayerProps({
          id: "frame",
          data: CORNERS,
          getPosition: (corner: [number, number]) => corner,
          getRadius: 0,
          radiusMinPixels: 0,
          pickable: false,
        })
      ),
    ].filter(Boolean) as Layer[]
  }
}

export function waterMaskLayer(
  id: string,
  water: MaskedWater,
  onReady?: () => void
) {
  return new WaterMaskLayer({ id, water, onReady, operation: "mask" })
}

export const clip = new SmoothMaskExtension()

/**
 * The same layers, each drawn only inside the mask `maskId`. Cut per pixel
 * (`maskByInstance: false`): a dot that straddles the shore keeps the part
 * that is over water, where the default drops or keeps it whole by its
 * centre.
 */
export function clipToMask(layers: LayersList, maskId: string): Layer[] {
  const out: Layer[] = []
  const visit = (entry: LayersList[number]) => {
    if (Array.isArray(entry)) entry.forEach(visit)
    else if (entry instanceof Layer) {
      const extensions = entry.props.extensions ?? []
      out.push(
        extensions.some((extension) => extension instanceof MaskExtension)
          ? entry
          : entry.clone({
              extensions: [...extensions, clip],
              maskId,
              maskByInstance: false,
            } as never)
      )
    }
  }
  layers.forEach(visit)
  return out
}

export interface MapLayerStack {
  /** The mask layers themselves (they draw nothing on the map) */
  masks: Layer[]
  /** Everything that makes up the map: water, terrain, draped basemap */
  base: Layer[]
  /** A page's data: only ever drawn over water */
  data: LayersList
  /** Reticules, outlines: drawn last, over land and water alike */
  overlay: LayersList
  /** The mask holding all water; null while it has not loaded */
  waterMaskId: string | null
}

/**
 * Every layer of a map, in drawing order. The land is above the data on
 * every map because of this one rule: whatever a page gives as data is
 * clipped to the water, whichever layers those are.
 */
export const stackLayers = ({
  masks,
  base,
  data,
  overlay,
  waterMaskId,
}: MapLayerStack): LayersList => [
  ...masks,
  ...base,
  ...(waterMaskId ? clipToMask(data, waterMaskId) : data),
  ...overlay,
]
