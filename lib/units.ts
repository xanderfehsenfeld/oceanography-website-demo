import { ticks } from "d3"

/**
 * The units the site shows its numbers in. Everything is fetched, compared,
 * coloured and kept in metric units; a value is converted only where it is
 * written, from its unrounded self. `shownUnit` is the one place that knows
 * how.
 */
export const UNIT_SYSTEMS = ["metric", "imperial"] as const
export type UnitSystem = (typeof UNIT_SYSTEMS)[number]

export interface ShownUnit {
  /** as written after a number, "" for a plain number */
  name: string
  /** the unit the data is in */
  metric: string
  /** from the data's unit to the one shown, and back */
  toShown: (metric: number) => number
  toMetric: (shown: number) => number
  /** decimals that say about as much as this many do of the metric value */
  digits: (metricDigits: number) => number
  /** a metric value's number alone, with decimals given for the metric unit */
  number: (metric: number, metricDigits: number) => string
  /** the same with the unit after it */
  text: (metric: number, metricDigits: number) => string
}

/** `toFixed` without a "-0.0" */
export function fixed(value: number, digits: number): string {
  const text = value.toFixed(digits)
  return Number(text) === 0 ? text.replace("-", "") : text
}

function makeUnit(
  metric: string,
  name = metric,
  /** metric units in one of the unit shown */
  metricPerShown = 1,
  /** what is shown for a metric 0 */
  zero = 0,
  /** decimals more (or fewer) than the metric value has */
  extraDigits = 0
): ShownUnit {
  const toShown = (v: number) => v / metricPerShown + zero
  const digits = (d: number) => Math.max(0, d + extraDigits)
  const number = (v: number, d: number) => fixed(toShown(v), digits(d))
  return {
    name,
    metric,
    toShown,
    toMetric: (v) => (v - zero) * metricPerShown,
    digits,
    number,
    text: (v, d) => (name ? `${number(v, d)} ${name}` : number(v, d)),
  }
}

/** Exact by definition, all of them */
const M_PER_FT = 0.3048
const M_PER_MI = 1609.344
const CM_PER_IN = 2.54
/** m/s in one mile per hour */
const MS_PER_MPH = M_PER_MI / 3600

const IMPERIAL: Record<string, ShownUnit> = {
  // 5/9 °C to 1 °F
  "°C": makeUnit("°C", "°F", 5 / 9, 32),
  m: makeUnit("m", "ft", M_PER_FT, 0, -1),
  cm: makeUnit("cm", "in", CM_PER_IN),
  km: makeUnit("km", "mi", M_PER_MI / 1000),
  "km²": makeUnit("km²", "mi²", (M_PER_MI / 1000) ** 2),
  "m/s": makeUnit("m/s", "mph", MS_PER_MPH),
  "cm/s": makeUnit("cm/s", "mph", MS_PER_MPH * 100, 0, 2),
}

/** How much warmer or colder, not how warm: 1 °C more is 1.8 °F more */
const FAHRENHEIT_DEGREES = makeUnit("°C", "°F", 5 / 9)

const asIs = new Map<string, ShownUnit>()

/**
 * The unit to show values in `metric` units in. Units with no everyday
 * American counterpart (psu, mg/L, mmol/m³, pH …) come back unchanged. Say
 * `isDifference` for a difference between two temperatures: an anomaly, an
 * error, a rate.
 */
export function shownUnit(
  metric: string,
  system: UnitSystem,
  isDifference = false
): ShownUnit {
  if (system === "imperial") {
    if (metric === "°C" && isDifference) return FAHRENHEIT_DEGREES
    if (Object.hasOwn(IMPERIAL, metric)) return IMPERIAL[metric]
  }
  let unit = asIs.get(metric)
  if (!unit) asIs.set(metric, (unit = makeUnit(metric)))
  return unit
}

/**
 * Round values for an axis over the metric values `lo` to `hi`: round in the
 * unit shown, with the metric value each is at.
 */
export const ticksIn = (
  unit: ShownUnit,
  lo: number,
  hi: number,
  count: number
): { at: number; value: number }[] =>
  ticks(unit.toShown(lo), unit.toShown(hi), count).map((value) => ({
    at: unit.toMetric(value),
    value,
  }))

/** "+0.95 m", "−3.1 ft": a height above or below mean sea level, given in m */
export function signedLevel(metres: number, system: UnitSystem): string {
  const text = shownUnit("m", system).text(Math.abs(metres), 2)
  return `${metres >= 0 ? "+" : "−"}${text}`
}

/**
 * Numbers a person wrote, for a sentence: "200 m", "10 to 200 m". As written
 * in metric units; converted, to the whole unit, or two figures under ten.
 */
export function wordedMeasure(
  values: number | number[],
  metric: string,
  system: UnitSystem,
  isDifference = false,
  joint = "to"
): string {
  const unit = shownUnit(metric, system, isDifference)
  const word = (v: number) => {
    if (unit.name === metric) return String(v)
    const shown = unit.toShown(v)
    return (
      Math.abs(shown) < 10 ? Number(shown.toPrecision(2)) : Math.round(shown)
    ).toLocaleString("en-US")
  }
  const said = [values].flat().map(word)
  const list =
    said.length > 1
      ? `${said.slice(0, -1).join(", ")} ${joint} ${said.at(-1)}`
      : said[0]
  return `${list} ${unit.name}`
}
