import { editDistance, toleranceFor } from "./levenshtein"

export interface Snippet {
  text: string
  /** [start, end) offsets into `text` of the words to mark. */
  ranges: [number, number][]
}

const WORD = /[\p{L}\p{N}]+/gu

// Good enough to mark "tides" for "tide": this is display, not matching
const singular = (word: string) =>
  word.length > 3 ? word.replace(/(es|s)$/, "") : word

function fold(word: string): string {
  return word.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
}

function matches(word: string, term: string, fuzzy: boolean): boolean {
  if (word.startsWith(term)) return true
  if (singular(word) === singular(term)) return true
  if (!fuzzy) return false
  const tolerance = toleranceFor(term)
  return tolerance > 0 && editDistance(word, term, tolerance) <= tolerance
}

/**
 * Offsets of the words in `text` that match a query word: by prefix or by
 * plural. Words in `misspelt` (query words the index has nowhere as typed)
 * also match within the typo tolerance.
 */
export function findMatches(
  text: string,
  terms: string[],
  misspelt: string[] = []
): [number, number][] {
  const loose = new Set(misspelt)
  const ranges: [number, number][] = []

  for (const match of text.matchAll(WORD)) {
    const word = fold(match[0])
    if (terms.some((term) => matches(word, term, loose.has(term)))) {
      ranges.push([match.index, match.index + match[0].length])
    }
  }

  return ranges
}

/**
 * A short excerpt of `text` around where the query words are densest, with
 * the ranges to mark. The component renders these as text and `<mark>`
 * elements; nothing here is HTML.
 */
export function buildSnippet(
  text: string,
  terms: string[],
  misspelt: string[] = [],
  maxLength = 160
): Snippet {
  const all = findMatches(text, terms, misspelt)

  if (text.length <= maxLength) return { text, ranges: all }

  // Start at the match that has the most other matches within the window
  let start = 0
  if (all.length > 0) {
    let best = -1
    for (const [from] of all) {
      const count = all.filter(
        ([s, e]) => s >= from && e <= from + maxLength * 0.75
      ).length
      if (count > best) {
        best = count
        start = from
      }
    }
    // Leave some words of lead-in before the first match
    start = Math.max(0, start - Math.floor(maxLength * 0.25))
  }

  let end = Math.min(text.length, start + maxLength)
  if (end === text.length) start = Math.max(0, end - maxLength)

  // Do not cut words in half
  if (start > 0) {
    const space = text.indexOf(" ", start)
    if (space !== -1 && space < start + 25) start = space + 1
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end)
    if (space > end - 25) end = space
  }

  const prefix = start > 0 ? "… " : ""
  const suffix = end < text.length ? " …" : ""
  const shift = prefix.length - start

  return {
    text: `${prefix}${text.slice(start, end)}${suffix}`,
    ranges: all
      .filter(([s, e]) => s >= start && e <= end)
      .map(([s, e]) => [s + shift, e + shift]),
  }
}
