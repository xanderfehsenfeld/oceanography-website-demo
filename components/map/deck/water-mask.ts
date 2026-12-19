import { CompositeLayer, type Layer } from "@deck.gl/core"
import { TileLayer } from "@deck.gl/geo-layers"
import { GeoJsonLayer, SolidPolygonLayer } from "@deck.gl/layers"
import { load } from "@loaders.gl/core"
import { MVTLoader } from "@loaders.gl/mvt"

import { BASEMAP_TILES } from "./basemap"

/**
 * The basemap's water as a mask for deck.gl's MaskExtension: give a layer
 * `extensions: [new MaskExtension()]` and `maskId: <this layer's id>` and it
 * is only drawn over water. The coastline is then the basemap's own, and
 * nothing is painted over land.
 *
 * Why not an MVTLayer with `operation: "mask"`: it keeps features in
 * tile-local coordinates, which the mask effect can't place, so the mask
 * comes out empty. Here the tiles are loaded as longitude/latitude GeoJSON.
 *
 * The basemap tiles stop at 45.11 N and 129.08 W. Outside them there are no
 * water polygons, so that area is left unmasked (`beyondTiles`) and the
 * terrain's depth is what hides land there.
 */
interface WaterMaskProps {
  /** west, south, east, north of what is being masked */
  bounds: [number, number, number, number]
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

class WaterMaskLayer extends CompositeLayer<WaterMaskProps> {
  static layerName = "WaterMaskLayer"

  renderLayers(): Layer[] {
    return [
      new TileLayer(
        this.getSubLayerProps({
          id: "tiles",
          data: BASEMAP_TILES.url,
          minZoom: BASEMAP_TILES.minZoom,
          maxZoom: BASEMAP_TILES.maxZoom,
          extent: BASEMAP_TILES.bounds,
          pickable: false,
          getTileData: async ({
            url,
            index,
            signal,
          }: {
            url?: string | null
            index: { x: number; y: number; z: number }
            signal?: AbortSignal
          }) => {
            if (!url) return []
            const response = await fetch(url, { signal })
            // A missing tile has no water polygons (open ocean tiles exist)
            if (!response.ok) return []
            return load(await response.arrayBuffer(), MVTLoader, {
              mvt: {
                shape: "geojson",
                coordinates: "wgs84",
                tileIndex: index,
                layers: ["water"],
              },
            })
          },
          renderSubLayers: (props: {
            id: string
            data: unknown
            operation?: string
          }) =>
            new GeoJsonLayer({
              id: props.id,
              data: props.data as never,
              operation: props.operation as never,
              stroked: false,
              pickable: false,
            }),
        })
      ),
      new SolidPolygonLayer<Ring>(
        this.getSubLayerProps({
          id: "beyond-tiles",
          data: beyondTiles(this.props.bounds),
          getPolygon: (ring: Ring) => ring,
          pickable: false,
        })
      ),
    ]
  }
}

export function waterMaskLayer(
  id: string,
  bounds: [number, number, number, number]
) {
  return new WaterMaskLayer({ id, bounds, operation: "mask" })
}
