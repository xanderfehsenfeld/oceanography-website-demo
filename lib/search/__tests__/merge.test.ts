import { describe, expect, test } from "vitest"

import type { SearchHit } from "../engine"
import { mergeResults } from "../merge"

const hit = (id: string, extra: Partial<SearchHit> = {}): SearchHit => ({
  id,
  url: id,
  type: "article",
  title: id,
  breadcrumb: [],
  snippet: { text: "", ranges: [] },
  score: 1,
  exactTitle: false,
  via: "keyword",
  ...extra,
})

const ids = (hits: SearchHit[]) => hits.map((it) => it.id)

describe("mergeResults", () => {
  const current = [hit("a"), hit("b"), hit("c"), hit("d")]
  const incoming = [
    hit("c", { via: "both" }),
    hit("x", { via: "semantic" }),
    hit("a"),
    hit("b"),
    hit("d"),
  ]

  test("takes the refined order when the visitor has not touched the list", () => {
    expect(ids(mergeResults(current, incoming, null))).toEqual(ids(incoming))
  })

  test("keeps everything down to the selected result where it is", () => {
    const merged = mergeResults(current, incoming, "b")

    expect(ids(merged).slice(0, 2)).toEqual(["a", "b"])
  })

  test("adds the refined results below the selection, in their order", () => {
    const merged = mergeResults(current, incoming, "b")

    expect(ids(merged)).toEqual(["a", "b", "c", "x", "d"])
  })

  test("does not list a result twice", () => {
    const merged = mergeResults(current, incoming, "d")

    expect(ids(merged)).toEqual(["a", "b", "c", "d", "x"])
  })

  test("uses the refined copy of a result it keeps in place", () => {
    const merged = mergeResults(current, incoming, "c")

    expect(merged[2].via).toBe("both")
  })

  test("replaces the list when the selected result is no longer in it", () => {
    expect(ids(mergeResults(current, incoming, "gone"))).toEqual(ids(incoming))
  })

  test("respects the limit", () => {
    expect(mergeResults(current, incoming, "b", 3)).toHaveLength(3)
  })
})
