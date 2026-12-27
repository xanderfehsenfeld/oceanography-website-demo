import { useState } from "react"

/** A buoy, and what it measures just now (live_buoys in backend/world/ask/tools.py) */
export interface Buoy {
  name: string
  lat: number
  lng: number
  /** When it measured, an ISO time */
  at: string
  /** The shallowest value of each variable, and LiveOcean's for the same place
   * and hour */
  values: {
    variable: "temp" | "salt" | "oxygen"
    /** Metres */
    deep: number
    measured: number
    model: number
  }[]
}

const escaped = (name: string) =>
  name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]")

export interface BuoyPiece {
  text: string
  buoy: Buoy | null
}

/**
 * Finds the buoys that a text names: "the New Dungeness buoy", "the buoy at
 * New Dungeness" or, where there is only one, "the buoy".
 */
export function findBuoys(text: string, buoys: readonly Buoy[]): BuoyPiece[] {
  if (!buoys.length) return [{ text, buoy: null }]
  const patterns = buoys.map(({ name }) => {
    // "Cha'ba buoy off La Push" is the Cha'ba buoy
    const own = escaped(name.replace(/ buoy\b.*/, ""))
    return `${escaped(name)}|${own} buoy|buoy (?:at|in|near|off|on) (?:the )?${own}`
  })
  if (buoys.length === 1) patterns[0] += "|buoy"
  const pattern = new RegExp(
    `(?<![\\p{L}\\d])(?:${patterns.map((p) => `(${p})`).join("|")})(?![\\p{L}\\d])`,
    "giu"
  )
  const pieces: BuoyPiece[] = []
  let end = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > end)
      pieces.push({ text: text.slice(end, match.index), buoy: null })
    const which = match.slice(1).findIndex((found) => found !== undefined)
    pieces.push({ text: match[0], buoy: buoys[which] })
    end = match.index + match[0].length
  }
  if (end < text.length) pieces.push({ text: text.slice(end), buoy: null })
  return pieces
}

/** The buoys on the map: none until the reader takes an interest in one */
export interface ShownBuoys {
  /** Looked at since the last question: these stay, as small dots */
  seen: Buoy[]
  /** Pointed at, in the answer or on the map */
  pointed: Buoy | null
  /** Clicked: what it measures stays in view */
  open: Buoy | null
}
const NONE: ShownBuoys = { seen: [], pointed: null, open: null }

const withIt = (seen: Buoy[], buoy: Buoy) =>
  seen.some(({ name }) => name === buoy.name) ? seen : [...seen, buoy]

export function useBuoys() {
  const [shown, setShown] = useState(NONE)
  return {
    shown,
    /** Shows it while it is pointed at */
    point: (pointed: Buoy | null) =>
      setShown((shown) => ({ ...shown, pointed })),
    /** Leaves its dot on the map */
    keep: (buoy: Buoy) =>
      setShown((shown) => ({ ...shown, seen: withIt(shown.seen, buoy) })),
    /** Opens it or, if it is open, closes it */
    toggle: (buoy: Buoy) =>
      setShown(({ seen, open }) => {
        const closes = open?.name === buoy.name
        return {
          seen: withIt(seen, buoy),
          open: closes ? null : buoy,
          pointed: null,
        }
      }),
    clear: () => setShown(NONE),
  }
}
