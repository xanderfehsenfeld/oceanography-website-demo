/**
 * How far LiveOcean is from what was measured, and where: the numbers and
 * the words behind the explorers' "Model check".
 *
 * `public/data/model-check.json` (built by `pnpm run modelcheck:build`)
 * holds sums of the model's errors at bottle casts, by place, depth and half
 * of the year. Sums can be added up, so the check can be made for any water:
 * whatever is on the reader's screen.
 */
import { shownUnit, type UnitSystem } from "@/lib/units"

import type { Box } from "./types"

export const MODEL_CHECK_URL = "/data/model-check.json"

export type CheckField = "temp" | "salt" | "oxygen" | "NO3"
/**
 * Depths, m. `bottom` is the lowest bottle of a cast that came near the sea
 * floor, and `column` all of a cast's bottles; each cast is in both besides
 * its depths' own bands.
 */
export type CheckBand =
  "surface" | "upper" | "mid" | "deep" | "bottom" | "column"
export const BAND_EDGES: [Exclude<CheckBand, "bottom" | "column">, number][] = [
  ["surface", 5],
  ["upper", 20],
  ["mid", 60],
  ["deep", Infinity],
]

/** Casts, the sum of their errors (model less measured) and of the squares */
export type Sums = [casts: number, error: number, squared: number]
/** April to September, then October to March */
export type Halves = [Sums, Sums]

export interface CheckCell {
  lng: number
  lat: number
  /** the water's name: a basin of Puget Sound, a strait, the shelf */
  area: string
  /** who measured here: a place in `ModelCheck.sources`, and their casts */
  sources: [source: number, casts: number][]
  sums: Partial<Record<CheckField, Partial<Record<CheckBand, Halves>>>>
}

export interface ModelCheck {
  model: string
  years: [number, number]
  sources: string[]
  cells: CheckCell[]
}

/** Fewer casts than this say too little about the model */
export const MIN_CASTS = 20
/** The same for one dot, which is one small piece of water */
export const MIN_CELL_CASTS = 5

export type Verdict = "good" | "fair" | "poor" | "few"

interface FieldWords {
  name: string
  /** from the files' units to the ones in the words */
  factor: number
  units: string
  digits: number
  high: string
  low: string
  /**
   * The largest typical error (in the words' units) called "good" and
   * "fair". Our own choice, by what matters to a reader: there is no
   * published standard. Shown with the check.
   */
  limits: [number, number]
}

export const CHECK_WORDS: Record<CheckField, FieldWords> = {
  temp: {
    name: "temperature",
    factor: 1,
    units: "°C",
    digits: 1,
    high: "too warm",
    low: "too cold",
    limits: [0.8, 1.5],
  },
  salt: {
    name: "salinity",
    factor: 1,
    units: "psu",
    digits: 1,
    high: "too salty",
    low: "too fresh",
    limits: [1, 2],
  },
  oxygen: {
    name: "oxygen",
    // 1 mmol O₂ = 32 mg
    factor: 0.032,
    units: "mg/L",
    digits: 1,
    high: "too high",
    low: "too low",
    limits: [1, 1.5],
  },
  NO3: {
    name: "nitrate",
    factor: 1,
    units: "µM",
    digits: 0,
    high: "too high",
    low: "too low",
    limits: [4, 8],
  },
}

export interface CheckQuestion {
  field: CheckField
  band: CheckBand
  /** 1 to 12: the check uses that half of the year when it has enough casts */
  month?: number
}

export interface CheckResult {
  casts: number
  /** mean error and typical error (RMSE), in the words' units */
  bias: number
  error: number
  verdict: Verdict
  /** whether the errors lean one way enough to say so */
  leans: "high" | "low" | null
  /** the half of the year it is for; null for all of it */
  half: 0 | 1 | null
  /** who measured, the most casts first */
  sources: string[]
}

export const halfOf = (month: number): 0 | 1 =>
  month >= 4 && month <= 9 ? 0 : 1

const inside = (box: Box, c: CheckCell) =>
  c.lat >= box.south &&
  c.lat <= box.north &&
  c.lng >= box.west &&
  c.lng <= box.east

export const cellsIn = (check: ModelCheck, box: Box) =>
  check.cells.filter((c) => inside(box, c))

function add(
  cells: CheckCell[],
  { field, band }: CheckQuestion,
  half: 0 | 1 | null
): { sums: Sums; sources: Map<number, number> } {
  const sums: Sums = [0, 0, 0]
  const sources = new Map<number, number>()
  for (const cell of cells) {
    const halves = cell.sums[field]?.[band]
    if (!halves) continue
    let counted = false
    for (const h of half === null ? [0, 1] : [half]) {
      if (!halves[h][0]) continue
      for (let i = 0; i < 3; i++) sums[i] += halves[h][i]
      counted = true
    }
    if (counted)
      for (const [s, casts] of cell.sources)
        sources.set(s, (sources.get(s) ?? 0) + casts)
  }
  return { sums, sources }
}

/** The model against the casts of some cells; null where there are none. */
export function checkCells(
  check: ModelCheck,
  cells: CheckCell[],
  question: CheckQuestion,
  minCasts = MIN_CASTS
): CheckResult | null {
  let half = question.month === undefined ? null : halfOf(question.month)
  let found = add(cells, question, half)
  if (half !== null && found.sums[0] < minCasts) {
    half = null
    found = add(cells, question, null)
  }
  const [casts, total, squared] = found.sums
  if (!casts) return null

  const { factor, limits } = CHECK_WORDS[question.field]
  const bias = (total / casts) * factor
  const error = Math.sqrt(squared / casts) * factor
  return {
    casts,
    bias,
    error,
    verdict:
      casts < minCasts
        ? "few"
        : error <= limits[0]
          ? "good"
          : error <= limits[1]
            ? "fair"
            : "poor",
    // A bias under half the typical error is hidden in the scatter
    leans: Math.abs(bias) < error / 2 ? null : bias > 0 ? "high" : "low",
    half,
    sources: [...found.sources]
      .sort((a, b) => b[1] - a[1])
      .map(([s]) => check.sources[s]),
  }
}

const RANK: Record<Verdict, number> = { few: 0, good: 1, fair: 2, poor: 3 }

/** The named water among some cells where the model does worst, if it is worse than the whole. */
export function worstArea(
  check: ModelCheck,
  cells: CheckCell[],
  question: CheckQuestion,
  overall: CheckResult
): { area: string; result: CheckResult } | null {
  const byArea = new Map<string, CheckCell[]>()
  for (const c of cells) byArea.set(c.area, [...(byArea.get(c.area) ?? []), c])
  if (byArea.size < 2) return null
  let worst: { area: string; result: CheckResult } | null = null
  for (const [area, own] of byArea) {
    const result = checkCells(check, own, question)
    if (!result || RANK[result.verdict] <= RANK[overall.verdict]) continue
    if (!worst || result.error > worst.result.error) worst = { area, result }
  }
  return worst
}

// -------------------------------------------------------------------- words

export const VERDICT_LABEL: Record<Verdict, string> = {
  good: "Model good here",
  fair: "Some model error here",
  poor: "Model issue here",
  few: "Hardly measured here",
}

const HALF_LABEL = ["Apr–Sep", "Oct–Mar"]

/** Errors: differences, which a temperature is converted as */
const amount = (field: CheckField, value: number, system: UnitSystem) => {
  const { digits, units } = CHECK_WORDS[field]
  return shownUnit(units, system, true).text(Math.abs(value), digits)
}

/** "1.2 mg/L too low on average", or "off by 1.2 mg/L either way" */
export function errorPhrase(
  field: CheckField,
  r: CheckResult,
  system: UnitSystem
): string {
  const words = CHECK_WORDS[field]
  return r.leans
    ? `${amount(field, r.bias, system)} ${words[r.leans]} on average`
    : `typically off by ${amount(field, r.error, system)}, either way`
}

/** What the check rests on: "212 casts, Apr–Sep 2013–2023 (WA Ecology and others)" */
export function evidence(check: ModelCheck, r: CheckResult): string {
  const years = check.years.join("–")
  const when = r.half === null ? years : `${HALF_LABEL[r.half]} ${years}`
  const who = r.sources[0] + (r.sources.length > 1 ? " and others" : "")
  return `${r.casts.toLocaleString("en-US")} ${r.casts === 1 ? "cast" : "casts"}, ${when} (${who})`
}
