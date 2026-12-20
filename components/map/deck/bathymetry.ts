/**
 * How the sea floor is drawn: every number that decides its look is here.
 *
 * Version 2 of the terrain tile set holds real depths below sea level
 * (`bathymetry: true` in its manifest). Where it does, the flat sea is
 * replaced by the shaded sea floor seen through water: the floor is lit by
 * the same sun as the land, then tinted towards the water colour, more the
 * deeper it lies. The data stays on the water surface, above all of it.
 *
 * Free of deck.gl and the DOM: the terrain worker uses `seaFloorHeight`.
 */

export type BathymetryMode = "on" | "subtle" | "off"

/**
 * Depths are compressed before they are drawn: height = -C * ln(1 + d / C).
 * Near the shore that is the depth itself; far down it flattens out, so the
 * 250 m basins of Puget Sound and the 3 km abyss off the shelf both fit in
 * a relief no taller than the hills around them. Without it the tilted view
 * looks down a canyon wherever the camera is over deep water, and data on
 * the surface seems to float far from the floor it belongs to.
 */
export const DEPTH_COMPRESSION_M = 120

/**
 * The floor's relief relative to the land's (which is drawn exaggerated,
 * see TERRAIN_EXAGGERATION): half as tall, as the floor is context for the
 * data above it and must not compete with it.
 */
export const DEPTH_SCALE = 0.5

/**
 * Where the floor meets the shore, in metres before exaggeration: just
 * under the land's low ground (WATER_LEVEL_M), so that the floor never
 * pokes through the flattened shore or reaches the data at z = 0.
 */
export const SHORE_HEIGHT_M = -3

/** Height the sea floor is drawn at for a depth (both in metres, depth >= 0) */
export const seaFloorHeight = (depth: number) =>
  SHORE_HEIGHT_M -
  DEPTH_SCALE *
    DEPTH_COMPRESSION_M *
    Math.log1p(Math.max(0, depth) / DEPTH_COMPRESSION_M)

/** Lower than the floor is ever drawn (the deepest ocean, compressed) */
export const SEA_FLOOR_MIN_M = seaFloorHeight(11000)

export interface WaterTint {
  /** Share of water colour over the floor at the shoreline, 0 - 1 */
  shallow: number
  /** Share of water colour where it is deepest */
  deep: number
  /** Depth (m) at which the tint has gone 63 % of the way to `deep` */
  fadeDepthM: number
}

/**
 * How much of the floor shows through the water. Never 0 at the shore: a
 * tidal flat (Willapa Bay, Grays Harbor) is centimetres deep in the data
 * and must still read as water, not as beach. Never 1 at depth, or the deep
 * basins would lose the relief that tells them from the flat sea of old.
 * `subtle` is for maps whose data needs a quieter background.
 */
export const WATER_TINT: Record<Exclude<BathymetryMode, "off">, WaterTint> = {
  on: { shallow: 0.35, deep: 0.88, fadeDepthM: 90 },
  subtle: { shallow: 0.65, deep: 0.95, fadeDepthM: 70 },
}

/** Share of water colour over a floor `depth` metres down */
export const waterFraction = (depth: number, tint: WaterTint) =>
  tint.deep +
  (tint.shallow - tint.deep) * Math.exp(-Math.max(0, depth) / tint.fadeDepthM)

type RGB = [number, number, number]

/**
 * The bare floor's colour, before lighting and water, and how the water
 * over the deepest floor is shaded relative to the plain sea's colour.
 *
 * The data must keep at least the contrast it had on the plain sea. In the
 * light theme the data is dark, so the floor only ever makes the water
 * lighter: shallows brighten towards the shore, as they do from the air,
 * and deep water is the old water colour. In the dark theme the data is
 * bright, so it goes the other way: deep water is darker than the old sea
 * and the shallows come back up to about where it was. In both, the floor
 * stays well short of the land colour, so that a tidal flat is still water.
 */
export const SEA_FLOOR_COLOR: { light: RGB; dark: RGB } = {
  light: [210, 217, 218],
  dark: [54, 60, 66],
}
export const DEEP_WATER_SHADE = { light: 1, dark: 0.7 }

/** sessionStorage key of the reader's choice to hide the sea floor */
export const BATHYMETRY_STORAGE_KEY = "map:sea-floor"
