import { create, insertMultiple, search } from "@orama/orama"

import { editDistance, toleranceFor } from "./levenshtein"
import { highlightWords, normaliseText, parseQuery, tokenize } from "./query"
import { buildSnippet, type Snippet } from "./snippet"
import type { SearchRecord, SearchRecordType } from "./types"

/** A result as the dialog shows it. */
export interface SearchHit {
  id: string
  url: string
  type: SearchRecordType
  title: string
  section?: string
  breadcrumb: string[]
  snippet: Snippet
  score: number
  /** The query is exactly this page's title: always listed first. */
  exactTitle: boolean
  /** Found by its words, by its meaning, or both. */
  via: "keyword" | "semantic" | "both"
}

export interface KeywordResponse {
  hits: SearchHit[]
  /** A nearby spelling of the query, when some word of it is found nowhere. */
  suggestion?: string
}

export interface SearchEngine {
  size: number
  keyword(text: string, limit?: number): Promise<KeywordResponse>
  /** Adds the embeddings: `data` holds `dimension` int8 values per id. */
  setVectors(
    data: Int8Array,
    dimension: number,
    ids: string[],
    options?: Partial<HybridOptions>
  ): void
  hasVectors(): boolean
  /** Keyword results re-ranked with meaning; `queryVector` is normalised. */
  hybrid(
    text: string,
    queryVector: ArrayLike<number>,
    limit?: number
  ): Promise<SearchHit[]>
}

const schema = {
  title: "string",
  pageTitle: "string",
  section: "string",
  keywords: "string",
  body: "string",
} as const

const PROPERTIES: (keyof typeof schema)[] = [
  "title",
  "pageTitle",
  "section",
  "keywords",
  "body",
]

// Requirement 2.4: title first, then headings and keywords, then body.
// `pageTitle` is the title repeated on a page's section records; it counts
// like body so a title query opens the page, not one of its sections.
const BOOST = { title: 3, pageTitle: 1, section: 2, keywords: 2, body: 1 }

// A word found only by correcting a typo counts for less than one as typed
const FUZZY_PENALTY = 0.8
// …and so does a word that only begins with what was typed ("go" → "Gordon")
const PREFIX_PENALTY = 0.5

// Stations are 41 near-identical one-line records; without this a query
// such as "puget sound" fills up with them ahead of pages about it.
const TYPE_WEIGHT: Partial<Record<SearchRecordType, number>> = { station: 0.6 }

/** How meaning is weighed against words; set per model on the eval set. */
export interface HybridOptions {
  /** Share of the score that comes from the words (the rest from meaning). */
  textWeight: number
  /** Cosine similarity below which a record is not "about the same thing". */
  minSimilarity: number
}

const SINGLE_WORD_TEXT_WEIGHT = 0.8

const DEFAULT_HYBRID: HybridOptions = { textWeight: 0.7, minSimilarity: 0.3 }

const MAX_PER_PAGE = 2
const MAX_STATIONS = 3
const DEFAULT_LIMIT = 10

const pageOf = (url: string) => url.split(/[?#]/)[0]

interface Scored {
  record: SearchRecord
  score: number
  tier: number
  matched: number
}

export async function createEngine(
  records: SearchRecord[]
): Promise<SearchEngine> {
  const db = create({
    schema,
    components: {
      // Our own word splitting, so that the query side (synonyms, snippet
      // marks, exact-or-prefix checks) sees exactly the terms Orama indexed
      tokenizer: {
        language: "english",
        normalizationCache: new Map(),
        tokenize: (raw: string) => tokenize(raw),
      },
    },
  })

  await insertMultiple(
    db,
    records.map((record) => ({
      id: record.id,
      // Only a page's own record carries the boosted title
      title: record.section || record.id !== record.url ? "" : record.title,
      pageTitle: record.title,
      section: record.section ?? "",
      keywords: record.keywords.join(", "),
      body: record.body,
    }))
  )

  const byId = new Map(records.map((record) => [record.id, record]))

  // The whole terms of each record, to tell "tide" from "tidewater"
  const termsOf = new Map(
    records.map((record) => [
      record.id,
      new Set(
        tokenize(
          [
            record.title,
            record.section ?? "",
            record.keywords.join(" "),
            record.body,
          ].join(" ")
        )
      ),
    ])
  )

  // Every word of the site, for "did you mean"
  const vocabulary = new Map<string, number>()
  for (const record of records) {
    const text = [
      record.title,
      record.section ?? "",
      record.keywords.join(" "),
      record.body,
    ].join(" ")
    for (const word of normaliseText(text).split(" ")) {
      if (word.length > 2) vocabulary.set(word, (vocabulary.get(word) ?? 0) + 1)
    }
  }

  const nearestWord = (
    word: string,
    max = Math.max(toleranceFor(word) + 1, 2)
  ): string | undefined => {
    if (vocabulary.has(word)) return word
    let best: { word: string; distance: number; count: number } | undefined
    for (const [candidate, count] of vocabulary) {
      const distance = editDistance(word, candidate, max)
      if (distance > max) continue
      if (
        !best ||
        distance < best.distance ||
        (distance === best.distance && count > best.count)
      ) {
        best = { word: candidate, distance, count }
      }
    }
    return best?.word
  }

  /** Records containing one term (or one beginning with it), with scores. */
  const lookUp = async (
    term: string,
    tolerance: number
  ): Promise<Map<string, number>> => {
    const results = await search(db, {
      term,
      properties: PROPERTIES,
      boost: BOOST,
      tolerance,
      limit: records.length,
    })
    return new Map(
      results.hits.map((hit) => {
        const whole = tolerance > 0 || termsOf.get(hit.id)?.has(term)
        return [hit.id, whole ? hit.score : hit.score * PREFIX_PENALTY]
      })
    )
  }

  const rank = async (text: string) => {
    const query = parseQuery(text)
    const totals = new Map<string, { score: number; matched: number }>()
    const unknown: string[] = []

    const cache = new Map<string, Promise<Map<string, number>>>()
    const lookUpOnce = (term: string) => {
      if (!cache.has(term)) cache.set(term, lookUp(term, 0))
      return cache.get(term)!
    }

    // A phrase matches a record that has every word of it. Its score is the
    // mean over the words, so "sea surface temperature" does not outweigh
    // "sst" merely by being three words.
    const lookUpPhrase = async (phrase: string) => {
      const terms = tokenize(phrase)
      const perTerm = await Promise.all(terms.map(lookUpOnce))
      const scores = new Map<string, number>()
      for (const [id, score] of perTerm[0] ?? []) {
        let sum = score
        for (let i = 1; i < perTerm.length && sum >= 0; i++) {
          const other = perTerm[i].get(id)
          sum = other === undefined ? -1 : sum + other
        }
        if (sum >= 0) scores.set(id, sum / terms.length)
      }
      return scores
    }

    for (const unit of query.units) {
      // Best alternative per record: a synonym is another way to say the
      // same thing, not a second thing to find
      const best = new Map<string, number>()
      const collect = (scores: Map<string, number>, factor = 1) => {
        for (const [id, score] of scores) {
          best.set(id, Math.max(best.get(id) ?? 0, score * factor))
        }
      }

      for (const alternative of unit.alternatives) {
        collect(await lookUpPhrase(alternative))
      }

      // Typo tolerance only for a word found nowhere as typed, so a correct
      // word is never diluted by its near neighbours ("low" → "flow", "how")
      if (best.size === 0) {
        unknown.push(unit.original)
        const tolerance = toleranceFor(unit.original)
        if (tolerance > 0 && !unit.original.includes(" ")) {
          const [term] = tokenize(unit.original)
          collect(await lookUp(term, tolerance), FUZZY_PENALTY)

          // Orama counts two swapped letters as two edits; we count one
          if (best.size === 0) {
            const swapped = nearestWord(unit.original, tolerance)
            if (swapped) {
              collect(await lookUpPhrase(swapped), FUZZY_PENALTY)
            }
          }
        }
      }

      for (const [id, score] of best) {
        const total = totals.get(id) ?? { score: 0, matched: 0 }
        total.score += score
        total.matched += 1
        totals.set(id, total)
      }
    }

    const unitCount = Math.max(query.units.length, 1)
    const scored: Scored[] = []

    for (const [id, { score, matched }] of totals) {
      const record = byId.get(id)
      if (!record) continue

      // Records with all the query's words come well before those with some
      const coverage = (matched / unitCount) ** 2
      const isPage = !record.section && record.id === record.url
      const tier =
        isPage && normaliseText(record.title) === query.normalised
          ? 2
          : record.section && normaliseText(record.section) === query.normalised
            ? 1
            : 0

      scored.push({
        record,
        score: score * coverage * (TYPE_WEIGHT[record.type] ?? 1),
        tier,
        matched,
      })
    }

    scored.sort((a, b) => b.tier - a.tier || b.score - a.score)

    let suggestion: string | undefined
    if (unknown.length > 0) {
      const words = query.normalised.split(" ").map((word) => {
        if (!unknown.includes(word)) return word
        return nearestWord(word)
      })
      const corrected = words.every(Boolean) ? words.join(" ") : undefined
      if (corrected && corrected !== query.normalised) suggestion = corrected
    }

    return { query, scored, suggestion, unknown }
  }

  const toHits = (
    scored: (Scored & { via?: SearchHit["via"] })[],
    terms: string[],
    misspelt: string[],
    limit: number
  ): SearchHit[] => {
    const perPage = new Map<string, number>()
    const hits: SearchHit[] = []

    for (const { record, score, tier, via } of scored) {
      const page = pageOf(record.url)
      const count = perPage.get(page) ?? 0
      // A long article, or the stations, should not crowd everything else out
      const most = record.type === "station" ? MAX_STATIONS : MAX_PER_PAGE
      if (count >= most) continue
      perPage.set(page, count + 1)

      hits.push({
        id: record.id,
        url: record.url,
        type: record.type,
        title: record.title,
        section: record.section,
        breadcrumb: record.breadcrumb,
        snippet: buildSnippet(record.body, terms, misspelt),
        score,
        exactTitle: tier === 2,
        via: via ?? "keyword",
      })
      if (hits.length >= limit) break
    }

    return hits
  }

  let vectors: {
    data: Int8Array
    dimension: number
    ids: string[]
    options: HybridOptions
  } | null = null

  return {
    size: records.length,

    async keyword(text, limit = DEFAULT_LIMIT) {
      if (!normaliseText(text)) return { hits: [] }
      const { query, scored, suggestion, unknown } = await rank(text)
      return {
        hits: toHits(scored, highlightWords(query), unknown, limit),
        suggestion,
      }
    },

    setVectors(data, dimension, ids, options) {
      vectors = {
        data,
        dimension,
        ids,
        options: { ...DEFAULT_HYBRID, ...options },
      }
    },

    hasVectors: () => vectors !== null,

    async hybrid(text, queryVector, limit = DEFAULT_LIMIT) {
      const { query, scored, unknown } = await rank(text)
      const terms = highlightWords(query)
      if (!vectors) return toHits(scored, terms, unknown, limit)

      const { data, dimension, ids } = vectors
      const { minSimilarity } = vectors.options
      // One word says little about meaning, and is often still being typed:
      // there the words decide and meaning only breaks ties and fills in
      const textWeight =
        query.units.length > 1
          ? vectors.options.textWeight
          : Math.max(vectors.options.textWeight, SINGLE_WORD_TEXT_WEIGHT)
      const similarity = new Map<string, number>()
      for (let row = 0; row < ids.length; row++) {
        let dot = 0
        const offset = row * dimension
        for (let i = 0; i < dimension; i++) {
          dot += data[offset + i] * queryVector[i]
        }
        // Rows are unit vectors scaled to int8
        similarity.set(ids[row], dot / 127)
      }

      const topScore = scored[0]?.score ?? 0
      const topSimilarity = Math.max(...similarity.values(), minSimilarity)
      const span = Math.max(topSimilarity - minSimilarity, 1e-6)
      const meaning = (id: string) =>
        Math.max(0, ((similarity.get(id) ?? 0) - minSimilarity) / span)

      const keywordIds = new Set(scored.map((it) => it.record.id))
      const merged: (Scored & { via: SearchHit["via"] })[] = scored.map(
        (it) => {
          const semantic = meaning(it.record.id)
          return {
            ...it,
            score:
              textWeight * (it.score / topScore) + (1 - textWeight) * semantic,
            via: semantic > 0 ? "both" : "keyword",
          }
        }
      )

      for (const [id, value] of similarity) {
        if (keywordIds.has(id) || value < minSimilarity) continue
        const record = byId.get(id)
        if (!record) continue
        merged.push({
          record,
          score: (1 - textWeight) * meaning(id),
          tier: 0,
          matched: 0,
          via: "semantic",
        })
      }

      merged.sort((a, b) => b.tier - a.tier || b.score - a.score)
      return toHits(merged, terms, unknown, limit)
    },
  }
}
