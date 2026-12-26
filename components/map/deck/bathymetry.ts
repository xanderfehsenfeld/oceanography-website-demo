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
 * Down to a couple of hundred metres that is close to the depth itself, so
 * the basins of Puget Sound are drawn nearly as deep as they are; far down
 * it flattens out, so the 3 km abyss off the shelf is not a canyon that
 * swallows the tilted view.
 */
export const DEPTH_COMPRESSION_M = 400

/**
 * How much taller the floor is drawn: five times. Its shapes (sills,
 * channels, the shelf break) are gentle and broad, and hardly read under the
 * water otherwise. The land gets the same (`landRise`). On top of this both
 * get TERRAIN_EXAGGERATION and fade with zoom (`reliefForZoom` in terrain.ts).
 */
export const DEPTH_SCALE = 5

/**
 * Where the floor meets the shore, in metres before exaggeration: just
 * under the land's low ground (WATER_LEVEL_M), so that the floor never
 * pokes through the flattened shore or reaches the data at z = 0.
 */
export const SHORE_HEIGHT_M = -3

const compressed = (metres: number) =>
  DEPTH_SCALE *
  DEPTH_COMPRESSION_M *
  Math.log1p(Math.max(0, metres) / DEPTH_COMPRESSION_M)

/** Height the sea floor is drawn at for a depth (both in metres, depth >= 0) */
export const seaFloorHeight = (depth: number) =>
  SHORE_HEIGHT_M - compressed(depth)

/**
 * Height the land is drawn at, `above` metres over the low ground that is
 * drawn flat: the sea floor's own curve, upwards, so that a hillside and the
 * slope it continues in under water are equally steep. High mountains are
 * compressed as the deep sea is.
 */
export const landRise = (above: number) => compressed(above)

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
 * How much of the floor shows through the water. `on` lets most of it
 * through: the floor is what the reader asked to see, so the water over it
 * is a depth cue (pale shallows, darker basins), not a cover. Never 0 at
 * the shore: a tidal flat (Willapa Bay, Grays Harbor) is centimetres deep
 * in the data and must still read as water, not as beach. `subtle` is for
 * maps whose data needs a quieter background.
 */
export const WATER_TINT: Record<Exclude<BathymetryMode, "off">, WaterTint> = {
  on: { shallow: 0.1, deep: 0.6, fadeDepthM: 160 },
  subtle: { shallow: 0.45, deep: 0.8, fadeDepthM: 90 },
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
 * Shallows are pale and deep water darker in both themes, as from the
 * air, strongly enough to read at a glance. The floor stays short of the
 * land colour, so that a tidal flat is still water.
 */
export const SEA_FLOOR_COLOR: { light: RGB; dark: RGB } = {
  light: [228, 234, 235],
  dark: [72, 80, 90],
}
export const DEEP_WATER_SHADE = { light: 0.68, dark: 0.45 }

/**
 * The floor's slopes are multiplied by this for shading only. Its relief is
 * drawn compressed and at half height (above), which would leave canyons
 * and sills too faint to see under the water colour.
 */
export const FLOOR_SHADING_BOOST = 3

/** sessionStorage key of the reader's choice to hide the sea floor */
export const BATHYMETRY_STORAGE_KEY = "map:sea-floor"
