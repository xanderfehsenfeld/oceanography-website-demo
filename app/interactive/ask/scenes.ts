import type { LinePoint } from "@/lib/ocean/draw-section"
import { regionAt } from "@/lib/places/regions"
import type { MapBounds } from "@/components/map/map-scale"

import type { OceanWaters, Water } from "./waters"

/** A river, by its mouth */
export type River = [name: string, lat: number, lng: number]

/** "Skagit River (north fork)" is the Skagit River */
export const plainName = (river: string) => river.replace(/ \(.*\)/, "")

/** "Duwamish River (Green River)": by either name */
export const namesOfRiver = (river: string) => {
  const other = /\(([^()]+ River)\)/.exec(river)?.[1]
  return other ? [plainName(river), other] : [plainName(river)]
}

/** A mouth is put on the map by hand: the water it is in may be this far off,
 * in the region grid's cells of about 100 m */
const MOUTH_CELLS = 30

/** The water that a river flows into */
export const waterAtMouth = ([, lat, lng]: River, { grid }: OceanWaters) =>
  regionAt(grid, lng, lat, MOUTH_CELLS)

/** What the map shows for a phrase of an answer (backend/world/ask/scenes.py) */
export interface Scene {
  /** Unlike any other scene's on the page */
  key: string
  /** Its number in the answer: the phrase links to #1, #2… */
  id: number
  layer:
    | "temp"
    | "salt"
    | "oxygen"
    | "phytoplankton"
    | "NO3"
    | "PH"
    | "ARAG"
    | "tide"
    | "depth"
    | "drifters"
    | "arriving"
    | "drifter"
    | "plumes"
    | "samples"
    | "sample"
    | "place"
    | "grid"
    | "section"
  /** The water's name, or the names of several */
  water: string
  /** The waters' ids; none for the whole map */
  waters: string[]
  level?: string
  /** Of a question that is not answered yet */
  isAsked?: boolean
  /** Of a question: its answer is likely to need the map tilted */
  isTilted?: boolean
  /** Of a question: where to look is only known with its answer, so the camera
   * waits for that */
  isWaiting?: boolean
  /** The hours to play, ISO times */
  from?: string
  to?: string
  /** For the depth: where the sea is deepest there, and how deep, m */
  deepest?: [lat: number, lng: number, metres: number]
  /** For plumes: whose it is, and the salinity along its edge */
  river?: string
  edge?: number
  /** The mouths of rivers to name, where fresh water is the subject */
  rivers?: River[]
  /** The sea level there (or `where`) over the forecast, hourly from `start` */
  tide?: { where: string; start: string; metres: (number | null)[] }
  /** For single drifters: where each is at `hours` from the start, and how far
   * it goes, along its path and as the crow flies */
  paths?: [lng: number, lat: number][][]
  hours?: number[]
  km?: [path: number, straight: number][]
  /** For drifters: only those that are in this water at the end of the hours */
  into?: { water: string; waters: string[] }
  /** For samples: where they were taken, as latitude and longitude */
  points?: [number, number][]
  /** How deep the bottles of each of the points were, m, shallowest first */
  depths?: number[][]
  casts?: number
  /** For the model's grid: how many cells are in the water, and from how small
   * to how large, m across; null when there are none */
  cells?: { count: number; across: [number, number] | null }
  sample?: Sample
  /** For a cross-section: what it is of, its line, and what the ends of that
   * are called */
  variable?: string
  line?: LinePoint[]
  ends?: [string, string]
}

/** One real sample, bottle by bottle, and the model at the same place and day */
export interface Sample {
  /** YYYY-MM-DD */
  day: string
  station: string | null
  by: string
  variable: keyof typeof SAMPLED
  /** Metres, shallowest first */
  depths: number[]
  measured: number[]
  model: (number | null)[]
  /** How near the model is: "close", "somewhat off" or "far off" */
  was: string
}

/** The tide of a scene in another water, the same hours of it; null when it is
 * that water's already, everyone's, or not about the tide. */
export const tideIn = (scene: Scene, { id, name }: Water): Scene | null =>
  scene.layer === "tide" && scene.waters.length && !scene.waters.includes(id)
    ? {
        key: `tide-${id}`,
        id: 0,
        layer: "tide",
        water: name,
        waters: [id],
        from: scene.from,
        to: scene.to,
      }
    : null

/** What bottles are tested for (backend/world/ask/samples.py) */
export const SAMPLED = {
  temp: { label: "Temperature", units: "°C", digits: 1 },
  salt: { label: "Salinity", units: "g/kg", digits: 1 },
  oxygen: { label: "Dissolved oxygen", units: "mmol/m³", digits: 0 },
  NO3: { label: "Nitrate", units: "mmol/m³", digits: 1 },
  DIC: { label: "Inorganic carbon", units: "mmol/m³", digits: 0 },
  alkalinity: { label: "Total alkalinity", units: "mmol/m³", digits: 0 },
}

/** The answer's text with its phrases as plain words */
export const withoutLinks = (text: string) =>
  text.replace(/\[([^[\]\n]+)\]\(#\d+\)/g, "$1")

export type Span =
  | { kind: "text" | "strong"; text: string }
  | { kind: "scene"; text: string; id: number }

export interface Block {
  kind: "paragraph" | "item"
  spans: Span[]
}

const INLINE = /\[([^[\]\n]+)\]\(#(\d+)\)|\*\*(.+?)\*\*/g

/** The little Markdown that answers are written in: paragraphs, lists, bold */
export function parseAnswer(text: string): Block[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const item = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line)
      // It is asked for none, but a heading would be a line in bold
      const heading = /^#+\s+(.*)$/.exec(line)
      const spans: Span[] = []
      if (heading)
        spans.push({ kind: "strong", text: heading[1].replaceAll("**", "") })
      else {
        const inside = item ? item[1] : line
        let end = 0
        for (const match of inside.matchAll(INLINE)) {
          if (match.index > end)
            spans.push({ kind: "text", text: inside.slice(end, match.index) })
          spans.push(
            match[2]
              ? {
                  kind: "scene",
                  // A phrase can be bold itself
                  text: match[1].replaceAll("**", ""),
                  id: Number(match[2]),
                }
              : { kind: "strong", text: withoutLinks(match[3]) }
          )
          end = match.index + match[0].length
        }
        if (end < inside.length)
          spans.push({ kind: "text", text: inside.slice(end) })
      }
      return { kind: item ? "item" : "paragraph", spans }
    })
}

/** The first `length` characters, without the beginning of a link or of bold */
export function upTo(text: string, length: number): string {
  if (length >= text.length) return text
  const cut = text.slice(0, length)
  const link = cut.lastIndexOf("[")
  if (link >= 0 && !/^\[[^[\]\n]*\]\([^)]*\)/.test(cut.slice(link)))
    return cut.slice(0, link)
  const bold = cut.lastIndexOf("**")
  if (bold >= 0 && cut.split("**").length % 2 === 0) return cut.slice(0, bold)
  // One star of the two that begin bold, not the end of two that close it
  return /(^|[^*])\*$/.test(cut) ? cut.slice(0, -1) : cut
}

/** The rectangle that holds some waters, or null for none */
export function boundsOf(
  waters: OceanWaters,
  ids: readonly string[]
): MapBounds | null {
  const wanted = new Set(ids)
  const bounds = {
    west: Infinity,
    south: Infinity,
    east: -Infinity,
    north: -Infinity,
  }
  for (const { water, polygon } of waters.shapes)
    if (wanted.has(water.id))
      for (const [lng, lat] of polygon[0]) grow(bounds, lng, lat)
  return bounds.west < bounds.east ? bounds : null
}

export function grow(bounds: MapBounds, lng: number, lat: number) {
  bounds.west = Math.min(bounds.west, lng)
  bounds.east = Math.max(bounds.east, lng)
  bounds.south = Math.min(bounds.south, lat)
  bounds.north = Math.max(bounds.north, lat)
}

export const KM_PER_DEGREE = 111.2
/** Smaller than this there is too little round a water to know it by */
const MIN_RADIUS_KM = 4
/** Larger than this an area is seen flat: a tilted sea is mostly horizon */
const TILTED_KM = 60
/** The map's own (DEFAULT_3D_PITCH), so that no scene is a few degrees off
 * another */
const PITCH = 45

export interface Circle {
  lat: number
  lng: number
  km: number
}

/** The circle that takes in a rectangle, with some room */
export function circleRound({ west, south, east, north }: MapBounds): Circle {
  const lat = (south + north) / 2
  const across = (east - west) * KM_PER_DEGREE * Math.cos((lat * Math.PI) / 180)
  const along = (north - south) * KM_PER_DEGREE
  return {
    lat,
    lng: (west + east) / 2,
    km: Math.max(MIN_RADIUS_KM, Math.max(across, along) * 0.58),
  }
}

/** From Oregon to the north of Vancouver Island, as the model has it */
export const WHOLE_REGION: Circle = { lat: 47.7, lng: -124.6, km: 330 }
/**
 * Where a small map looks for all of it: it cannot zoom out as far, and would
 * be mostly the open Pacific. From the outer coast to the end of the Sound.
 */
export const INLAND_REGION: Circle = { lat: 48, lng: -123.5, km: 330 }

/** The rectangle round a circle */
export function boundsRound({ lat, lng, km }: Circle): MapBounds {
  const dLat = km / KM_PER_DEGREE
  const dLng = dLat / Math.cos((lat * Math.PI) / 180)
  return {
    west: lng - dLng,
    east: lng + dLng,
    south: lat - dLat,
    north: lat + dLat,
  }
}

/** How much nearer the camera goes than where the whole circle is seen: what is
 * looked at seldom fills it */
const NEARER = 1.3

/** What the camera fits to look at a circle */
export const viewRound = (circle: Circle): MapBounds =>
  boundsRound({ ...circle, km: circle.km / NEARER })

/** An answer may go this much further out than what the camera went to… */
const FURTHER = 1.5
/** …or be this small a part of it, and still be seen well enough */
const SMALLEST_PART = 1 / 8

/**
 * Whether a circle can be seen from where the camera went for another. Its
 * middle must be on the map: else most of it is not, however large that is.
 */
export function isInView(circle: Circle, seen: Circle) {
  const north = (circle.lat - seen.lat) * KM_PER_DEGREE
  const east =
    (circle.lng - seen.lng) *
    KM_PER_DEGREE *
    Math.cos((seen.lat * Math.PI) / 180)
  return (
    Math.max(Math.abs(north), Math.abs(east)) <= seen.km / NEARER &&
    Math.hypot(north, east) + circle.km <= seen.km * FURTHER &&
    circle.km >= seen.km * SMALLEST_PART
  )
}

export const pitchFor = ({ km }: Circle) => (km <= TILTED_KM ? PITCH : 0)

/** As the assistant has them: `GROUPS` in backend/world/ask/waters.py */
const SAN_JUANS = [
  "Haro Strait",
  "Rosario Strait",
  "San Juan Channel",
  "President Channel",
  "Spieden Channel",
  "Upright Channel",
  "Lopez Sound",
]

/** What people call several waters, or one of another name, by their names */
const ALSO_CALLED: Record<string, string[]> = {
  "salish sea": [
    "Strait of Georgia",
    "Strait of Juan de Fuca",
    "Haro Strait",
    "Rosario Strait",
    "San Juan Channel",
    "Puget Sound",
  ],
  "san juan islands": SAN_JUANS,
  "san juans": SAN_JUANS,
  "washington coast": ["Washington shelf"],
  "oregon coast": ["Oregon shelf"],
}

/**
 * Waters that share a name are told apart in theirs: "Hale Passage near Carr
 * Inlet" (scripts/places/own-names.ts)
 */
const APART = " near "

/** Every name a question can use, longest first, and the waters it means */
export function namesOf({ grid, byId }: OceanWaters): [string, string[]][] {
  const names = new Map<string, string[]>()
  const add = (name: string, id: string) =>
    names.set(name.toLowerCase(), [
      ...(names.get(name.toLowerCase()) ?? []),
      id,
    ])
  for (const { id, basin } of grid.regions)
    if (basin && byId.has(id)) {
      add(basin, id)
      add("Puget Sound", id)
    }
  const basins = new Set(names.keys())
  for (const { name, id } of byId.values()) {
    if (!basins.has(name.toLowerCase())) add(name, id)
    // Without what tells them apart: all that share it
    const [shared, apart] = name.split(APART)
    if (apart) add(shared, id)
  }
  for (const [name, others] of Object.entries(ALSO_CALLED)) {
    const ids = others.flatMap((other) => names.get(other.toLowerCase()) ?? [])
    if (ids.length && !names.has(name)) names.set(name, ids)
  }
  return [...names].sort(([a], [b]) => b.length - a.length)
}

/** "here", "this bay": the water picked on the map */
export const meansThePick = (question: string) =>
  /\bhere\b|\bth(is|ese) (water|bay|area|place|spot|region|inlet|canal|strait|sound)s?\b/i.test(
    question
  )

/** Its answer is likely about the sea's height or what is below the surface,
 * which are seen on a tilted map */
export const wantsTilt = (question: string) =>
  /\b(tid(e|es|al)|sea ?levels?|(high|low) water|bottom|sea ?floor|deep(er|est)?|depths?|samples?)\b/i.test(
    question
  )

/** Its answer is likely drifters, which leave the water that is named */
export const wantsDrifters = (question: string) =>
  /\bdrift|\bwhere\b.*\b(go|goes|going|end up|ends up|carried)\b/i.test(
    question
  )

/** Its answer is a cross-section, as `ASKED` in backend/world/ask/lines.py */
export const wantsSection = (question: string) =>
  /\bcross[ -]?sections?\b|\b(slice|cut) (through|across|along)\b|\btransects?\b|\bfrom the side\b|\bwater column\b|\blayer(s|ed|ing)?\b|\bstratifi\w+|\bwell[ -]mixed\b|\b(thermo|halo|pycno)clines?\b|\b(with|by|over|at (each|every|all|different)) depths?\b|\bhow (deep|far down) (does|do|is|are) the (\w+ ){0,3}?(fresh|warm|cold|salt|oxygen|bloom|plankton|plume|corrosive|layer)/i.test(
    question
  )

/** Which of the waters a name can mean: the one picked, if several share it */
export const meantBy = (
  name: string,
  ids: string[],
  { byId }: OceanWaters,
  picked?: string
) => {
  const own = picked && byId.get(picked)?.name.toLowerCase()
  return own?.startsWith(name.toLowerCase() + APART) ? [picked!] : ids
}

const LETTER = /[\p{L}\d]/u

/** Whether a text has a name as whole words; both in lower case */
const hasName = (text: string, name: string) => {
  const at = text.indexOf(name)
  return (
    at >= 0 &&
    !LETTER.test(text[at - 1] ?? " ") &&
    !LETTER.test(text[at + name.length] ?? " ")
  )
}

/**
 * The names in a question and the waters each one means: the longest names,
 * and none inside another ("Port Madison Bay", not "Port Madison" too).
 */
function namesIn(question: string, waters: OceanWaters, picked?: string) {
  let rest = question.toLowerCase()
  const found: { name: string; ids: string[]; isLand: boolean }[] = []
  // A place on land means the waters round it, if no water has its name
  const lands = waters.lands
    .filter(({ quiet }) => !quiet)
    .map(({ name, waters: ids }): [string, string[]] => [
      name.toLowerCase(),
      ids.filter((id) => waters.byId.has(id)),
    ])
    .sort(([a], [b]) => b.length - a.length)
  const names = namesOf(waters)
  for (const [i, [name, ids]] of [...names, ...lands].entries()) {
    if (!hasName(rest, name)) continue
    found.push({
      name,
      ids: meantBy(name, ids, waters, picked),
      isLand: i >= names.length,
    })
    rest = rest.replaceAll(name, " ".repeat(name.length))
  }
  return found
}

/** The waters a question names, to look there while it is being answered */
export const watersNamedIn = (
  question: string,
  waters: OceanWaters,
  /** The id of the one picked on the map */
  picked?: string
): string[] => namesIn(question, waters, picked).flatMap(({ ids }) => ids)

/** About all of the waters, or others than the one picked. Not "where is it
 * warmest?" or "which bays does it reach?", which can be about the one picked */
const ABOUT_ALL = [
  /^(?!.*\bits?\b).*\b(which|what|all( of)?( the)?) (waters|bays|inlets|straits|channels|basins)\b/i,
  /\bother (waters?|bays?|inlets?|straits?|channels?|basins?|areas?|regions?|places?)\b/i,
  /\b(everywhere|elsewhere|(some|any)where else|(whole|entire) (region|coast|map|model))\b/i,
]

/**
 * Whether a question is clearly not about the water picked on the map: it
 * names another, a region that the one picked is only a part of, a river that
 * does not flow into it, or asks about all of them.
 */
export function isAboutAnother(
  question: string,
  waters: OceanWaters,
  picked: string,
  rivers: readonly River[] = []
): boolean {
  if (meansThePick(question)) return false
  const own = waters.byId.get(picked)?.name.toLowerCase()
  const named = namesIn(question, waters, picked)
  if (named.length)
    return !named.some(
      ({ name, ids, isLand }) =>
        // A town's waters are named to look near it, so any of them is meant
        ids.includes(picked) && (isLand || ids.length === 1 || name === own)
    )
  const text = question.toLowerCase()
  const mouths = rivers.filter(([river]) =>
    namesOfRiver(river).some((name) => hasName(text, name.toLowerCase()))
  )
  if (mouths.length)
    return !mouths.some((river) => waterAtMouth(river, waters)?.id === picked)
  return ABOUT_ALL.some((asked) => asked.test(question))
}
