"use client"

import { fetchSstAnomalyYear } from "@/lib/ocean/fetchers"

import { useYearFiles } from "../_shared/useYearFiles"

/**
 * Every year's anomaly frames, each filled in as it arrives (undefined until
 * then), so charts can draw the years they have instead of waiting for all
 * ~8 MB.
 */
export function useSstYears(count: number): (Uint8Array | undefined)[] {
  // The map's own request for the current year reports errors
  return useYearFiles(count, fetchSstAnomalyYear).years
}
