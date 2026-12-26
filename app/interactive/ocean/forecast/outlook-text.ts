/**
 * The outlook's words: one short paragraph per variable, from the numbers
 * useOutlook computes. Templates, not a language model, so every number in
 * a sentence is one the page computed (see the README's note on language
 * models before swapping them).
 */

import type { OutlookClass, Ranked } from "@/lib/ocean/outlook"
import type { UnitSystem } from "@/lib/units"

import type { Outlook, OutlookItem } from "./useOutlook"
import { formatValue, variableById } from "./variables"

export type Tone = "typical" | "high" | "low" | "alert" | "neutral"

export interface Blurb {
  id: string
  title: string
  /** a word or two: "Typical", "Unusually warm" */
  status: string
  tone: Tone
  text: string
  /** for the range bar, when ranked */
  ranked?: { days: (Ranked | null)[]; focus: number }
}

export interface BlurbContext {
  /** the units values are written in */
  system: UnitSystem
  /** "the water on screen", "Pin 1" */
  where: string
  /** a day's name, by forecast day */
  dayName: (day: number) => string
  /** the forecast day that holds the present */
  focus: number
  /** "late December" */
  season: string
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/** Shorter names than the legend's, for the outlook's rows */
const TITLES: Record<string, string> = { oxygen: "Oxygen" }

/** "early", "mid-" or "late" and the month of a time (UTC) */
export function seasonOf(time: number): string {
  const d = new Date(time)
  const part =
    d.getUTCDate() <= 10 ? "early" : d.getUTCDate() <= 20 ? "mid-" : "late"
  return part === "mid-"
    ? `mid-${MONTHS[d.getUTCMonth()]}`
    : `${part} ${MONTHS[d.getUTCMonth()]}`
}

/** Words for high and low, by variable */
const WORDS: Record<
  string,
  {
    high: string
    low: string
    more: string
    less: string
    most: string
    least: string
  }
> = {
  temp: {
    high: "warm",
    low: "cold",
    more: "warmer",
    less: "colder",
    most: "warmest",
    least: "coldest",
  },
  salt: {
    high: "salty",
    low: "fresh",
    more: "saltier",
    less: "fresher",
    most: "saltiest",
    least: "freshest",
  },
}
const GENERIC = {
  high: "high",
  low: "low",
  more: "higher",
  less: "lower",
  most: "highest",
  least: "lowest",
}
const words = (id: string) => WORDS[id] ?? GENERIC

/** "2013–24", for the badges */
const shortYears = (from: number, to: number) =>
  `${from}–${String(to).slice(-2)}`

/** What an unusual value can mean, by variable and direction */
const MEANING: Record<string, { high?: string; low?: string }> = {
  salt: {
    low: "More river water than usual is reaching the surface.",
    high: "Less river water than usual, or more ocean water mixed up from below.",
  },
  phytoplankton: {
    high: "More phytoplankton than usual for the season: a bloom.",
  },
  oxygen: { low: "Low oxygen stresses fish, crabs and other animals." },
}

const cap = (word: string) => word[0].toUpperCase() + word.slice(1)

/**
 * The badge. `years` names the record ("2013–24"): beyond it, the badge
 * says which way, e.g. "Warmest of 2013–24".
 */
export function statusOf(
  id: string,
  c: OutlookClass,
  years: string
): { status: string; tone: Tone } {
  const w = words(id)
  switch (c) {
    case "typical":
      return { status: "Typical", tone: "typical" }
    case "high":
      return {
        status: `A little ${w.high}`,
        tone: "high",
      }
    case "low":
      return { status: `A little ${w.low}`, tone: "low" }
    case "unusually-high":
      return { status: `Unusually ${w.high}`, tone: "alert" }
    case "unusually-low":
      return { status: `Unusually ${w.low}`, tone: "alert" }
    case "record-high":
      return { status: `${cap(w.most)} of ${years}`, tone: "alert" }
    case "record-low":
      return { status: `${cap(w.least)} of ${years}`, tone: "alert" }
  }
}

function placePhrase(
  id: string,
  r: Ranked,
  season: string,
  years: string
): string {
  const w = words(id)
  switch (r.class) {
    case "record-high":
      return `${w.more} than on any day of ${season} in ${years}`
    case "record-low":
      return `${w.less} than on any day of ${season} in ${years}`
    case "typical":
      return `about usual for ${season}`
    default: {
      const rank = Math.round(r.rank)
      const above = r.rank >= 50
      const share = above ? rank : 100 - rank
      const unusual = r.class.startsWith("unusually")
      return `${unusual ? "unusually" : "a little"} ${above ? w.high : w.low} for ${season}: ${above ? w.more : w.less} than ${share}% of days at this time of year in ${years}`
    }
  }
}

const pct = (share: number) => {
  const p = share * 100
  return p > 0 && p < 1 ? "less than 1%" : `${Math.round(p)}%`
}

function changeSentence(
  id: string,
  values: number[],
  ctx: BlurbContext,
  spread: number
): string {
  const last = values.length - 1
  const from = values[ctx.focus]
  const to = values[last]
  if (last <= ctx.focus || !(from === from) || !(to === to)) return ""
  const v = variableById(id)
  if (Math.abs(to - from) < spread)
    return `Steady through ${ctx.dayName(last)}.`
  return `${to > from ? "Rising" : "Falling"} to ${formatValue(v, to, ctx.system)} by ${ctx.dayName(last)}.`
}

export function blurbFor(
  item: OutlookItem,
  outlook: Outlook,
  ctx: BlurbContext
): Blurb | null {
  const v = variableById(item.variable)
  const years = `${outlook.baseline.from}–${outlook.baseline.to}`
  const value = item.values[ctx.focus]
  if (!(value === value)) return null
  const id =
    item.kind === "threshold" ? `${item.variable}-${item.level}` : item.variable

  if (item.kind === "ranked") {
    const r = item.days[ctx.focus]
    if (!r) return null
    const badgeYears = shortYears(outlook.baseline.from, outlook.baseline.to)
    const { status, tone } = statusOf(item.variable, r.class, badgeYears)
    const iqr = r.usual[3] - r.usual[1]
    let text = `${formatValue(v, value, ctx.system)} at the surface, ${placePhrase(item.variable, r, ctx.season, years)}.`
    const lastDay = item.days.length - 1
    const later = item.days[lastDay]
    if (later && lastDay > ctx.focus && later.class !== r.class) {
      text += ` By ${ctx.dayName(lastDay)}: ${formatValue(v, later.value, ctx.system)}, ${statusOf(item.variable, later.class, badgeYears).status.toLowerCase()} for the date.`
    } else {
      const change = changeSentence(item.variable, item.values, ctx, iqr / 2)
      if (change) text += ` ${change}`
    }
    const direction = r.class.endsWith("high")
      ? "high"
      : r.class.endsWith("low")
        ? "low"
        : null
    const meaning =
      direction && tone === "alert"
        ? MEANING[item.variable]?.[direction]
        : undefined
    if (meaning) text += ` ${meaning}`
    return {
      id,
      title: TITLES[item.variable] ?? v.label,
      status,
      tone,
      text,
      ranked: { days: item.days, focus: ctx.focus },
    }
  }

  if (item.kind === "unranked") {
    const change = changeSentence(
      item.variable,
      item.values,
      ctx,
      Math.abs(value) * 0.02
    )
    const why =
      item.reason === "model"
        ? `Not compared with the ${years} record: the forecast model's ${v.label.toLowerCase()} runs well below the older model's, so a difference would be the models', not the ocean's.`
        : item.reason === "here"
          ? `Not compared with the record here: in ${item.region ? item.region.label.replace(/ \(.*\)$/, "").replace(/^Open/, "the open") : "this water"}, the forecast model's ${v.label.toLowerCase()} runs ${item.region?.runs ?? "differently"} than the older model's, so a difference would be the models', not the ocean's.`
          : `There is no long record of ${v.label} to compare it with.`
    return {
      id,
      title: TITLES[item.variable] ?? v.label,
      status: "Not compared",
      tone: "neutral",
      text: `${formatValue(v, value, ctx.system)} at the surface. ${change ? `${change} ` : ""}${why}`,
    }
  }

  // Thresholds: corrosive surface water, hypoxic bottom water
  const share = item.shares[ctx.focus]
  const lastShare = item.shares[item.shares.length - 1]
  const later =
    item.shares.length - 1 > ctx.focus && Math.abs(lastShare - share) >= 0.1
      ? ` By ${ctx.dayName(item.shares.length - 1)}: ${pct(lastShare)}.`
      : ""
  if (item.variable === "ARAG") {
    const status =
      share >= 0.5
        ? "Corrosive"
        : share > 0
          ? "Partly corrosive"
          : "Not corrosive"
    const text =
      share > 0
        ? `${pct(share)} of the surface water ${ctx.where === "the water on screen" ? "on screen" : `around ${ctx.where}`} is corrosive to shells (aragonite saturation below 1); saturation averages ${value.toFixed(2)}.${later} Oysters, clams and pteropods build shells more slowly in it, or not at all.`
        : `None of the surface water ${ctx.where === "the water on screen" ? "on screen" : `around ${ctx.where}`} is corrosive to shells: aragonite saturation averages ${value.toFixed(2)}, above 1.${later}`
    return {
      id,
      title: "Corrosive water",
      status,
      tone: share > 0 ? "alert" : "typical",
      text,
    }
  }
  const floor =
    ctx.where === "the water on screen"
      ? "the sea floor on screen"
      : `the sea floor around ${ctx.where}`
  const status = share > 0 ? "Hypoxic" : "No hypoxia"
  const text =
    share > 0
      ? `${pct(share)} of ${floor} has hypoxic water, below 2 mg/L of oxygen; the average there is ${formatValue(v, value, ctx.system)}.${later} Fish and crabs leave such water or die in it.`
      : `No hypoxic water on ${floor}: bottom oxygen averages ${formatValue(v, value, ctx.system)}, above the 2 mg/L that marks hypoxia.${later}`
  return {
    id,
    title: "Bottom oxygen",
    status,
    tone: share > 0 ? "alert" : "typical",
    text,
  }
}

export function blurbsFor(outlook: Outlook, ctx: BlurbContext): Blurb[] {
  return outlook.items
    .map((item) => blurbFor(item, outlook, ctx))
    .filter((b): b is Blurb => b !== null)
}

const list = (parts: string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`

/** One sentence over all the blurbs: what stands out, if anything. */
export function summaryOf(blurbs: Blurb[], ctx: BlurbContext): string {
  const where =
    ctx.where === "the water on screen" ? "On screen" : `At ${ctx.where}`
  const ranked = blurbs.filter((b) => b.ranked)
  const standing = ranked.filter((b) => b.tone !== "typical")
  const parts = standing.map(
    (b) => `${b.title.toLowerCase()} ${b.status.toLowerCase()}`
  )
  let text =
    ranked.length === 0
      ? `${where}: nothing here can be compared with the record.`
      : parts.length === 0
        ? `${where}, everything compared is about usual for ${ctx.season}.`
        : `${where}: ${list(parts)} for ${ctx.season}${standing.length < ranked.length ? "; the rest about usual" : ""}.`
  const corrosive = blurbs.find(
    (b) => b.id === "ARAG-surface" && b.tone === "alert"
  )
  const hypoxic = blurbs.find(
    (b) => b.id === "oxygen-bottom" && b.tone === "alert"
  )
  const warnings = [
    corrosive && "corrosive surface water",
    hypoxic && "hypoxic water on the sea floor",
  ].filter((x): x is string => !!x)
  if (warnings.length) text += ` There is ${list(warnings)}.`
  return text
}
