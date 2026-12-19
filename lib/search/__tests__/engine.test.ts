import { beforeAll, describe, expect, test } from "vitest"

import { createEngine, type SearchEngine } from "../engine"
import { editDistance, toleranceFor } from "../levenshtein"
import type { SearchRecord } from "../types"

const record = (
  id: string,
  title: string,
  body: string,
  extra: Partial<SearchRecord> = {}
): SearchRecord => ({
  id,
  url: id,
  type: "article",
  title,
  breadcrumb: [],
  keywords: [],
  body,
  ...extra,
})

const records: SearchRecord[] = [
  record("/tides", "How Tides Work", "Tides are caused by the moon and sun."),
  record(
    "/tides#spring-neap",
    "How Tides Work",
    "Larger tidal range at full moon.",
    { section: "Spring and neap" }
  ),
  record(
    "/oxygen",
    "Bottom Oxygen",
    "Dissolved oxygen below 2 mg/L is called hypoxia. Crabs are affected."
  ),
  record(
    "/salinity",
    "Puget Sound Surface Salinity",
    "The colour shows the salinity of surface waters in Puget Sound."
  ),
  record(
    "/drifters",
    "Drifters: Puget Sound",
    "Tracks of simulated surface drifters.",
    { type: "tool" }
  ),
  record("/data", "Data Access", "Model output is available for download."),
  record("/mentions", "Notes", "See the data access page and the tides page."),
]

const ids = async (engine: SearchEngine, text: string) =>
  (await engine.keyword(text)).hits.map((hit) => hit.id)

describe("search engine", () => {
  let engine: SearchEngine

  beforeAll(async () => {
    engine = await createEngine(records)
  })

  test("finds a word from its first letters", async () => {
    expect(await ids(engine, "hyp")).toEqual(["/oxygen"])
    expect((await ids(engine, "d")).length).toBeGreaterThan(0)
  })

  test("tolerates one typo, and two in a long word", async () => {
    expect((await ids(engine, "salinty"))[0]).toBe("/salinity")
    expect((await ids(engine, "driffters"))[0]).toBe("/drifters")
    expect((await ids(engine, "disolvd oxygen"))[0]).toBe("/oxygen")
  })

  test("counts two swapped letters as one typo", async () => {
    expect((await ids(engine, "hypoxai"))[0]).toBe("/oxygen")
  })

  test("puts an exact title match first", async () => {
    expect((await ids(engine, "data access"))[0]).toBe("/data")
    expect((await ids(engine, "How Tides Work"))[0]).toBe("/tides")
  })

  test("ranks records with all the words above those with some", async () => {
    expect((await ids(engine, "salinity puget sound"))[0]).toBe("/salinity")
  })

  test("expands abbreviations", async () => {
    expect((await ids(engine, "DO"))[0]).toBe("/oxygen")
  })

  test("returns marked snippets and a spelling suggestion", async () => {
    const { hits, suggestion } = await engine.keyword("salinty")
    const { text, ranges } = hits[0].snippet

    expect(ranges.map(([start, end]) => text.slice(start, end))).toContain(
      "salinity"
    )
    expect(suggestion).toBe("salinity")
  })

  test("returns nothing, with no suggestion, for nonsense", async () => {
    expect(await engine.keyword("zzzzqqqq")).toEqual({ hits: [] })
    expect(await engine.keyword("   ")).toEqual({ hits: [] })
  })

  test("lists at most two results from one page", async () => {
    const many = await createEngine(
      Array.from({ length: 6 }, (_, index) =>
        record(`/long#part-${index}`, "Long", "upwelling of deep water", {
          url: `/long#part-${index}`,
          section: `Part ${index}`,
        })
      )
    )

    expect((await many.keyword("upwelling")).hits).toHaveLength(2)
  })
})

describe("hybrid ranking", () => {
  // Two made-up dimensions: [about oxygen, about tides]
  const embedded = ["/tides", "/oxygen", "/data", "/mentions"]
  const rows = [
    [0, 127],
    [127, 0],
    [20, 20],
    [90, 90],
  ]
  const options = { textWeight: 0.4, minSimilarity: 0.3 }

  const withVectors = async () => {
    const engine = await createEngine(records)
    engine.setVectors(new Int8Array(rows.flat()), 2, embedded, options)
    return engine
  }

  test("is the keyword ranking until vectors are set", async () => {
    const engine = await createEngine(records)
    expect(engine.hasVectors()).toBe(false)

    const hybrid = await engine.hybrid("tides", new Float32Array([0, 1]))
    expect(hybrid.map((hit) => hit.id)).toEqual(await ids(engine, "tides"))
  })

  test("finds a record that shares the meaning but no word", async () => {
    const engine = await withVectors()
    expect(await ids(engine, "suffocating animals")).toEqual([])

    const hits = await engine.hybrid(
      "suffocating animals",
      new Float32Array([1, 0])
    )
    expect(hits[0]).toMatchObject({ id: "/oxygen", via: "semantic" })
  })

  test("leaves out records below the similarity floor", async () => {
    const engine = await withVectors()
    const hits = await engine.hybrid(
      "suffocating animals",
      new Float32Array([1, 0])
    )
    // /data scores 20/127 = 0.16, and /tides 0
    expect(hits.map((hit) => hit.id)).not.toContain("/data")
    expect(hits.map((hit) => hit.id)).not.toContain("/tides")
  })

  test("lets meaning lift a record above a better word match", async () => {
    const engine = await withVectors()
    expect((await ids(engine, "data access page"))[0]).toBe("/data")

    const hits = await engine.hybrid(
      "data access page",
      new Float32Array([0.7, 0.7])
    )
    expect(hits[0]).toMatchObject({ id: "/mentions", via: "both" })
  })

  test("keeps an exact title first whatever the vectors say", async () => {
    const engine = await withVectors()
    const hits = await engine.hybrid("data access", new Float32Array([1, 0]))
    expect(hits[0].id).toBe("/data")
  })
})

describe("editDistance", () => {
  test("counts edits, with a swap as one", () => {
    expect(editDistance("salinty", "salinity", 2)).toBe(1)
    expect(editDistance("hypoxai", "hypoxia", 2)).toBe(1)
    expect(editDistance("tide", "tide", 2)).toBe(0)
    expect(editDistance("tide", "ocean", 2)).toBe(3)
  })

  test("allows one edit, two for eight letters or more, none for tiny words", () => {
    expect(toleranceFor("do")).toBe(0)
    expect(toleranceFor("salinty")).toBe(1)
    expect(toleranceFor("driffters")).toBe(2)
  })
})
