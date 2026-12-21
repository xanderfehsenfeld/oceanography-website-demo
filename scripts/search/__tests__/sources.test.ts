// @vitest-environment node
import { gzipSync } from "zlib"

import { beforeAll, describe, expect, test } from "vitest"

import { PageRoutes } from "@/lib/pageroutes"
import type { SearchRecord } from "@/lib/search/types"
import stations from "@/app/interactive/stations/stations"

import { collectRecords } from "../sources"

describe("search index records", () => {
  let records: SearchRecord[]

  beforeAll(async () => {
    records = await collectRecords()
  })

  test("every route in PageRoutes, and the home page, has a record", () => {
    const ids = new Set(records.map((record) => record.id))

    expect(ids).toContain("/")
    PageRoutes.forEach((route) => {
      expect(ids, `no search record for ${route.href}`).toContain(route.href)
    })
  })

  test("every record has a title, a url and a unique id", () => {
    const ids = records.map((record) => record.id)

    expect(new Set(ids).size).toBe(ids.length)
    records.forEach((record) => {
      expect(record.title.trim(), record.id).not.toBe("")
      expect(record.url.startsWith("/"), record.id).toBe(true)
    })
  })

  test("long docs pages are indexed by section, with a link to the heading", () => {
    const section = records.find(
      (record) =>
        record.url ===
        "/docs/background/tides_background#why-are-there-two-tides-a-day"
    )

    expect(section?.title).toBe("How Tides Work in Puget Sound")
    expect(section?.section).toBe("Why are there two tides a day?")
    expect(section?.breadcrumb).toEqual(["Background"])
  })

  test("tools are typed as tools and articles as articles", () => {
    const byId = new Map(records.map((record) => [record.id, record]))

    expect(byId.get("/interactive/stations")?.type).toBe("tool")
    expect(byId.get("/docs/aboutthemodel/data_access")?.type).toBe("article")
    expect(byId.get("/")?.type).toBe("page")
  })

  test("each station has a record that opens it", () => {
    const stationRecords = records.filter((record) => record.type === "station")

    expect(stationRecords).toHaveLength(stations.length)
    expect(stationRecords[0].url).toBe(
      `/interactive/stations?station=${stations[0].sta}`
    )
    expect(stationRecords[0].keywords).toContain(stations[0].sta)
  })

  test("each named water body has a record that opens a map there", () => {
    const places = records.filter((record) => record.type === "place")
    expect(places.length).toBeGreaterThanOrEqual(40)

    const hoodCanal = places.find((record) => record.title === "Hood Canal")
    expect(hoodCanal?.url).toMatch(
      /^\/interactive\/drifters\/pugetsound\?lat=47\.\d+&lng=-122\.\d+&zoom=\d+$/
    )
    expect(hoodCanal?.keywords).toContain("Hoods Canal")
    // the outer coast has its own map
    expect(
      places.find((record) => record.title === "Willapa Bay")?.url
    ).toContain("/interactive/drifters/willapaandgrays?")
    // found by search even though the map never letters it
    expect(places.some((record) => record.title === "Salish Sea")).toBe(true)
  })

  test("the index stays under 150 KB gzipped", () => {
    const size = gzipSync(JSON.stringify(records)).length

    expect(size).toBeLessThan(150 * 1024)
  })
})
