"use client"

import useSWRImmutable from "swr/immutable"

import type { OceanKey } from "@/lib/ocean/fetchers"

/**
 * SWR for ocean data. The files never change, so no revalidation; the global
 * fetcher (providers/swr) dispatches ["ocean", ...] keys to oceanFetcher.
 */
export function useOcean<T>(key: OceanKey | null) {
  return useSWRImmutable<T>(key)
}

/** "February 2015" style label for a month index from a start year. */
export function monthLabel(startYear: number, index: number) {
  const date = new Date(Date.UTC(startYear, index, 1))
  return date.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

/** The same for a time on a chart's axis */
export const formatMonthTime = (t: number) => {
  const d = new Date(t)
  return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
}

export const signed = (v: number, digits = 1) =>
  `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(digits)}`
