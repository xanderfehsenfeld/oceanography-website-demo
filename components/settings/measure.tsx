"use client"

import type { ReactNode } from "react"

import { wordedMeasure } from "@/lib/units"

import { useUnitSystem } from "./unit-system"

/**
 * A measure in a sentence, in the reader's units: `<Measure of={200}
 * unit="m" />` is "200 m" or "656 ft". Several are listed: "10 to 200 m".
 */
export function Measure({
  of,
  unit,
  isDifference,
  joint,
}: {
  of: number | number[]
  /** the metric unit `of` is in */
  unit: string
  /** temperatures: how much warmer, not how warm */
  isDifference?: boolean
  /** the word before the last of several */
  joint?: string
}) {
  return wordedMeasure(of, unit, useUnitSystem(), isDifference, joint)
}

/** Words that go with one system or the other, such as "a few kilometres" */
export function ByUnits({
  metric,
  imperial,
}: {
  metric: ReactNode
  imperial: ReactNode
}) {
  return useUnitSystem() === "imperial" ? imperial : metric
}
