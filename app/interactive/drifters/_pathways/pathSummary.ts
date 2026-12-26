/**
 * Where a group of drifters goes, in words: "Beginning in Elliott Bay, the
 * drifters first float south to East Passage after several hours. About a
 * day later, they return to Elliott Bay." Then how fast and how far.
 *
 * Two steps. `traceRoutes` reads each drifter's track against the named
 * waters (see lib/places/regions.ts) and keeps where it began, each water it
 * came to, and where it ended. `summarizeRoutes` counts those over the
 * drifters and writes the sentences. Nothing is random or learned: the same
 * drifters always give the same words.
 */

import {
  latToCell,
  lngToCell,
  regionAt,
  type RegionGrid,
  type WaterRegion,
} from "@/lib/places/regions"
import { shownUnit, type UnitSystem } from "@/lib/units"
import { positionIndex, type TrackBuffer } from "@/app/interactive/trackBuffer"

/** A drifter in a water: when it came to it, and where */
export interface Visit {
  /** The region's id; "" for water without a name */
  id: string
  name: string
  /** Hours into the drift */
  at: number
  lng: number
  lat: number
}

/** One drifter's way through the named waters */
export interface Route {
  /** Each water in the order it was first come to; the first is the start */
  visits: Visit[]
  /** Where the drifter was at the end, and when it last came to that water */
  end: Visit
  /** How long it drifted, and how far it went with every turn counted */
  hours: number
  km: number
}

/** What water without a name is called */
export const OPEN_WATER = "open water"

/** Each track is read at about this many places */
const MAX_SAMPLES = 300

/**
 * Hours in a water for it to count as visited. A strait is crossed quickly
 * and is still part of the way; a bay beside the way is only a place the
 * drifter went to if it lingered there.
 */
const MIN_HOURS_THROUGH = 0.25
const MIN_HOURS_BESIDE = 2
const THROUGH =
  /\b(Pass|Passage|Narrows|Straits?|Channel|Canal|Reach|Inlet|Sound)\b/
const minHours = (name: string) =>
  THROUGH.test(name) ? MIN_HOURS_THROUGH : MIN_HOURS_BESIDE

// A drifter is in the same few cells for many frames, and the next drifters
// pointed at are in the cells of the last ones
const cellCaches = new WeakMap<RegionGrid, Map<number, WaterRegion | null>>()

function cachedRegionAt(grid: RegionGrid, lng: number, lat: number) {
  let cache = cellCaches.get(grid)
  if (!cache) cellCaches.set(grid, (cache = new Map()))
  const col = Math.floor(lngToCell(lng)) - grid.col0
  const row = Math.floor(latToCell(lat)) - grid.row0
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return null
  const key = row * grid.cols + col
  let region = cache.get(key)
  if (region === undefined) {
    // The cell itself is one row to read; only off it are the rows round it
    region = regionAt(grid, lng, lat, 0) ?? regionAt(grid, lng, lat)
    cache.set(key, region)
  }
  return region
}

/**
 * The routes of the drifters `ids` from `startFrame` to `endFrame`. Water
 * without a name counts only where a drifter begins or ends: between two
 * named waters it is a gap in the names, not a place. Nor do waters count
 * that a drifter only brushed (see `minHours`).
 */
export function traceRoutes(
  grid: RegionGrid,
  tracks: TrackBuffer,
  ids: number[],
  startFrame: number,
  endFrame: number,
  hoursPerFrame: number
): Route[] {
  const frames = Math.max(endFrame - startFrame, 0)
  const step = Math.max(1, Math.ceil(frames / MAX_SAMPLES))
  return ids.flatMap((drifter) => {
    const visits: Visit[] = []
    const samples = new Map<string, number>()
    let end: Visit | null = null
    let hours = 0
    let km = 0
    // The water it was last in with a name, and since when
    let named = { id: "", since: 0 }
    const read = (frame: number) => {
      const i = positionIndex(tracks, drifter, frame)
      const lng = tracks.positions[i]
      const lat = tracks.positions[i + 1]
      // A track that has ended holds NaN
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return
      const region = cachedRegionAt(grid, lng, lat)
      hours = (frame - startFrame) * hoursPerFrame
      if (end) km += distanceKm(end, { lng, lat })
      const id = region?.id ?? ""
      // A gap in the names does not end a stay
      if (id && id !== named.id) named = { id, since: hours }
      const since = id ? named.since : end?.id === "" ? end.at : hours
      end = { id, name: region?.name ?? OPEN_WATER, at: since, lng, lat }
      const seen = samples.get(end.id) ?? 0
      samples.set(end.id, seen + 1)
      if (!seen && (region || !visits.length))
        visits.push({ ...end, at: hours })
    }
    for (let frame = startFrame; frame < endFrame; frame += step) read(frame)
    // The last frame always: it is where the drifter ends
    read(endFrame)
    const stops = visits.filter(
      ({ id, name }, i) =>
        i === 0 || samples.get(id)! * step * hoursPerFrame >= minHours(name)
    )
    return end ? [{ visits: stops, end, hours, km }] : []
  })
}

// ── the sentence ────────────────────────────────────────────────────────────

export interface PathSummary {
  text: string
  /** The names of waters in `text`, for setting them apart */
  places: string[]
}

/** A start is named when this share of the drifters begin there */
const START_SHARE = 0.25
/** An end is named when this share of the drifters end there */
const END_SHARE = 0.15
/** A water on the way is named when more than this share come to it */
const WAY_SHARE = 0.5
const MAX_STARTS = 2
const MAX_ENDS = 3
const MAX_WAYS = 6
/** Waters named on the way to one of several ends */
const MAX_BRANCH_WAYS = 2
/** Waters that this share of the drifters come to get a mention at the end */
const ASIDE_SHARE = 0.2
const MAX_ASIDES = 3
/** Legs told in one sentence */
const LEGS_PER_SENTENCE = 3
/** Shares of fewer drifters than this are given as "2 of 5" */
const MIN_FOR_PERCENT = 20
/** Shorter moves than this have no direction to speak of, km */
const MIN_HEADING_KM = 1

interface Point {
  lng: number
  lat: number
}

const mean = (points: Point[]): Point => ({
  lng: points.reduce((sum, p) => sum + p.lng, 0) / points.length,
  lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
})

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

const WINDS = [
  "north",
  "northeast",
  "east",
  "southeast",
  "south",
  "southwest",
  "west",
  "northwest",
]

function offsetKm(from: Point, to: Point) {
  const north = (to.lat - from.lat) * 111.2
  const east =
    (to.lng - from.lng) * 111.2 * Math.cos((from.lat * Math.PI) / 180)
  return { north, east }
}

function distanceKm(from: Point, to: Point) {
  const { north, east } = offsetKm(from, to)
  return Math.hypot(north, east)
}

/** "south", "northwest"…: the way from one point to another, if any */
export function heading(from: Point, to: Point): string | null {
  const { north, east } = offsetKm(from, to)
  if (Math.hypot(north, east) < MIN_HEADING_KM) return null
  const bearing = (Math.atan2(east, north) * 180) / Math.PI
  return WINDS[((Math.round(bearing / 45) % 8) + 8) % 8]
}

/** Upper limits, hours, and what a time up to there is called */
const SPANS: [number, string][] = [
  [2.5, "an hour or two"],
  [5, "a few hours"],
  [10, "several hours"],
  [15, "about half a day"],
  [20, "most of a day"],
  [30, "about a day"],
  [42, "about a day and a half"],
  [54, "about two days"],
  [66, "about two and a half days"],
  [78, "about three days"],
]

/** A time in words: "several hours". Null when under an hour. */
export function span(hours: number): string | null {
  if (!(hours >= 1)) return null
  return (
    SPANS.find(([limit]) => hours < limit)?.[1] ??
    `about ${Math.round(hours / 24)} days`
  )
}

const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1)

/** "14 miles", "1 mile", "0.4 miles", "23 km" */
function distance(km: number, system: UnitSystem) {
  const value = shownUnit("km", system).toShown(km)
  const text = value < 0.95 ? value.toFixed(1) : String(Math.round(value))
  if (system === "metric") return `${text} km`
  return `${text} ${text === "1" ? "mile" : "miles"}`
}

/** "about 1.2 mph", "about 56 cm/s" */
function speedInWords(kmh: number, system: UnitSystem) {
  if (system === "metric") return `about ${Math.round(kmh / 0.036)} cm/s`
  // An hour, so a speed is converted as the distance is
  const mph = shownUnit("km", system).toShown(kmh)
  return `${mph < 0.095 ? "under 0.1" : `about ${mph.toFixed(1)}`} mph`
}

/** Ending nearer than this to the start is ending there */
const BARELY_KM = 0.16

/** How fast the drifters go, how far, and how far that gets them */
function pace(routes: Route[], system: UnitSystem): string {
  const average = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length
  const moving = routes.filter((route) => route.hours > 0)
  if (!moving.length) return ""
  const kmh = average(moving.map((route) => route.km / route.hours))
  const km = average(moving.map((route) => route.km))
  const net = average(
    moving.map((route) => distanceKm(route.visits[0], route.end))
  )
  const [they, move, end] =
    routes.length === 1 ? ["it", "moves", "ends"] : ["they", "move", "end"]
  const speed = speedInWords(kmh, system)
  // Mostly back and forth: the speed alone would mislead
  const gets = net < km / 3 ? `yet ${end} only` : `and ${end}`
  const where =
    net < BARELY_KM
      ? `and ${end} where ${they} began`
      : `${gets} ${distance(net, system)} from where ${they} began`
  return ` On average ${they} ${move} at ${speed}, covering ${distance(km, system)}, ${where}.`
}

/** "A", "A and B", "A, B and C" */
const list = (items: string[], last = "and") =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`

/** "The Narrows" and "Strait of Georgia" take "the" in a sentence */
const bareName = (name: string) => name.replace(/^The /, "")
const inText = (name: string) =>
  /^(The|Straits?) /.test(name) ? `the ${bareName(name)}` : name

interface Tally {
  id: string
  name: string
  count: number
  points: Point[]
  times: number[]
}

/** When a drifter first came to a water, if it did */
const arrival = (route: Route, id: string) =>
  route.visits.find((visit) => visit.id === id)?.at

/** Counts `visits` by water, the most drifters first. */
function tally(visits: Visit[]): Tally[] {
  const byId = new Map<string, Tally>()
  for (const { id, name, at, lng, lat } of visits) {
    let entry = byId.get(id)
    if (!entry)
      byId.set(id, (entry = { id, name, count: 0, points: [], times: [] }))
    entry.count++
    entry.points.push({ lng, lat })
    entry.times.push(at)
  }
  // Equal counts by name, so that the words do not depend on drifter order
  return [...byId.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  )
}

/**
 * Some drifters' routes in words: where they begin, the waters most of them
 * pass through and when, where they end, which may be several places, and
 * how fast they go.
 * Null when there are no routes.
 */
export function summarizeRoutes(
  routes: Route[],
  system: UnitSystem
): PathSummary | null {
  routes = routes.filter((route) => route.visits.length)
  const total = routes.length
  if (!total) return null

  const places = new Set<string>()
  const say = ({ id, name }: { id: string; name: string }) => {
    if (id) places.add(bareName(name))
    return inText(name)
  }
  // Of a handful of drifters, a percentage says more than is known
  const shareOf = (count: number) =>
    total < MIN_FOR_PERCENT
      ? `(${count} of ${total})`
      : `(${Math.round((count / total) * 100)}%)`
  const drifters = total === 1 ? "the drifter" : "the drifters"
  /** A verb for all the drifters, of which there may be one */
  const verb = (plural: string) => (total === 1 ? `${plural}s` : plural)

  // ── the beginning ──
  const startTally = tally(routes.map((route) => route.visits[0]))
  const starts = startTally
    .filter((s, i) => i === 0 || s.count / total >= START_SHARE)
    .slice(0, MAX_STARTS)
  const startIds = new Set(starts.map((s) => s.id))
  const startPoint = mean(routes.map((route) => route.visits[0]))
  const opening = `Beginning in ${list(starts.map(say))}, `

  // ── the ends ──
  const endTally = tally(routes.map((route) => route.end))
  const ends = endTally
    .filter((e, i) => i === 0 || e.count / total >= END_SHARE)
    .slice(0, MAX_ENDS)
  const isOneEnd = ends.length === 1
  /** How the drifters that end in a water came to be there */
  const fate = (id: string) => {
    const there = routes.filter((route) => route.end.id === id)
    const began = there.filter((route) => route.visits[0].id === id)
    const stayed = began.filter((route) => route.visits.length === 1).length
    const returned = began.length - stayed
    const arrived = there.length - began.length
    if (stayed >= returned && stayed >= arrived) return "stayed"
    return returned >= arrived ? "returned" : "arrived"
  }

  // ── on the way ──
  // Waters a drifter came to and left again. With one end, that end is not
  // on the way to itself: drifters go in and out of it with the tide.
  const passed = (skip: (id: string) => boolean) =>
    tally(
      routes.flatMap((route) =>
        route.visits
          .slice(1)
          .filter((visit) => visit.id !== route.end.id && !skip(visit.id))
      )
    )
  const isOffTheWay = (id: string) =>
    startIds.has(id) || (isOneEnd && id === ends[0].id)
  /** The share of the drifters that come to a water, to stay or to go on */
  const visited = (id: string) =>
    routes.filter((route) => route.visits.some((visit) => visit.id === id))
      .length / total
  // "From there" is false of drifters that never left the start
  const someStay =
    !isOneEnd &&
    ends.some(({ id }) => startIds.has(id) && fate(id) === "stayed")
  let ways = someStay
    ? []
    : passed(isOffTheWay)
        .filter((way) => visited(way.id) > WAY_SHARE)
        .slice(0, MAX_WAYS)
  // Drifters that come back went somewhere: the water most of them went to
  if (
    !ways.length &&
    isOneEnd &&
    startIds.has(ends[0].id) &&
    fate(ends[0].id) === "returned"
  )
    ways = passed((id) => startIds.has(id)).slice(0, 1)
  const inOrder = (a: Tally, b: Tally) => median(a.times) - median(b.times)
  ways.sort(inOrder)
  const wayIds = new Set(ways.map((way) => way.id))

  // ── the words ──
  const lastWay = ways.at(-1)
  /**
   * The time drifters typically take from one water on the way (or, without
   * one, from the start) to where `reached` says.
   */
  const timeFrom = (
    way: Tally | undefined,
    group: Route[],
    reached: (route: Route) => number | undefined
  ) => {
    const gaps = group.flatMap((route) => {
      const left = way ? arrival(route, way.id) : 0
      const at = reached(route)
      return left === undefined || at === undefined ? [] : [at - left]
    })
    return gaps.length ? span(median(gaps)) : null
  }

  /**
   * When a drifter came to the water it ends in: the first time, though the
   * tide may take it out and back, unless that was before the last way.
   */
  const cameTo = (route: Route) => {
    const first = arrival(route, route.end.id) ?? route.end.at
    const left = lastWay ? (arrival(route, lastWay.id) ?? 0) : 0
    return first >= left ? first : route.end.at
  }

  let from = startPoint
  const leg = (to: Tally, how: string) => {
    const point = mean(to.points)
    const wind = heading(from, point)
    from = point
    return `${how} ${wind ? `${wind} to` : "into"} ${say(to)}`
  }
  const they = total === 1 ? "it" : "they"

  /** The drifters a sentence is about, when it is true of this share */
  const whoFor = (share: number) =>
    share >= 0.9 ? drifters : share > 0.5 ? "most drifters" : "many drifters"
  const wayShare = Math.min(1, ...ways.map((way) => visited(way.id)))

  /** The waters on the way, a few to a sentence; no full stop at the end */
  const wayText = () => {
    const legs = ways.map((way, i) => {
      const time = timeFrom(ways[i - 1], routes, (route) =>
        arrival(route, way.id)
      )
      if (i === 0)
        return (
          leg(way, `first ${verb("float")}`) + (time ? ` after ${time}` : "")
        )
      const isFirst = i % LEGS_PER_SENTENCE === 0
      const how = isFirst ? (total === 1 ? "goes on" : "go on") : "then"
      return leg(way, how) + (time ? ` ${time} later` : "")
    })
    const sentences: string[] = []
    for (let i = 0; i < legs.length; i += LEGS_PER_SENTENCE)
      sentences.push(legs.slice(i, i + LEGS_PER_SENTENCE).join(", "))
    return `${opening}${whoFor(wayShare)} ${sentences.join(`. ${capitalized(they)} `)}`
  }

  /** The text with what is left to say: waters only some come to, the pace */
  const done = (text: string): PathSummary => {
    const isNamed = ({ name }: Tally) => places.has(bareName(name))
    const asides = tally(routes.flatMap((route) => route.visits.slice(1)))
      .filter((way) => !isNamed(way) && way.count / total >= ASIDE_SHARE)
      .slice(0, MAX_ASIDES)
      .sort(inOrder)
    const aside = asides.length
      ? ` Some also pass through ${list(asides.map(say))}.`
      : ""
    return { text: text + aside + pace(routes, system), places: [...places] }
  }

  // ── one end ──
  if (isOneEnd) {
    const [end] = ends
    const share = end.count / total
    const who = whoFor(share)
    const isBack = startIds.has(end.id)
    if (isBack && fate(end.id) === "stayed") {
      const isAll = routes.every((route) => route.visits.length === 1)
      return done(
        isAll
          ? `${opening}${drifters} ${verb("stay")} there the whole time.`
          : `${opening}${who} ${share >= 0.9 ? "mostly " : ""}${verb("stay")} there.`
      )
    }
    const there = routes.filter((route) => route.end.id === end.id)
    if (lastWay) {
      const time = timeFrom(lastWay, there, (route) => route.end.at)
      const text = wayText()
      const wind = heading(from, mean(end.points))
      const them =
        share >= 0.9 ? they : share > 0.5 ? "most of them" : "many of them"
      const arrive = isBack
        ? `${verb("return")} to ${say(end)}`
        : `${verb("end")} up in ${say(end)}${wind ? `, to the ${wind}` : ""}`
      const last = time ? `${time} later, ${them}` : them
      return done(`${text}. ${capitalized(last)} ${arrive}.`)
    }
    const time = timeFrom(undefined, there, cameTo)
    const after = time ? ` after ${time}` : ""
    // Two starts, and the drifters of one came to the other
    if (isBack)
      return done(`${opening}${who} ${verb("end")} up in ${say(end)}.`)
    return done(`${opening}${who} ${leg(end, verb("float"))}${after}.`)
  }

  // ── several ends ──
  // Two waters, and the drifters of each still in it
  if (ends.every(({ id }) => startIds.has(id) && fate(id) === "stayed")) {
    const share = ends.reduce((sum, end) => sum + end.count, 0) / total
    return done(`${opening}${whoFor(share)} stay where they began.`)
  }
  const lead = lastWay
    ? `${wayText()}. From there, `
    : `${opening}the drifters part ways: `
  const phrases = ends.map((end, i) => {
    const there = routes.filter((route) => route.end.id === end.id)
    const isReturn = startIds.has(end.id) || wayIds.has(end.id)
    const time = timeFrom(
      lastWay,
      there,
      isReturn ? (route) => route.end.at : cameTo
    )
    const after = time ? ` after ${time}` : ""
    /** Waters most of these drifters pass, that are not told of already */
    const via = () => {
      const branch = tally(
        there.flatMap((route) =>
          route.visits.filter(
            ({ id }) => id !== end.id && !startIds.has(id) && !wayIds.has(id)
          )
        )
      )
        .filter((way) => way.count / there.length > WAY_SHARE)
        .slice(0, MAX_BRANCH_WAYS)
        .sort(inOrder)
      return branch.length ? ` by way of ${list(branch.map(say))}` : ""
    }
    let action: string
    if (startIds.has(end.id) && fate(end.id) === "stayed")
      action = `stay in ${say(end)}`
    else if (startIds.has(end.id) && fate(end.id) === "returned")
      action = `return to ${say(end)}${via()}${after}`
    // Come to from elsewhere, and yet where others of them began
    else if (startIds.has(end.id))
      action = `end up in ${say(end)}${via()}${after}`
    else if (end.id === lastWay?.id) action = `remain in ${say(end)}`
    else if (wayIds.has(end.id))
      action = `return to ${say(end)}${via()}${after}`
    else {
      // Each end is told from the same place: the last water on the way
      const before = from
      action = `${leg(end, lastWay ? "continue" : "float")}${via()}${after}`
      from = before
    }
    const share = shareOf(end.count)
    if (i > 0) return `${action} ${share}`
    const half = total / 2
    const many =
      end.count > half ? "most" : end.count === half ? "half" : "some"
    return `${many} ${share} ${action}`
  })
  const [first, ...others] = phrases
  return done(`${lead}${first}, while others ${list(others, "or")}.`)
}
