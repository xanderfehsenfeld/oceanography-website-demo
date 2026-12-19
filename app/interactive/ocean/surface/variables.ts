import type { SequentialName } from "@/lib/ocean/colormap"

export interface SurfaceVariable {
  id: string
  label: string
  /** short name for compact controls */
  short: string
  units: string
  ramp: SequentialName
  /** default colour range: roughly the 1st-99th percentile of the data */
  range: [number, number]
  transform: "linear" | "log1p"
  digits: number
  /** extra text after a value, e.g. a unit conversion */
  extra?: (v: number) => string
}

export const SURFACE_VARIABLES: SurfaceVariable[] = [
  {
    id: "temp",
    label: "Temperature",
    short: "Temp",
    units: "°C",
    ramp: "oranges",
    range: [6, 20],
    transform: "linear",
    digits: 1,
  },
  {
    id: "salt",
    label: "Salinity",
    short: "Salt",
    units: "psu",
    ramp: "blues",
    range: [20, 34],
    transform: "linear",
    digits: 1,
  },
  {
    id: "oxygen",
    label: "Dissolved oxygen",
    short: "Oxygen",
    units: "mmol/m³",
    ramp: "purples",
    range: [180, 380],
    transform: "linear",
    digits: 0,
    // 1 mmol O2 = 32 mg, so mmol/m³ × 0.032 = mg/L
    extra: (v) => ` (${(v * 0.032).toFixed(1)} mg/L)`,
  },
  {
    id: "phytoplankton",
    label: "Phytoplankton",
    short: "Phyto",
    units: "mmol N/m³",
    ramp: "greens",
    range: [0, 15],
    transform: "log1p",
    digits: 2,
  },
  {
    id: "NO3",
    label: "Nitrate",
    short: "Nitrate",
    units: "mmol N/m³",
    ramp: "tealblues",
    range: [0, 32],
    transform: "linear",
    digits: 1,
  },
]

export const variableById = (id: string) =>
  SURFACE_VARIABLES.find((v) => v.id === id) ?? SURFACE_VARIABLES[0]
