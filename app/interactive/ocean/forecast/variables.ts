import { interpolatePuOr } from "d3"

import {
  haline,
  reversed,
  sequential,
  thermal,
  type Interpolator,
} from "@/lib/ocean/colormap"
import { shownUnit, type UnitSystem } from "@/lib/units"

export interface ForecastVariable {
  id: string
  label: string
  /** short name for the switch in the legend */
  short: string
  units: string
  ramp: () => Interpolator
  /** used when the forecast has no range of its own */
  range: [number, number]
  transform: "linear" | "log1p"
  digits: number
  /** what the variable says, a sentence for the legend */
  hint: string
  /** extra text after a value, e.g. a unit conversion */
  extra?: (v: number) => string
  /** a value worth marking on the colour bar */
  threshold?: { value: number; label: string }
  /**
   * Drawn as a surface as high as its values, in this one colour, instead
   * of with the ramp
   */
  raised?: [number, number, number]
}

const WATER: [number, number, number] = [62, 142, 184]

/**
 * Aragonite saturation: corrosive water (below 1) in orange-brown, water
 * where shells form easily in purple, with 1 at the neutral middle (d3's
 * PuOr runs the other way: purple at 0).
 */
const aragonite = (): Interpolator => (t) => interpolatePuOr(0.92 - t * 0.84)

export const FORECAST_VARIABLES: ForecastVariable[] = [
  {
    id: "temp",
    label: "Temperature",
    short: "Temp",
    units: "°C",
    ramp: thermal,
    range: [6, 16],
    transform: "linear",
    digits: 1,
    hint: "Hourly at the surface",
  },
  {
    id: "salt",
    label: "Salinity",
    short: "Salt",
    units: "psu",
    ramp: haline,
    range: [20, 34],
    transform: "linear",
    digits: 1,
    hint: "Hourly at the surface: river water is fresh",
  },
  {
    id: "phytoplankton",
    label: "Phytoplankton",
    short: "Phyto",
    units: "mmol N/m³",
    ramp: () => sequential("greens"),
    range: [0, 5],
    transform: "log1p",
    digits: 2,
    hint: "Microscopic algae: blooms are dark green",
  },
  {
    id: "oxygen",
    label: "Dissolved oxygen",
    short: "Oxygen",
    units: "mmol/m³",
    ramp: () => reversed(sequential("purples")),
    range: [60, 340],
    transform: "linear",
    digits: 0,
    hint: "Dark is low oxygen",
    // 1 mmol O₂ = 32 mg, so mmol/m³ × 0.032 = mg/L
    extra: (v) => ` (${(v * 0.032).toFixed(1)} mg/L)`,
    // 2 mg/L, the usual line for hypoxia
    threshold: { value: 62.5, label: "Hypoxic" },
  },
  {
    id: "NO3",
    label: "Nitrate",
    short: "Nitrate",
    units: "mmol N/m³",
    ramp: () => sequential("tealblues"),
    range: [0, 32],
    transform: "linear",
    digits: 1,
    hint: "The nutrient phytoplankton grow on",
  },
  {
    id: "PH",
    label: "pH",
    short: "pH",
    units: "",
    ramp: () => sequential("purples"),
    range: [7.5, 8.1],
    transform: "linear",
    digits: 2,
    hint: "Lower is more acidic",
  },
  {
    id: "ARAG",
    label: "Aragonite saturation",
    short: "Arag",
    units: "Ω",
    ramp: aragonite,
    range: [0, 2],
    transform: "linear",
    digits: 2,
    hint: "Below 1, shells of oysters and pteropods dissolve",
    threshold: { value: 1, label: "Corrosive below" },
  },
  {
    id: "zeta",
    label: "Water height",
    short: "Height",
    units: "m",
    ramp: () => () => `rgb(${WATER.join(",")})`,
    range: [-2, 2],
    transform: "linear",
    digits: 2,
    hint: "Hourly, from about mean sea level",
    raised: WATER,
  },
]

export const variableById = (id: string) =>
  FORECAST_VARIABLES.find((v) => v.id === id) ?? FORECAST_VARIABLES[0]

/** "surface", "bottom" or metres, as the pipeline names levels */
export const levelLabel = (level: string, system: UnitSystem) =>
  level === "surface"
    ? "Surface"
    : level === "bottom"
      ? "Bottom"
      : shownUnit("m", system).text(Number(level), 0)

/** `x` is in the variable's own units, as in the files */
export const formatValue = (
  v: ForecastVariable,
  x: number,
  system: UnitSystem
) =>
  `${shownUnit(v.units, system).text(x, v.digits)}${v.extra ? v.extra(x) : ""}`

/**
 * The colour range: the forecast's own (the pipeline centres sea level on
 * zero). Aragonite keeps 0-2, with 1 in the middle, so corrosive water
 * always has the same colours.
 */
export function defaultRange(
  v: ForecastVariable,
  fromForecast: [number, number] | null | undefined
): [number, number] {
  if (v.id === "ARAG") return v.range
  return fromForecast ?? v.range
}

/** Aragonite's colours reach at least this far to each side of 1 */
const LEAST_ARAGONITE_REACH = 0.1

/**
 * The colour range of a cross-section: that of its own values. Aragonite's
 * reaches as far to each side of 1 as its values do, so 1 keeps the neutral
 * middle: between 0 and 2 a section of water that is all near 1, as in
 * Puget Sound in winter, would be all but white.
 */
export function sectionColourRange(
  v: ForecastVariable,
  ofSection: [number, number] | null | undefined,
  ofForecast: [number, number] | null | undefined
): [number, number] {
  if (v.id !== "ARAG" || !ofSection)
    return defaultRange(v, ofSection ?? ofForecast)
  const reach = Math.min(
    1,
    Math.max(1 - ofSection[0], ofSection[1] - 1, LEAST_ARAGONITE_REACH)
  )
  return [1 - reach, 1 + reach]
}
