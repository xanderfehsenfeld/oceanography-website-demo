import { describe, expect, test } from "vitest"

import { highlightWords, normaliseText, parseQuery, tokenize } from "../query"

const alternatives = (text: string) =>
  parseQuery(text).units.map((unit) => unit.alternatives)

describe("parseQuery", () => {
  test("normalises case, punctuation and accents", () => {
    expect(normaliseText("  Juan de Fuca’s  Río! ")).toBe("juan de fucas rio")
  })

  test("expands an abbreviation to its plain name and back", () => {
    expect(alternatives("SST")[0]).toEqual(
      expect.arrayContaining(["sst", "sea surface temperature"])
    )
    expect(alternatives("nitrate")[0]).toContain("no3")
    expect(alternatives("chl")[0]).toEqual(
      expect.arrayContaining(["chlorophyll", "phytoplankton"])
    )
    expect(alternatives("HAB")[0]).toContain("harmful algal bloom")
    expect(alternatives("TIC")[0]).toContain("dic")
  })

  test("treats a phrase with synonyms as one unit", () => {
    const units = parseQuery("sea surface temperature anomalies").units

    expect(units.map((unit) => unit.original)).toEqual([
      "sea surface temperature",
      "anomalies",
    ])
    expect(units[0].alternatives).toContain("sst")
  })

  test("reads DO as dissolved oxygen in a keyword query", () => {
    expect(alternatives("DO")).toEqual([["dissolved oxygen"]])
    expect(alternatives("bottom DO")).toEqual([
      ["bottom"],
      ["dissolved oxygen"],
    ])
  })

  test("does not read the verb in a sentence as DO", () => {
    const units = parseQuery("how do I download the data").units

    expect(units.map((unit) => unit.original)).toEqual(["download", "data"])
  })

  test("never expands a plain name into an ambiguous abbreviation", () => {
    expect(alternatives("dissolved oxygen")).toEqual([["dissolved oxygen"]])
  })

  test("maps low oxygen to hypoxia", () => {
    expect(alternatives("low oxygen")[0]).toContain("hypoxia")
  })

  test("keeps the words when a query is only stop words", () => {
    expect(parseQuery("where is it").units).toHaveLength(3)
  })

  test("accepts a custom synonym list", () => {
    const units = parseQuery("ctd cast", [{ terms: ["ctd", "profile"] }]).units

    expect(units[0].alternatives).toEqual(["ctd", "profile"])
    expect(units[1].alternatives).toEqual(["cast"])
  })

  test("lists every word worth marking, synonyms included", () => {
    expect(highlightWords(parseQuery("bottom DO"))).toEqual([
      "bottom",
      "dissolved",
      "oxygen",
    ])
  })
})

describe("tokenize", () => {
  test("folds plurals, and leaves typos one edit from the word meant", () => {
    expect(tokenize("Tides and estuaries")).toEqual(["tide", "and", "estuary"])
    expect(tokenize("salinty")).toEqual(["salinty"])
    expect(tokenize("hypoxia bass")).toEqual(["hypoxia", "bass"])
  })
})
