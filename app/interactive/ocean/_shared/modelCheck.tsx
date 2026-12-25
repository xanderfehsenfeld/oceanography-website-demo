import Link from "next/link"

import type { CheckBand, CheckField } from "@/lib/ocean/model-check"
import type { CheckSpec } from "@/components/map/model-check"
import { Measure } from "@/components/settings/measure"

/** The forecast's levels, as the bands the measurements are kept in */
const BAND_OF_LEVEL: Record<string, CheckBand> = {
  surface: "surface",
  "10": "upper",
  "30": "mid",
  "100": "deep",
  bottom: "bottom",
}

const MEASURED = new Set<string>([
  "temp",
  "salt",
  "oxygen",
  "NO3",
] satisfies CheckField[])

const testsLink = (
  <Link href="/docs/aboutthemodel/how_we_test_it" className="underline">
    LiveOcean&rsquo;s tests
  </Link>
)
const biasLink = (
  <Link href="/docs/aboutthemodel/data_access" className="underline">
    LiveOcean&rsquo;s notes
  </Link>
)

/** Why a variable that no cast measured is not checked, and what is known */
function unmeasured(variable: string) {
  if (variable === "phytoplankton")
    return (
      <>
        <strong>Not checked here.</strong> {testsLink} found larger errors in
        chlorophyll than in temperature or salinity.
      </>
    )
  if (variable === "zeta")
    return (
      <>
        <strong>Not checked here.</strong> At Seattle it is typically within{" "}
        <Measure of={23} unit="cm" /> of the NOAA tide gauge, according to{" "}
        {testsLink}.
      </>
    )
  if (variable === "PH" || variable === "ARAG")
    return (
      <>
        <strong>Model issue: likely too low in the Salish Sea.</strong>{" "}
        According to {biasLink}, the model has a little too much inorganic
        carbon there, which lowers{" "}
        {variable === "PH" ? "pH" : "aragonite saturation"}.
      </>
    )
  return null
}

/**
 * The forecast runs a newer version of the model than the casts were
 * compared with. How the two differ: "The check" in
 * backend/oceanpipe/README.md.
 */
function newerModel(variable: string, level: string) {
  if (variable === "NO3")
    return "The forecast's newer model has less nitrate, so the error may be smaller now."
  if (variable === "oxygen" && level === "surface")
    return "The forecast's newer model has more surface oxygen in Puget Sound."
  return undefined
}

/** What a page's field is checked against (see FieldMap's `check`). */
export function checkSpec({
  variable,
  level = "surface",
  month,
  isForecast = false,
  note,
}: {
  variable: string
  level?: string
  /** 1 to 12 */
  month?: number
  isForecast?: boolean
  note?: string
}): CheckSpec {
  const band = BAND_OF_LEVEL[level]
  if (!MEASURED.has(variable) || !band)
    return { question: null, note: unmeasured(variable) }
  return {
    question: { field: variable as CheckField, band, month },
    note: isForecast ? newerModel(variable, level) : note,
    olderModel: isForecast,
  }
}

/** For currents and drifters, which the casts say nothing about */
export const DRIFT_CHECK = (
  <>
    <strong>Currents not checked here.</strong> The tides that drive them are
    close: sea level at Seattle is typically within{" "}
    <Measure of={23} unit="cm" /> of the NOAA gauge, according to {testsLink}.
  </>
)
