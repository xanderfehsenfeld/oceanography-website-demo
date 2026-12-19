import { searchSynonyms, type SynonymGroup } from "@/settings/search-synonyms"

/**
 * One thing the query asks for: a word, or a phrase that has synonyms. A
 * record matches the unit if it matches any of the alternatives.
 */
export interface QueryUnit {
  /** As typed (lower case). */
  original: string
  /** `original`, then its synonyms. Each may be several words. */
  alternatives: string[]
}

export interface ParsedQuery {
  /** Lower case, punctuation removed, single spaces. */
  normalised: string
  units: QueryUnit[]
}

// Words that carry no meaning in a question typed as a sentence. Kept short:
// BM25 already gives common words little weight; this list mainly stops
// "how do I…" from being read as the abbreviation DO.
const STOP_WORDS = new Set(
  "a an and are as at be by can could do does for from how i if in into is it me my of on or should that the there this to was we what when where which who why will with would you your".split(
    " "
  )
)

export function normaliseText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/**
 * Folds a plural onto its singular ("tides" → "tide", "estuaries" →
 * "estuary"). Deliberately not a full stemmer: one that rewrites word
 * endings also rewrites typos, and then they are no longer one edit from
 * the word that was meant.
 */
export function stem(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`
  if (/(ss|us|is)$/.test(word)) return word
  return word.endsWith("s") ? word.slice(0, -1) : word
}

/** The index terms of a text: what Orama stores and what queries look up. */
export function tokenize(text: string): string[] {
  const normalised = normaliseText(text)
  return normalised ? normalised.split(" ").map(stem) : []
}

interface SynonymIndex {
  /** phrase (as words joined by a space) → what it expands to */
  expansions: Map<string, string[]>
  longest: number
}

function indexSynonyms(groups: SynonymGroup[]): SynonymIndex {
  const expansions = new Map<string, string[]>()
  let longest = 1

  const add = (key: string, others: string[]) => {
    const phrase = normaliseText(key)
    longest = Math.max(longest, phrase.split(" ").length)
    expansions.set(phrase, [
      ...(expansions.get(phrase) ?? []),
      ...others.map(normaliseText).filter((other) => other !== phrase),
    ])
  }

  for (const group of groups) {
    group.terms.forEach((term) => add(term, group.terms))
    group.from?.forEach((term) => add(term, group.terms))
  }

  return { expansions, longest }
}

const defaultIndex = indexSynonyms(searchSynonyms)

/**
 * Splits a query into units and adds synonyms (requirement 2.5).
 *
 * Phrases are matched longest first, so "sea surface temperature" is one
 * unit, not three. Stop words are dropped, unless nothing else is left.
 * A stop word that is also an abbreviation ("do") counts as the
 * abbreviation only when the query is not a sentence, that is, when it has
 * no other stop word: "bottom DO" yes, "how do I download" no.
 */
export function parseQuery(text: string, groups?: SynonymGroup[]): ParsedQuery {
  const { expansions, longest } = groups ? indexSynonyms(groups) : defaultIndex
  const normalised = normaliseText(text)
  const words = normalised ? normalised.split(" ") : []

  const stopCount = words.filter((word) => STOP_WORDS.has(word)).length
  const units: QueryUnit[] = []

  for (let i = 0; i < words.length; ) {
    let matched = false

    for (let size = Math.min(longest, words.length - i); size >= 1; size--) {
      const phrase = words.slice(i, i + size).join(" ")
      const synonyms = expansions.get(phrase)
      if (!synonyms) continue

      const ambiguous = size === 1 && STOP_WORDS.has(phrase)
      if (ambiguous && stopCount > 1) continue

      units.push({
        original: phrase,
        // "do" as an abbreviation means only what it stands for
        alternatives: ambiguous ? synonyms : [phrase, ...synonyms],
      })
      i += size
      matched = true
      break
    }
    if (matched) continue

    if (!STOP_WORDS.has(words[i])) {
      units.push({ original: words[i], alternatives: [words[i]] })
    }
    i++
  }

  // "where is it" and the like: better to search the words than nothing
  if (units.length === 0) {
    words.forEach((word) =>
      units.push({ original: word, alternatives: [word] })
    )
  }

  return { normalised, units }
}

/** Every word worth marking in a snippet for this query. */
export function highlightWords(query: ParsedQuery): string[] {
  const words = new Set<string>()
  for (const unit of query.units) {
    for (const alternative of unit.alternatives) {
      alternative.split(" ").forEach((word) => words.add(word))
    }
  }
  return [...words]
}
