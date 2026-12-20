import { TextLayer } from "@deck.gl/layers"

/**
 * Names of water bodies, drawn on every map like the lettering of an atlas:
 * italic serif in a tone of the water itself, letter-spaced for the large
 * features, laid along the channel for the long ones, flat on the water.
 * A few land names (upright, in a tone of the land) help orientation.
 *
 * The names come from `public/data/places.json`, built by
 * `scripts/places/build-places.ts` from a hand-kept list.
 *
 * Which names show depends on the zoom only (`selectLabels`): each rank
 * appears at its own zoom, and a name that would run into a more important
 * one is left out. Labels lie on the ground and keep their pixel size at the
 * centre of the view, so whether two overlap does not change when the map
 * is panned, turned or tilted, and no name comes and goes while it is.
 * That is also why deck.gl's CollisionFilterExtension is not used here: it
 * tests only each label's anchor point against the others, per frame, so
 * long labels still cross at their ends and names flicker during a pan.
 */

export type PlaceKind =
  | "ocean"
  | "sea"
  | "strait"
  | "sound"
  | "basin"
  | "canal"
  | "inlet"
  | "passage"
  | "channel"
  | "bay"
  | "harbor"
  | "river-mouth"
  | "lake"
  | "bank"
  | "canyon"
  | "land"
  | "city"

export interface Place {
  id: string
  name: string
  kind: PlaceKind
  /** 1 (always shown) to 5 (only close in); 0 is never labelled */
  rank: number
  /** Label anchor, [longitude, latitude] */
  position: [number, number]
  /** Degrees anticlockwise from east on a north-up map */
  angle: number
}

interface PlaceFeature {
  id?: string | number
  properties?: {
    name?: string
    kind?: string
    rank?: number
    label?: [number, number]
    angle?: number
  }
}

/** The labelled places of a `places.json` FeatureCollection. */
export function parsePlaces(json: unknown): Place[] {
  const features = (json as { features?: PlaceFeature[] } | null)?.features
  if (!Array.isArray(features)) return []
  return features.flatMap((feature) => {
    const { name, kind, rank, label, angle = 0 } = feature.properties ?? {}
    if (!name || !kind || !rank || !Array.isArray(label)) return []
    return [
      {
        id: String(feature.id ?? name),
        name,
        kind: kind as PlaceKind,
        rank,
        position: [label[0], label[1]] as [number, number],
        angle,
      },
    ]
  })
}

// ── when a label shows ──────────────────────────────────────────────────────

/**
 * The deck.gl zoom at which each rank starts to appear (index = rank). The
 * maps open at zoom 7 or 8, where rank 1 alone is a handful of names.
 */
export const RANK_MIN_ZOOM = [Infinity, -Infinity, 7.6, 9, 10.3, 11.6]
/** A rank fades in over this many zoom levels */
const FADE_ZOOMS = 0.5
/**
 * Land names are for finding your bearings on the regional map. Closer in
 * they would label one arbitrary spot of a city, so they fade out.
 */
const LAND_MAX_ZOOM = 11

const isLand = (place: Pick<Place, "kind">) =>
  place.kind === "land" || place.kind === "city"

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** 0 (not drawn) to 1: how strongly a place's label shows at a zoom. */
export function labelOpacity(
  place: Pick<Place, "kind" | "rank">,
  zoom: number
): number {
  const min = RANK_MIN_ZOOM[place.rank] ?? Infinity
  const fadeIn = min === -Infinity ? 1 : clamp01((zoom - min) / FADE_ZOOMS)
  const fadeOut = isLand(place)
    ? clamp01((LAND_MAX_ZOOM + FADE_ZOOMS - zoom) / FADE_ZOOMS)
    : 1
  return fadeIn * fadeOut
}

// ── lettering ───────────────────────────────────────────────────────────────

export interface LabelStyle {
  /** Font size in pixels */
  size: number
  upperCase: boolean
  /** Hair spaces between letters: the wide setting of an atlas's big names */
  tracking: number
}

export function labelStyle(place: Pick<Place, "kind" | "rank">): LabelStyle {
  if (place.kind === "ocean") return { size: 18, upperCase: true, tracking: 5 }
  if (place.kind === "land") return { size: 11.5, upperCase: true, tracking: 3 }
  if (place.kind === "city") return { size: 12.5, upperCase: false, tracking: 0 }
  switch (place.rank) {
    case 1:
      return { size: 16.5, upperCase: false, tracking: 2 }
    case 2:
      return { size: 14.5, upperCase: false, tracking: 1 }
    case 3:
      return { size: 13.5, upperCase: false, tracking: 1 }
    default:
      return { size: 13, upperCase: false, tracking: 0 }
  }
}

// U+200A. The text layer has no letter-spacing, so the spacing is typed
const HAIR_SPACE = "\u200a"

/** A place's name as it is set on the map: cased and letter-spaced. */
export function labelText(place: Pick<Place, "name" | "kind" | "rank">): string {
  const { upperCase, tracking } = labelStyle(place)
  const name = upperCase ? place.name.toUpperCase() : place.name
  if (tracking === 0) return name
  const gap = HAIR_SPACE.repeat(tracking)
  // Words move apart with the letters, or a widely set name runs together
  return Array.from(name)
    .map((char) => (char === " " ? ` ${gap}` : char))
    .join(gap)
}

export const PLACE_FONT_FAMILY =
  'Georgia, "Iowan Old Style", "Palatino Linotype", "Book Antiqua", "Times New Roman", serif'
// The text layer puts this in front of the size and family of a canvas
// font, so it can carry the style too: water names are italic
const WATER_FONT_WEIGHT = "italic 400"
const LAND_FONT_WEIGHT = "400"

/** Width of one line of text in ems; rough, for where there is no canvas. */
function estimateWidthEm(text: string): number {
  let width = 0
  for (const char of text) {
    if (char === HAIR_SPACE) width += 0.1
    else if (char === " ") width += 0.25
    else if (/[A-Z]/.test(char)) width += 0.68
    else if (/[ijlft.,'’]/.test(char)) width += 0.3
    else if (/[mw]/.test(char)) width += 0.72
    else width += 0.47
  }
  return width
}

let canvas: CanvasRenderingContext2D | null | undefined
const measured = new Map<string, number>()

/** Width of a label's text in ems, in the font it is drawn with. */
export function labelWidthEm(text: string, land: boolean): number {
  if (canvas === undefined) {
    canvas =
      typeof document === "undefined"
        ? null
        : document.createElement("canvas").getContext("2d")
  }
  if (!canvas) return estimateWidthEm(text)
  const key = `${land}${text}`
  let width = measured.get(key)
  if (width === undefined) {
    canvas.font = `${land ? LAND_FONT_WEIGHT : WATER_FONT_WEIGHT} 100px ${PLACE_FONT_FAMILY}`
    width = canvas.measureText(text).width / 100
    measured.set(key, width)
  }
  return width
}

// ── which labels fit ────────────────────────────────────────────────────────

/** Clear space kept around a label, in pixels */
const LABEL_MARGIN_PX = 5
const LINE_HEIGHT_EM = 1.15

interface Box {
  x: number
  y: number
  halfWidth: number
  halfHeight: number
  cos: number
  sin: number
}

/** Web Mercator pixels at a zoom (512 px tiles, like deck.gl) */
const mercatorPx = ([lng, lat]: [number, number], zoom: number) => {
  const scale = 512 * 2 ** zoom
  return [
    ((lng + 180) / 360) * scale,
    ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * scale,
  ]
}

function labelBox(place: Place, zoom: number): Box {
  const { size } = labelStyle(place)
  const [x, y] = mercatorPx(place.position, zoom)
  const radians = (place.angle * Math.PI) / 180
  return {
    x,
    y,
    halfWidth:
      (labelWidthEm(labelText(place), isLand(place)) * size) / 2 + LABEL_MARGIN_PX,
    halfHeight: (LINE_HEIGHT_EM * size) / 2 + LABEL_MARGIN_PX,
    cos: Math.cos(radians),
    // screen y runs down, the angle is anticlockwise
    sin: -Math.sin(radians),
  }
}

/** Whether two rotated rectangles overlap (separating axis test). */
function boxesOverlap(a: Box, b: Box): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [ux, uy] of [
    [a.cos, a.sin],
    [-a.sin, a.cos],
    [b.cos, b.sin],
    [-b.sin, b.cos],
  ]) {
    const reach = (box: Box) =>
      box.halfWidth * Math.abs(ux * box.cos + uy * box.sin) +
      box.halfHeight * Math.abs(-ux * box.sin + uy * box.cos)
    if (Math.abs(dx * ux + dy * uy) > reach(a) + reach(b)) return false
  }
  return true
}

/** Whether two places' labels would touch at a zoom, both being shown. */
export const labelsOverlap = (a: Place, b: Place, zoom: number) =>
  boxesOverlap(labelBox(a, zoom), labelBox(b, zoom))

/**
 * The places labelled at a zoom: those whose rank shows there, less any that
 * would overlap a more important one (lower rank first, then the order of
 * the list). Labels spread apart as the map zooms in, so a selection made
 * at `zoom` has no overlaps at any zoom above it either.
 */
export function selectLabels(
  places: Place[],
  zoom: number,
  /** Up to which zoom the selection is used, when not just at `zoom` */
  untilZoom = zoom
): Place[] {
  const candidates = places
    .filter(
      (place) =>
        labelOpacity(place, zoom) > 0 || labelOpacity(place, untilZoom) > 0
    )
    .sort((a, b) => a.rank - b.rank)
  const kept: { place: Place; box: Box }[] = []
  for (const place of candidates) {
    const box = labelBox(place, zoom)
    if (!kept.some((other) => boxesOverlap(box, other.box)))
      kept.push({ place, box })
  }
  return kept.map(({ place }) => place)
}

/**
 * Labels lie flat, so a tilted map shows them foreshortened. They are set
 * larger to make up for part of it: the square root of the squash, which
 * keeps the letters' height most of the way without making them look wide.
 */
export const tiltScale = (pitch = 0) =>
  1 / Math.sqrt(Math.cos((Math.min(60, Math.max(0, pitch)) * Math.PI) / 180))

/**
 * The zoom to select labels for: larger letters need the room of a map
 * zoomed that much further out.
 */
export const effectiveZoom = (zoom: number, pitch = 0) =>
  zoom - Math.log2(tiltScale(pitch))

/** Zoom steps at which the selection is worked out again */
export const SELECTION_ZOOM_STEP = 0.1
export const selectionZoom = (zoom: number) =>
  Math.floor(zoom / SELECTION_ZOOM_STEP) * SELECTION_ZOOM_STEP

// ── colours ─────────────────────────────────────────────────────────────────

type RGB = [number, number, number]
type RGBA = [number, number, number, number]

export interface PlaceLabelColors {
  /** Water names: the water's own blue-grey, darker (light) or lighter (dark) */
  water: RGB
  /** Land names: a grey of the land */
  land: RGB
  /** Soft edge in the colour of what lies under the label */
  waterHalo: RGBA
  landHalo: RGBA
}

const LIGHT: PlaceLabelColors = {
  water: [70, 92, 108],
  land: [126, 126, 119],
  waterHalo: [186, 194, 197, 200],
  landHalo: [236, 237, 234, 200],
}

const DARK: PlaceLabelColors = {
  water: [112, 124, 138],
  land: [128, 128, 128],
  waterHalo: [34, 34, 34, 200],
  landHalo: [51, 51, 51, 200],
}

export const placeLabelColors = (isDark: boolean) => (isDark ? DARK : LIGHT)

// ── layers ──────────────────────────────────────────────────────────────────

// Labels are lettering on the map, not objects in the scene: land in front
// of a channel must not cut its name in half
const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const

// One glyph atlas for every label layer: the characters of every name,
// whichever are on screen
const characterSets = new WeakMap<Place[], string[]>()
function characterSet(places: Place[]): string[] {
  let set = characterSets.get(places)
  if (!set) {
    set = [...new Set(places.flatMap((place) => Array.from(labelText(place))))].sort()
    characterSets.set(places, set)
  }
  return set
}

const FONT_SETTINGS = {
  sdf: true,
  fontSize: 64,
  buffer: 12,
  radius: 16,
  cutoff: 0.22,
  smoothing: 0.15,
}
/** Of the SDF radius (16): a soft edge about a tenth of the letter height */
const HALO_WIDTH = 7

interface LabelGroup {
  key: string
  opacity: number
  data: Place[]
}

// The same selection must give the same arrays: a layer whose `data` is a
// new array lays all its text out again
const grouped = new WeakMap<Place[], Map<string, LabelGroup[]>>()

/**
 * Labels that are drawn alike, each group one layer: all the settled water
 * names, all the settled land names, and any rank that is part-way through
 * fading, on its own so that its layer's opacity can fade it.
 */
function groupLabels(selected: Place[], zoom: number): LabelGroup[] {
  const keyOf = (place: Place) => {
    const opacity = labelOpacity(place, zoom)
    return `${isLand(place) ? "land" : "water"}${opacity < 1 ? `-${place.rank}` : ""}`
  }
  // which ranks are fading decides the grouping
  const fading = [...new Set(selected.map(keyOf))].sort().join()
  let cache = grouped.get(selected)
  if (!cache) grouped.set(selected, (cache = new Map()))
  let groups = cache.get(fading)
  if (!groups) {
    const byKey = new Map<string, Place[]>()
    for (const place of selected) {
      const key = keyOf(place)
      byKey.set(key, [...(byKey.get(key) ?? []), place])
    }
    groups = [...byKey.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, data]) => ({ key, data, opacity: 1 }))
    cache.set(fading, groups)
  }
  return groups.map((group) => ({
    ...group,
    opacity: labelOpacity(group.data[0], zoom),
  }))
}

/** A turned map must not set a name upside down */
const readable = (angle: number, bearing: number) =>
  Math.cos(((angle + bearing) * Math.PI) / 180) < 0 ? angle + 180 : angle

export interface PlaceLabelOptions {
  /** Every labelled place (`parsePlaces`) */
  places: Place[]
  /** Those of them to draw now (`selectLabels`) */
  selected: Place[]
  isDark: boolean
  zoom: number
  bearing?: number
  pitch?: number
}

/**
 * The label layers: one for the water names and one for the land names,
 * plus one for a rank that is fading in or out, which fades as a whole
 * through its layer's opacity. Few layers, because each costs a little on
 * every frame; and no text is laid out again while the map zooms, except
 * when a rank starts or finishes its fade.
 */
export function placeLabelLayers({
  places,
  selected,
  isDark,
  zoom,
  bearing = 0,
  pitch = 0,
}: PlaceLabelOptions) {
  const colors = placeLabelColors(isDark)

  return groupLabels(selected, zoom).map(({ key, data, opacity }) => {
    const land = isLand(data[0])
    // Names lying one way flip together: one number says which are flipped
    const flipped = data.map((place) => readable(place.angle, bearing) !== place.angle)
    return new TextLayer<Place>({
      id: `place-labels-${key}`,
      data,
      opacity,
      getPosition: (place) => place.position,
      getText: labelText,
      getAngle: (place) => readable(place.angle, bearing),
      getSize: (place) => labelStyle(place).size,
      getColor: land ? colors.land : colors.water,
      outlineColor: land ? colors.landHalo : colors.waterHalo,
      outlineWidth: HALO_WIDTH,
      sizeUnits: "pixels",
      sizeScale: tiltScale(pitch),
      // Flat on the water, like the reticule's labels: lettering on a map
      billboard: false,
      fontFamily: PLACE_FONT_FAMILY,
      fontWeight: land ? LAND_FONT_WEIGHT : WATER_FONT_WEIGHT,
      fontSettings: FONT_SETTINGS,
      characterSet: characterSet(places),
      getTextAnchor: "middle",
      getAlignmentBaseline: "center",
      // Never in the way of hovering or clicking the data underneath
      pickable: false,
      parameters: ON_TOP,
      updateTriggers: {
        getAngle: flipped.join(),
        getColor: isDark,
      },
    })
  })
}
