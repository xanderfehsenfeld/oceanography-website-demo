/**
 * Shapes of the files written by the extraction pipeline (backend/oceanpipe)
 * into public/data/ocean. See backend/oceanpipe/README.md for the format.
 */

export interface Encoding {
  min: number
  max: number
  scale: "linear" | "log1p"
}

export interface Box {
  south: number
  north: number
  west: number
  east: number
}

export interface RegionDefinition {
  id: string
  label: string
  /** null for "Whole map" */
  box: Box | null
  /** [lng, lat] corners, for regions a box can't describe (then `box` is its extent) */
  polygon?: [number, number][]
}

export interface GridJson {
  nativeShape: [number, number]
  rowStart: number
  colStart: number
  /** cell-centre latitudes, south -> north */
  lat: number[]
  /** cell-centre longitudes, west -> east */
  lon: number[]
  regions: RegionDefinition[]
}

export interface SstAnomalyManifest {
  title: string
  model: string
  units: string
  start: { year: number; month: number }
  monthCount: number
  framesPerFile: number
  anomaly: { encoding: Encoding; files: string[] }
  climatology: { encoding: Encoding; file: string }
  regionSeries: Record<string, { anomaly: number[]; temperature: number[] }>
}

export interface HypoxiaManifest {
  title: string
  model: string
  /** units of the decoded frames (mg/L) */
  units: string
  /** the model's own units, as read from the source files */
  sourceUnits: string
  start: { year: number; month: number }
  monthCount: number
  framesPerFile: number
  oxygen: { encoding: Encoding; files: string[] }
  /** one frame: depth of the sea floor */
  depth: { encoding: Encoding; file: string; units: string }
  /** mg/L; every one is a bin edge of the oxygen encoding */
  thresholds: number[]
  regions: RegionDefinition[]
  areas: string
}

/** What "the bloom starts" means: backend/oceanpipe/bloom.py, DEFINITION. */
export interface BloomDefinition {
  /** centred running mean applied first, days */
  smoothDays: number
  /** the threshold is the year's median raised by this fraction */
  aboveMedian: number
  /** days in a row the smoothed series must stay above the threshold */
  persistDays: number
  /** [month, day], inclusive */
  windowStart: [number, number]
  windowEnd: [number, number]
}

export interface BloomManifest {
  title: string
  model: string
  variable: string
  longName: string
  /** the model's own units, as read from the source files */
  sourceUnits: string
  layer: string
  years: number[]
  definition: BloomDefinition
  /** frame byte for water where no start was found (255 is land) */
  noBloom: number
  /** share of water cells without a start, per year */
  noBloomFraction: number[]
  /** one frame per year; a byte is the day of year (1 = 1 January) */
  start: { encoding: Encoding; files: string[] }
  /** each cell's median start day over the years */
  median: { encoding: Encoding; file: string; minYears: number }
  /** the detection on the surface series' block averages, year-major */
  blocks: {
    blockSize: number
    rows: number
    cols: number
    start: string
    threshold: string
  }
  regions: RegionDefinition[]
  stats: string
}

export interface BloomTrend {
  n: number
  /** days per year; null with too few years */
  slope: number | null
  /** the slope is slope ± ci95 with 95% confidence */
  ci95: number | null
  /** the line's value at meanYear */
  intercept: number | null
  meanYear: number | null
  distinguishable: boolean
}

export interface BloomStats {
  units: string
  years: number[]
  /** by region id; one value per year (null where no cell has a start) */
  regions: Record<
    string,
    {
      cells: number
      median: (number | null)[]
      q25: (number | null)[]
      q75: (number | null)[]
      found: number[]
      trend: BloomTrend
    }
  >
}

export interface CurrentsManifest {
  title: string
  model: string
  /** units of the decoded components (m/s) */
  units: string
  /** which model layer: the last s_rho index is the surface */
  layer: { index: number; s_rho: number }
  start: { year: number; month: number }
  monthCount: number
  framesPerFile: number
  /** order of the byte planes in a frame */
  components: ["east", "north"]
  /** bytes sit sqrt(|v| / max) of the way from `zero` to 0 or 2 * zero */
  encoding: { scale: "signed-sqrt"; max: number; zero: number; noData: number }
  files: string[]
  /** the mean of each calendar month over the whole years of the record */
  climatology: {
    file: string
    frames: number
    years: number
    meanSpeed: number[]
  } | null
  /** percentiles of speed over all water cells and months, m/s */
  speed: { p50: number; p90: number; p99: number; max: number }
  /** mean speed over all water cells, per month, m/s */
  meanSpeed: number[]
}

export interface HypoxiaAreas {
  units: string
  thresholds: number[]
  /** by region id; `below[threshold]` has one area per month */
  regions: Record<string, { totalKm2: number; below: Record<string, number[]> }>
}

export interface SurfaceManifest {
  title: string
  model: string
  sourceBase: string
  /** ISO date of day 0 */
  start: string
  dayCount: number
  files: { path: string; start: string; days: number }[]
  nativeShape: [number, number]
  index: Record<string, string>
  variables: Record<string, { encoding: Encoding; series?: boolean }>
  series?: {
    blockSize: number
    tileSize: number
    blockRows: number
    blockCols: number
    path: string
    delta: boolean
  }
  regionSeries?: { regions: string[]; path: string; layout: "day-major" }
}

/** Two-byte linear encoding: 0..65534 onto [min, max], 65535 = no data. */
export interface Encoding16 {
  min: number
  max: number
  scale: "linear"
  bytes: 2
}

export type SectionVariable = "temp" | "salt" | "oxygen" | "along"

export interface SectionDefinition {
  id: string
  label: string
  /** what is at the first and the last station, in words */
  from: string
  to: string
  stationCount: number
  lengthKm: number
  /** per station: distance along the line, position, depth of the sea floor (m) */
  km: number[]
  lon: number[]
  lat: number[]
  seabed: number[]
  places: { name: string; km: number }[]
  /** file of float32 layer-centre depths, stations x layers */
  depths: string
  files: Record<SectionVariable, string>
  /** suggested colour range for each variable, and for its anomalies (+-) */
  ranges: Record<SectionVariable, [number, number]>
  anomalyRanges: Record<SectionVariable, number>
}

export interface SectionsManifest {
  title: string
  model: string
  start: { year: number; month: number }
  monthCount: number
  /** frames after the months in every file: the mean January, February, ... */
  climatologyFrames: number
  layers: number
  variables: Record<
    SectionVariable,
    { label: string; units: string; encoding: Encoding16 }
  >
  sections: SectionDefinition[]
}

/** One calendar month of the daily record. */
export interface FrameMonth {
  /** YYYY-MM */
  id: string
  /** index of its first day in the record */
  day: number
  days: number
}

/**
 * Daily surface fields at half resolution, one file per variable and month,
 * for playback (backend/oceanpipe/surface_frames.py).
 */
export interface SurfaceFramesManifest {
  title: string
  model: string
  /** ISO date of day 0 */
  start: string
  dayCount: number
  /** full-resolution cells per coarse cell side */
  factor: number
  /** coarse [rows, cols] */
  shape: [number, number]
  /** the site grid's [rows, cols] */
  fullShape: [number, number]
  layout: "day-major"
  /** every day after a file's first is its change from the day before, mod 256 */
  delta: boolean
  /** under surface/frames/, with {var} and {month} */
  path: string
  months: FrameMonth[]
  /** `months`: ids of the months that have a file */
  variables: Record<string, { encoding: Encoding; months: string[] }>
}
