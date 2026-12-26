import { _TerrainExtension as TerrainExtension } from "@deck.gl/extensions"
import { MVTLayer } from "@deck.gl/geo-layers"

/**
 * Vector basemap draped over the terrain.
 *
 * Same OpenMapTiles source and colours as the old MapLibre "Alidade Smooth"
 * styles (public/data/alidade_smooth*.json), drawn by deck.gl instead.
 */

const TILES_BASE = "https://xanderfehsenfeld.github.io/openmap-tiles-demo"
const TILEJSON_URL = `${TILES_BASE}/metadata.json`

/** The same tiles, for layers that fetch them directly (see water-mask.ts). */
export const BASEMAP_TILES = {
  url: `${TILES_BASE}/{z}/{x}/{y}.pbf`,
  minZoom: 6,
  maxZoom: 13,
  /** west, south, east, north: the tileset has nothing outside this */
  bounds: [-129.08, 43.5, -118.48, 52.02] as [number, number, number, number],
}

/**
 * How long the camera must want no new tile before those it wants are fetched,
 * ms. A flight passes through several zooms, and building each one's tiles
 * made it stutter: only those of where it slows down are worth it. Until they
 * come the coarser ones are shown.
 */
export const TILE_DEBOUNCE_MS = 150

export type RGBA = [number, number, number, number]

interface BasemapColors {
  background: RGBA
  park: RGBA
  iceShelf: RGBA
  glacier: RGBA
  residential: RGBA
  wood: RGBA
  landcoverPark: RGBA
  water: RGBA
  waterway: RGBA
  /** The line along the sea's edge (drawn by the terrain, see terrain.ts) */
  coastline: RGBA
}

const LIGHT: BasemapColors = {
  background: [242, 243, 240, 255],
  park: [230, 233, 229, 255],
  iceShelf: [247, 247, 247, 255],
  glacier: [250, 250, 250, 255],
  residential: [237, 237, 232, 255],
  wood: [220, 224, 220, 255],
  landcoverPark: [210, 224, 210, 255],
  water: [193, 201, 204, 255],
  waterway: [189, 203, 208, 255],
  coastline: [104, 118, 126, 210],
}

const DARK: BasemapColors = {
  background: [51, 51, 51, 255],
  park: [119, 187, 106, 20],
  iceShelf: [191, 191, 191, 153],
  glacier: [191, 191, 191, 128],
  residential: [61, 61, 52, 51],
  wood: [126, 175, 126, 26],
  landcoverPark: [114, 167, 114, 20],
  water: [34, 34, 34, 255],
  waterway: [34, 34, 34, 255],
  coastline: [92, 97, 101, 190],
}

export const basemapColors = (isDark: boolean) => (isDark ? DARK : LIGHT)

const TRANSPARENT: RGBA = [0, 0, 0, 0]

interface TileFeature {
  properties: { layerName: string; class?: string; subclass?: string }
}

function landFill(colors: BasemapColors, zoom: number) {
  return (f: TileFeature): RGBA => {
    const { layerName, class: cls, subclass } = f.properties
    switch (layerName) {
      case "park":
        return colors.park
      case "landuse":
        return cls === "residential" ? colors.residential : TRANSPARENT
      case "landcover":
        if (subclass === "ice_shelf") return colors.iceShelf
        if (subclass === "glacier") return colors.glacier
        // wood / park landcover only from zoom 10, like the style
        if (zoom >= 10 && cls === "wood") return colors.wood
        if (zoom >= 10 && subclass === "park") return colors.landcoverPark
        return TRANSPARENT
      default:
        return TRANSPARENT
    }
  }
}

const drape = [new TerrainExtension()]

/**
 * `seaDrawnByTerrain`: the sea is already there as the water surface under
 * the terrain, which is cut out along the coast (see terrain.ts). Its
 * polygons are then left out of the drape, whose texture is coarser than
 * that cut and would show as a soft water-coloured fringe on the shore.
 * Lakes and rivers are always draped.
 */
/**
 * The tile set has no file where there is nothing to draw (open ocean, and
 * everything outside its bounds, which wide maps reach): a 404 there is
 * the expected answer, not an error to report. Anything else still is.
 */
const reportTileError = (error: Error) => {
  if (!/\(404\)/.test(String(error?.message))) console.error(error)
}

export function basemapLayers(
  isDark: boolean,
  zoom: number,
  seaDrawnByTerrain = false
) {
  const colors = basemapColors(isDark)
  const zoomBucket = zoom >= 10 ? "z10+" : "z<10"

  const common = {
    data: TILEJSON_URL,
    minZoom: 6,
    maxZoom: 13,
    debounceTime: TILE_DEBOUNCE_MS,
    pickable: false,
    stroked: false,
    lineWidthUnits: "pixels" as const,
    extensions: drape,
    onTileError: reportTileError,
  }

  return [
    new MVTLayer({
      ...common,
      id: "basemap-land",
      loadOptions: { mvt: { layers: ["park", "landuse", "landcover"] } },
      getFillColor: landFill(colors, zoom) as never,
      updateTriggers: { getFillColor: [isDark, zoomBucket] },
    }),
    new MVTLayer({
      ...common,
      id: "basemap-water",
      loadOptions: { mvt: { layers: ["water", "waterway"] } },
      getFillColor: ((f: TileFeature): RGBA =>
        seaDrawnByTerrain && f.properties.class === "ocean"
          ? TRANSPARENT
          : colors.water) as never,
      getLineColor: colors.waterway,
      getLineWidth: 1,
      updateTriggers: {
        getFillColor: [isDark, seaDrawnByTerrain],
        getLineColor: isDark,
      },
    }),
  ]
}
