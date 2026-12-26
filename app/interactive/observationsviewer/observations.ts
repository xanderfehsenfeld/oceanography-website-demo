import type { Box } from "@/lib/ocean/types"

/** The years there are files for, one set each */
export const START_YEAR = 2013
export const YEAR_COUNT = 11
export const MONTH_COUNT = 12 * YEAR_COUNT

/** The measured properties, with the names the files use for them */
export const FIELDS = [
  // The ranges take in every measured value in the files, and stay the same
  // whatever is selected, so that years and places can be compared by eye.
  // `modelMin` is for the few places (river mouths) where the model is lower
  { key: "CT", label: "Temperature", units: "°C", range: [0, 25], digits: 1 },
  { key: "SA", label: "Salinity", units: "g/kg", range: [0, 36], digits: 1 },
  {
    key: "DO (uM)",
    label: "Dissolved oxygen",
    units: "µM",
    range: [0, 620],
    digits: 0,
  },
  { key: "NO3 (uM)", label: "Nitrate", units: "µM", range: [0, 55], digits: 1 },
  {
    key: "DIC (uM)",
    label: "Inorganic carbon",
    units: "µM",
    range: [800, 2600],
    modelMin: 300,
    digits: 0,
  },
  {
    key: "TA (uM)",
    label: "Total alkalinity",
    units: "µM",
    range: [800, 2600],
    modelMin: 300,
    digits: 0,
  },
] as const satisfies {
  key: string
  label: string
  units: string
  range: [number, number]
  modelMin?: number
  digits: number
}[]
export type FieldKey = (typeof FIELDS)[number]["key"]

/** Who took the measurements, by the files' name for the source */
const SOURCES: Record<string, string> = {
  dfo1: "Fisheries and Oceans Canada",
  ecology_nc: "WA Department of Ecology",
  nceiSalish: "Salish Sea cruises (WOAC)",
  nceiCoastal: "NOAA West Coast cruises",
  LineP: "Line P, Fisheries and Oceans Canada",
  nceiPNW: "Fisheries and Oceans Canada",
  WOD: "World Ocean Database",
}
export const sourceName = (source: string) => SOURCES[source] ?? source

/** One lowering of the bottles: a place and a time */
export interface Cast {
  /** unique over all the years, e.g. "2017-12" */
  id: string
  lng: number
  lat: number
  /** UTC milliseconds */
  time: number
  /** months since January of START_YEAR */
  month: number
  /** station name, for the sources that give one */
  station: string | null
  cruise: string | null
}

/** One property down one cast, shallowest first; bottles without it left out */
export interface Profile {
  /** metres below the surface, positive */
  depth: number[]
  value: number[]
  /**
   * The model's value for the same place, depth and time, one for each
   * measured value; missing when the model's file is
   */
  model?: number[]
}

/** What the bottles of one cast measured */
export interface CastData {
  source: string
  /** depth of the deepest bottle, m */
  maxDepth: number
  /** where its bottles were closed, m, shallowest first */
  depths: number[]
  profiles: Partial<Record<FieldKey, Profile>>
}

/** A column of a table as pandas writes it: row label to value */
type Column<T> = Record<string, T>

export interface CastTable {
  cid: Column<number>
  lon: Column<number>
  lat: Column<number>
  time: Column<number>
  name: Column<string | number | null>
  cruise: Column<string | number | null>
}

type ValueTable = Record<FieldKey, Column<number | null>>
export type BottleTable = {
  cid: Column<number>
  z: Column<number>
  source: Column<string>
} & ValueTable
/** The model sampled at the bottles: the same rows as the BottleTable */
export type ModelTable = ValueTable

const castId = (year: number, cid: number) => `${year}-${cid}`

/** The month a time is in, counted from the first; the files are in UTC */
export const monthOf = (time: number) => {
  const date = new Date(time)
  return 12 * (date.getUTCFullYear() - START_YEAR) + date.getUTCMonth()
}

export function parseCasts(year: number, table: CastTable): Cast[] {
  const name = (value: string | number | null | undefined) =>
    value === null || value === undefined ? null : String(value)
  return Object.keys(table.cid).map((row) => ({
    id: castId(year, table.cid[row]),
    lng: table.lon[row],
    lat: table.lat[row],
    time: table.time[row],
    month: monthOf(table.time[row]),
    // World Ocean Database files have the instrument in place of a name
    station: /\//.test(String(table.name[row])) ? null : name(table.name[row]),
    cruise: name(table.cruise[row]),
  }))
}

export function parseBottles(
  year: number,
  table: BottleTable,
  modelTable: ModelTable | null = null
): Map<string, CastData> {
  const rowsOf = new Map<string, string[]>()
  for (const row in table.cid) {
    const id = castId(year, table.cid[row])
    const rows = rowsOf.get(id)
    if (rows) rows.push(row)
    else rowsOf.set(id, [row])
  }
  const casts = new Map<string, CastData>()
  for (const [id, rows] of rowsOf) {
    // z is negative down
    rows.sort((a, b) => table.z[b] - table.z[a])
    const profiles: CastData["profiles"] = {}
    for (const { key } of FIELDS) {
      const model: number[] = []
      const profile: Profile = { depth: [], value: [] }
      for (const row of rows) {
        const value = table[key][row]
        if (value === null || value === undefined) continue
        profile.depth.push(-table.z[row])
        profile.value.push(value)
        model.push(modelTable?.[key][row] ?? NaN)
      }
      if (modelTable) profile.model = model
      if (profile.value.length) profiles[key] = profile
    }
    casts.set(id, {
      source: table.source[rows[0]],
      maxDepth: -table.z[rows[rows.length - 1]],
      depths: [...new Set(rows.map((row) => -table.z[row]))],
      profiles,
    })
  }
  return casts
}

export interface Agreement {
  /** how many bottles are compared */
  count: number
  /** mean of model minus measured */
  bias: number
  /** root mean square of the same differences */
  rms: number
}

/** How far the model is from the measurements, over all the bottles given */
export function agreement(profiles: Profile[]): Agreement | null {
  let count = 0
  let sum = 0
  let squares = 0
  for (const { value, model } of profiles)
    model?.forEach((m, i) => {
      if (m !== m) return
      const d = m - value[i]
      count++
      sum += d
      squares += d * d
    })
  return count
    ? { count, bias: sum / count, rms: Math.sqrt(squares / count) }
    : null
}

/** An area as west, south, east, north; an empty list is the whole map */
export type Area = number[]

export const boxOf = (area: Area): Box | null =>
  area.length === 4
    ? { west: area[0], south: area[1], east: area[2], north: area[3] }
    : null

export const inBox = (box: Box | null, { lng, lat }: Cast) =>
  !box ||
  (lng >= box.west && lng <= box.east && lat >= box.south && lat <= box.north)

/** How many of the casts there are in each month of the record */
export function castsPerMonth(casts: Cast[]) {
  const counts = new Array<number>(MONTH_COUNT).fill(0)
  for (const { month } of casts) if (month in counts) counts[month]++
  return counts
}

const quoted = (value: string | number | null) =>
  value === null ? "" : `"${String(value).replace(/"/g, '""')}"`

/** The bottles of some casts as a table, one row per bottle depth */
export function toCsv(casts: Cast[], data: Map<string, CastData>) {
  const rows = [
    [
      "time (UTC)",
      "latitude",
      "longitude",
      "source",
      "station",
      "cruise",
      "depth (m)",
      ...FIELDS.flatMap((f) => [
        `${f.label} (${f.units})`,
        `${f.label} in the model (${f.units})`,
      ]),
    ].join(","),
  ]
  for (const cast of casts) {
    const measured = data.get(cast.id)
    if (!measured) continue
    const byDepth = new Map<number, (number | string)[]>()
    FIELDS.forEach(({ key }, column) => {
      const profile = measured.profiles[key]
      profile?.depth.forEach((depth, i) => {
        const row = byDepth.get(depth) ?? new Array(2 * FIELDS.length).fill("")
        const model = profile.model?.[i]
        row[2 * column] = profile.value[i]
        if (model !== undefined && model === model) row[2 * column + 1] = model
        byDepth.set(depth, row)
      })
    })
    for (const [depth, values] of [...byDepth].sort((a, b) => a[0] - b[0]))
      rows.push(
        [
          new Date(cast.time).toISOString(),
          cast.lat,
          cast.lng,
          quoted(sourceName(measured.source)),
          quoted(cast.station),
          quoted(cast.cruise),
          depth,
          ...values,
        ].join(",")
      )
  }
  return rows.join("\n")
}
