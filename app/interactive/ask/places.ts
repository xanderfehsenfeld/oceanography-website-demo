import {
  meantBy,
  namesOf,
  namesOfRiver,
  plainName,
  waterAtMouth,
  type River,
  type Scene,
} from "./scenes"
import type { OceanWaters } from "./waters"

/** A place that an answer names: waters, or a river by its mouth */
export interface Place {
  waters: string[]
  rivers: River[]
}

export interface Piece {
  text: string
  place: Place | null
}

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** With "the" where a sentence needs it: "the Strait of Georgia", "the
 * Washington shelf", but "Hood Canal" and "North Bay near Washington shelf" */
export const inText = (water: string) =>
  /^(The|Strait of|Open ocean) |^(?!.* near ).* (shelf|Narrows|Rapids|[Ee]stuary|River)$/.test(
    water
  )
    ? `the ${water.replace(/^The /, "").replace(/^Open/, "open")}`
    : water

/** Finds the waters and rivers that a text names, with a capital */
export function placeFinder(
  waters: OceanWaters,
  rivers: readonly River[],
  /** The id of the water picked on the map */
  picked?: string
) {
  const places = new Map<string, Place>()
  for (const [name, ids] of namesOf(waters))
    places.set(name, { waters: meantBy(name, ids, waters, picked), rivers: [] })
  for (const river of rivers) {
    for (const known of namesOfRiver(river[0])) {
      const place = places.get(known.toLowerCase())
      places.set(known.toLowerCase(), {
        waters: place?.waters ?? [],
        rivers: [...(place?.rivers ?? []), river],
      })
    }
  }
  const pattern = new RegExp(
    `(?<![\\p{L}\\d])(?:${[...places.keys()]
      .sort((a, b) => b.length - a.length)
      .map(escaped)
      .join("|")})(?![\\p{L}\\d])`,
    "giu"
  )
  return (text: string): Piece[] => {
    const pieces: Piece[] = []
    let end = 0
    for (const match of text.matchAll(pattern)) {
      const [name] = match
      const place = places.get(name.toLowerCase())
      // "a deep bay" is not Deep Bay
      if (!place || !/^\p{Lu}/u.test(name)) continue
      if (match.index > end)
        pieces.push({ text: text.slice(end, match.index), place: null })
      pieces.push({ text: name, place })
      end = match.index + name.length
    }
    if (end < text.length) pieces.push({ text: text.slice(end), place: null })
    return pieces
  }
}

/** The scene that goes to a place: for a river, to the water it flows into */
export function sceneOfPlace(
  name: string,
  { waters: ids, rivers }: Place,
  all: OceanWaters
): Scene {
  const mouths = rivers.flatMap((river) => waterAtMouth(river, all)?.id ?? [])
  return {
    key: `place-${name}`,
    id: 0,
    layer: "place",
    water: name,
    waters: ids.length ? ids : [...new Set(mouths)],
    ...(rivers.length && {
      rivers: rivers.map(([river, ...at]): River => [plainName(river), ...at]),
    }),
  }
}
