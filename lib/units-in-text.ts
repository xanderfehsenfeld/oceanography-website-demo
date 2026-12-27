import { shownUnit, type UnitSystem } from "@/lib/units"

/**
 * Prose with its measures in the reader's units, whichever they were written
 * in: "10 to 20 m" becomes "33 to 66 ft", and "7.9 mph" becomes "3.5 m/s". For
 * text that is not ours, such as the assistant's answers. It can have
 * **bold** and [links](#1) in it, also between a number and its unit. Units
 * that both systems use (knots, psu, mmol/m³) stay.
 */
export function textInUnits(text: string, system: UnitSystem): string {
  return text.replace(MEASURE, (...found) => {
    const [whole, article, numbers, gap, unit, closed, twin, twinUnit] =
      found as string[]
    const offset = found.at(-2) as number
    const from = kindOf(unit)
    const measure = whole.slice(0, whole.length - closed.length - twin.length)
    // "172 m (564 ft)" says it in both: once is enough
    const other = twinUnit && kindOf(twinUnit)
    const rest =
      other && other.metric === from.metric && other.system !== from.system
        ? closed
        : closed + textInUnits(twin, system)
    if (from.system === system) return measure + rest
    const before = plain(text.slice(0, offset))
    const after = plain(closed + text.slice(offset + whole.length))
    const isDifference =
      from.metric === "°C" &&
      (numbers.includes("+") ||
        DIFFERENCE_BEFORE.test(before) ||
        (WITHIN.test(before) && !JOINT.test(numbers)) ||
        (!twin && DIFFERENCE_AFTER.test(after.trimStart())))
    const said = convert(numbers, gap, unit, from, system, {
      isDifference,
      isRough: ROUGH.test(before),
    })
    return withArticle(article, said) + rest
  })
}

/** "an 11 ft tide", but "a 3.4 m tide" */
function withArticle(article: string | undefined, said: string) {
  if (!article) return said
  const isAn = /^\W*(?:8|1[18](?!\d|,?\d{3},))/.test(said)
  return `${article[0]}${isAn ? "n" : ""} ${said}`
}

/** Whether a question asks for units by name: "how deep is that in feet?" */
export const asksForUnits = (question: string) =>
  /\b(?:in|to|into|as)\s+(?:feet|foot|ft|miles|mph|inches|fahrenheit|°?F|imperial|met(?:re|er)s?|kilomet(?:re|er)s?|centimet(?:re|er)s?|km|m|celsius|°?C|metric|m\/s|cm\/s|km\/h)\b(?!['’])/i.test(
    question
  )

interface Kind {
  is: RegExp
  system: UnitSystem
  /** The unit of lib/units.ts that it is a multiple of */
  metric: string
  /** That many of it in one */
  factor?: number
}

const metre = "met(?:re|er)s?"
/** The longer ones first: "km²" is no "km" */
const KINDS: Kind[] = [
  {
    is: new RegExp(`cm/s|centi${metre} per second`),
    system: "metric",
    metric: "m/s",
    factor: 0.01,
  },
  {
    is: new RegExp(`km/h|kilo${metre} per hour`),
    system: "metric",
    metric: "m/s",
    factor: 1 / 3.6,
  },
  {
    is: new RegExp(`m/s|${metre} per second`),
    system: "metric",
    metric: "m/s",
  },
  { is: /mph|miles? per hour/, system: "imperial", metric: "m/s" },
  {
    is: new RegExp(`km²|sq km|square kilo${metre}`),
    system: "metric",
    metric: "km²",
  },
  { is: /mi²|sq mi|square miles?/, system: "imperial", metric: "km²" },
  { is: new RegExp(`km|kilo${metre}`), system: "metric", metric: "km" },
  { is: new RegExp(`cm|centi${metre}`), system: "metric", metric: "cm" },
  { is: new RegExp(`m|${metre}`), system: "metric", metric: "m" },
  { is: /mi|miles?/, system: "imperial", metric: "km" },
  { is: /ft|feet|foot/, system: "imperial", metric: "m" },
  // Not "in", which is mostly another word
  { is: /inch(?:es)?/, system: "imperial", metric: "cm" },
  { is: /° ?C|degrees? (?:C|Celsius)/, system: "metric", metric: "°C" },
  { is: /° ?F|degrees? (?:F|Fahrenheit)/, system: "imperial", metric: "°C" },
]

const kindOf = (unit: string) =>
  KINDS.find(({ is }) => new RegExp(`^(?:${is.source})$`).test(unit))!

const WORDS = "one two three four five six seven eight nine ten".split(" ")
/** A year before a comma or an "and" is no part of a list of depths */
const NUMBER = `(?:(?!(?:19|20)\\d\\d\\b)(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|(?:${WORDS.join("|")})\\b)`
const OPEN = "(?:\\*\\*|\\[)*"
const CLOSE = "(?:\\*\\*|\\]\\(#\\d+\\))*"
const ONE = `${OPEN}[+−-]?${NUMBER}${CLOSE}`
const BETWEEN = "(?:\\s*[-–—]\\s*|,?\\s+(?:to|and|or|through)\\s+)"
/** "5", "5 to 10", "10, 30 and 100" */
const NUMBERS = `(?:(?:${ONE},\\s+)+(?=${ONE},?\\s+(?:and|or)\\s))?${ONE}(?:${BETWEEN}${ONE})*`
const UNIT = `(${KINDS.map(({ is }) => is.source).join("|")})(?![\\w²³/^°])`
const MEASURE = new RegExp(
  `(?<![\\w.:/#°]|\\d[-–,])(?:([Aa]n?)\\s)?(${NUMBERS})([\\s-]?${OPEN})${UNIT}` +
    `(${CLOSE})((?:\\s*\\((?:about |~)?${NUMBERS}\\s?${UNIT}\\))?)`,
  "g"
)
const JOINT = new RegExp(`\\d${CLOSE}${BETWEEN}`)

const ROUGH_WORDS =
  "about|around|roughly|nearly|almost|some|over|under|approximately|more than|less than|up to"
const ROUGH = new RegExp(`(?:\\b(?:${ROUGH_WORDS})\\s+|~\\s?)$`, "i")
const DIFFERENCE_BEFORE = new RegExp(
  "\\b(?:by|(?:difference|rise|drop|fall|change|increase|decrease|swing|spread|gap|error|warming|cooling) of)" +
    `\\s+(?:(?:only|just|${ROUGH_WORDS})\\s+)*$`,
  "i"
)
const WITHIN = new RegExp(`\\bwithin\\s+(?:(?:${ROUGH_WORDS})\\s+)?$`, "i")
/** Not "8 °C below 30 m", which is where and not how much */
const DIFFERENCE_AFTER =
  /^(?:warmer|colder|cooler|hotter|(?:higher|lower|more|less) than|(?:above|below) (?:the )?(?:normal|usual|average|mean|seasonal|long-term|typical|LiveOcean|model)|too (?:warm|cold|cool|high|low)|(?:rise|drop|fall|change|difference|increase|decrease|swing|spread|gap|error|warming|cooling|apart|off)\b)/i

/** Without links and bold, to look at the words beside a number */
const plain = (text: string) => text.replace(/\*\*|\[|\]\(#\d+\)/g, "")

const LONG_NAMES: Record<string, [one: string, more: string]> = {
  ft: ["foot", "feet"],
  mi: ["mile", "miles"],
  "mi²": ["square mile", "square miles"],
  in: ["inch", "inches"],
  mph: ["mile per hour", "miles per hour"],
  "°F": ["degree Fahrenheit", "degrees Fahrenheit"],
  m: ["metre", "metres"],
  km: ["kilometre", "kilometres"],
  "km²": ["square kilometre", "square kilometres"],
  cm: ["centimetre", "centimetres"],
  "m/s": ["metre per second", "metres per second"],
  "cm/s": ["centimetre per second", "centimetres per second"],
  "°C": ["degree Celsius", "degrees Celsius"],
}

const valueOf = (written: string) =>
  WORDS.includes(written)
    ? WORDS.indexOf(written) + 1
    : Number(written.replaceAll(",", ""))

/** The figures that are known of a number: 2 of 150, 3 of 173 or 1.05 */
const figuresOf = (written: string) =>
  written
    .replace(/[,.]/g, "")
    .replace(/^0+/, "")
    .replace(written.includes(".") ? /$/ : /0+$/, "").length

function convert(
  numbers: string,
  gap: string,
  unit: string,
  { metric, system: from, factor = 1 }: Kind,
  system: UnitSystem,
  { isDifference, isRough }: { isDifference: boolean; isRough: boolean }
): string {
  const imperial = shownUnit(metric, "imperial", isDifference)
  const converted = (written: string) =>
    from === "metric"
      ? imperial.toShown(valueOf(written) * factor)
      : imperial.toMetric(valueOf(written))
  // A sign is one only at the beginning of a number
  const each = new RegExp(`(?<![\\w#.,])((?<=^|[\\s[*])[+−-])?(${NUMBER})`, "g")
  // As elsewhere on the site, a slow current is in cm/s
  const isSlow =
    metric === "m/s" &&
    system === "metric" &&
    [...numbers.matchAll(each)].every(([, , n]) => converted(n) < 1)
  const name = system === "imperial" ? imperial.name : isSlow ? "cm/s" : metric

  let last = ""
  const said = numbers.replace(each, (_, sign = "", n: string) => {
    // Below zero °C can be above zero °F
    const isBelow = metric === "°C" && !isDifference && /[−-]/.test(sign)
    const value =
      (isBelow ? converted(`-${n}`) : converted(n)) * (isSlow ? 100 : 1)
    const minus = isBelow ? (value < 0 ? sign : "") : sign
    last = written(Math.abs(value), n, {
      isLevel: metric === "°C" && !isDifference,
      isRough,
    })
    return minus + last
  })

  const isLong = /[a-z]{4}|foot|feet/.test(unit)
  if (!isLong) return said + gap + name
  // "a 30-metre layer" and "a 30 metre layer", but "1 metre" is 3.3 feet
  const isSingular =
    last === "1" ||
    gap.startsWith("-") ||
    (!/s\b|feet/.test(unit) && !/^\W*(?:1|one)\W*$/.test(numbers))
  return said + gap + LONG_NAMES[name][isSingular ? 0 : 1]
}

/** A converted number, with no more digits than it had before says */
function written(
  value: number,
  before: string,
  { isLevel, isRough }: { isLevel: boolean; isRough: boolean }
): string {
  if (isLevel) return value.toFixed(before.split(".")[1]?.length ?? 0)
  if (value < 10) return String(Number(value.toPrecision(2)))
  const step = isRough
    ? 10 **
      Math.max(
        0,
        Math.floor(Math.log10(value)) + 1 - Math.max(2, figuresOf(before))
      )
    : 1
  return (Math.round(value / step) * step).toLocaleString("en-US")
}
