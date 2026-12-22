import { describe, expect, test, vi } from "vitest"

import {
  DAY_MS,
  fetchBatchTimes,
  forecastStatus,
  formatSpan,
  formatWhen,
} from "../forecast-status"

const at = (time: string) => Date.parse(time)
const region = {
  id: "region",
  label: "Region",
  updatedAt: at("2026-12-21T14:55:00Z"),
}
const south = {
  id: "south",
  label: "South",
  updatedAt: at("2026-12-21T19:12:00Z"),
}

describe("forecastStatus", () => {
  test("the next file is the one that has waited longest, a day later", () => {
    const status = forecastStatus([region, south], at("2026-12-21T20:00:00Z"))
    expect(status?.latest.id).toBe("south")
    expect(status?.next.id).toBe("region")
    expect(status?.next.expectedAt).toBe(region.updatedAt + DAY_MS)
    expect(status?.state).toBe("waiting")
  })

  test("halfway through a morning it waits for what has not come yet", () => {
    const today = { ...region, updatedAt: region.updatedAt + DAY_MS }
    const status = forecastStatus([today, south], today.updatedAt + 60_000)
    expect(status?.latest.id).toBe("region")
    expect(status?.next.id).toBe("south")
  })

  test("is due for a few hours, then late", () => {
    const expected = region.updatedAt + DAY_MS
    const state = (now: number) => forecastStatus([region], now)?.state
    expect(state(expected + 3_600_000)).toBe("due")
    expect(state(expected + 5 * 3_600_000)).toBe("late")
  })

  test("nothing is known without files", () => {
    expect(forecastStatus([], 0)).toBeNull()
  })
})

describe("words", () => {
  test("days are Pacific days", () => {
    // 10 PM on the 20th and 6:55 AM on the 21st in Seattle
    const now = at("2026-12-21T06:00:00Z")
    expect(formatWhen(region.updatedAt, now)).toBe("Tomorrow, 6:55 AM")
    expect(formatWhen(region.updatedAt, south.updatedAt)).toBe("Today, 6:55 AM")
    expect(formatWhen(region.updatedAt, at("2026-12-25T20:00:00Z"))).toBe(
      "Mon, Dec 21, 6:55 AM"
    )
  })

  test("spans", () => {
    expect(formatSpan(20_000)).toBe("1 minute")
    expect(formatSpan(3_600_000)).toBe("1 hour")
    expect(formatSpan(3 * DAY_MS)).toBe("3 days")
  })
})

test("files that cannot be read are left out", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("PS_tracks.json")
        ? new Response(null, {
            headers: { "last-modified": "Mon, 21 Dec 2026 15:20:58 GMT" },
          })
        : new Response(null, { status: 404 })
    )
  )
  const batches = await fetchBatchTimes()
  expect(batches.map(({ id }) => id)).toEqual(["drifters"])
  vi.unstubAllGlobals()
})
