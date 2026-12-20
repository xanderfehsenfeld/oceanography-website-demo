import { describe, expect, test } from "vitest"

import { buildSnippet, findMatches } from "../snippet"

const marked = (snippet: { text: string; ranges: [number, number][] }) =>
  snippet.ranges.map(([start, end]) => snippet.text.slice(start, end))

describe("findMatches", () => {
  test("marks whole words, prefixes and plurals", () => {
    const text = "Tides are large; the tidal range and one tide."

    expect(marked({ text, ranges: findMatches(text, ["tide"]) })).toEqual([
      "Tides",
      "tide",
    ])
    expect(marked({ text, ranges: findMatches(text, ["tid"]) })).toEqual([
      "Tides",
      "tidal",
      "tide",
    ])
  })

  test("marks a near spelling only for words given as misspelt", () => {
    const text = "Surface salinity in Puget Sound."
    const ranges = findMatches(text, ["salinty", "pound"], ["salinty"])

    // "pound" is one edit from "Sound" but was not misspelt: no mark
    expect(marked({ text, ranges })).toEqual(["salinity"])
  })

  test("returns ranges in order, without overlaps", () => {
    const text = "low oxygen and lower oxygen"
    const ranges = findMatches(text, ["oxygen", "low"])

    expect(ranges).toEqual([
      [0, 3],
      [4, 10],
      [15, 20],
      [21, 27],
    ])
  })
})

describe("buildSnippet", () => {
  const filler = "The model is run every day on a large computer. ".repeat(8)

  test("returns a short text whole", () => {
    const snippet = buildSnippet("Hypoxia develops in summer.", ["hypoxia"])

    expect(snippet.text).toBe("Hypoxia develops in summer.")
    expect(marked(snippet)).toEqual(["Hypoxia"])
  })

  test("cuts a window around the match and keeps the ranges aligned", () => {
    const text = `${filler}Below 2 mg/L it is called hypoxia and crabs suffer. ${filler}`
    const snippet = buildSnippet(text, ["hypoxia", "crabs"])

    expect(snippet.text.length).toBeLessThanOrEqual(170)
    expect(snippet.text.startsWith("… ")).toBe(true)
    expect(snippet.text.endsWith(" …")).toBe(true)
    expect(marked(snippet)).toEqual(["hypoxia", "crabs"])
  })

  test("starts where the query words are closest together", () => {
    const text = `Oxygen matters. ${filler}Low oxygen is hypoxia. ${filler}`
    const snippet = buildSnippet(text, ["low", "oxygen"])

    expect(snippet.text).toContain("Low oxygen is hypoxia")
  })

  test("falls back to the start of the text when nothing matches", () => {
    const snippet = buildSnippet(filler, ["nothing"])

    expect(snippet.text.startsWith("The model is run")).toBe(true)
    expect(snippet.ranges).toEqual([])
  })
})
