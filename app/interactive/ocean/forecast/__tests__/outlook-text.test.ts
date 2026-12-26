import { describe, expect, it } from "vitest"

import type { Ranked } from "@/lib/ocean/outlook"

import { blurbFor, seasonOf, type BlurbContext } from "../outlook-text"
import type { Outlook, OutlookItem } from "../useOutlook"

const ranked = (value: number, rank: number, cls: Ranked["class"]): Ranked => ({
  value,
  rank,
  class: cls,
  usual: [8, 8.5, 9, 9.5, 10],
  record: [6, 12],
  n: 372,
})

const outlook: Outlook = {
  dayStarts: [0, 1, 2],
  items: [],
  baseline: { model: "cas7_t0_x4b", from: 2013, to: 2024, window: 15 },
}
const ctx: BlurbContext = {
  system: "metric",
  where: "the water on screen",
  dayName: (d) => ["Monday", "Tuesday", "Wednesday"][d],
  focus: 0,
  season: "late December",
}

describe("seasonOf", () => {
  it("names the part of the month", () => {
    expect(seasonOf(Date.UTC(2026, 11, 21))).toBe("late December")
    expect(seasonOf(Date.UTC(2026, 6, 15))).toBe("mid-July")
    expect(seasonOf(Date.UTC(2026, 0, 3))).toBe("early January")
  })
})

describe("blurbFor", () => {
  it("says a typical value is usual, and a steady one steady", () => {
    const item: OutlookItem = {
      kind: "ranked",
      variable: "temp",
      values: [9, 9.05, 9.1],
      days: [
        ranked(9, 50, "typical"),
        ranked(9.05, 52, "typical"),
        ranked(9.1, 55, "typical"),
      ],
    }
    const b = blurbFor(item, outlook, ctx)!
    expect(b.status).toBe("Typical")
    expect(b.text).toBe(
      "9.0 °C at the surface, about usual for late December. Steady through Wednesday."
    )
  })

  it("gives the share of the record for unusual values, and the change of class", () => {
    const item: OutlookItem = {
      kind: "ranked",
      variable: "salt",
      values: [28, 29, 30],
      days: [
        ranked(28, 4, "unusually-low"),
        ranked(29, 20, "low"),
        ranked(30, 50, "typical"),
      ],
    }
    const b = blurbFor(item, outlook, ctx)!
    expect(b.status).toBe("Unusually fresh")
    expect(b.tone).toBe("alert")
    expect(b.text).toContain(
      "fresher than 96% of days at this time of year in 2013–2024"
    )
    expect(b.text).toContain("By Wednesday: 30.0 psu, typical for the date.")
    expect(b.text).toContain("More river water than usual")
  })

  it("names the direction and the years beyond the record", () => {
    const item: OutlookItem = {
      kind: "ranked",
      variable: "temp",
      values: [13, 13, 13],
      days: [ranked(13, 100, "record-high"), null, null],
    }
    const b = blurbFor(item, outlook, ctx)!
    expect(b.status).toBe("Warmest of 2013–24")
    expect(b.text).toContain(
      "warmer than on any day of late December in 2013–2024"
    )
    const fresh = blurbFor(
      {
        ...item,
        variable: "salt",
        days: [ranked(13, 0, "record-low"), null, null],
      },
      outlook,
      ctx
    )!
    expect(fresh.status).toBe("Freshest of 2013–24")
    const phyto = blurbFor(
      {
        ...item,
        variable: "phytoplankton",
        days: [ranked(13, 0, "record-low"), null, null],
      },
      outlook,
      ctx
    )!
    expect(phyto.status).toBe("Lowest of 2013–24")
  })

  it("explains why a variable is not compared", () => {
    const item: OutlookItem = {
      kind: "unranked",
      variable: "NO3",
      values: [20, 20, 20],
      reason: "model",
    }
    const b = blurbFor(item, outlook, ctx)!
    expect(b.status).toBe("Not compared")
    expect(b.text).toContain("a difference would be the models'")
  })

  it("names the region where a variable is not compared", () => {
    const item: OutlookItem = {
      kind: "unranked",
      variable: "oxygen",
      values: [300, 300, 300],
      reason: "here",
      region: { label: "Puget Sound", runs: "higher" },
    }
    expect(blurbFor(item, outlook, ctx)!.text).toContain(
      "in Puget Sound, the forecast model's dissolved oxygen runs higher than the older model's"
    )
    const offshore = blurbFor(
      {
        ...item,
        variable: "phytoplankton",
        region: { label: "Open ocean (deeper than 1000 m)", runs: "lower" },
      },
      outlook,
      ctx
    )!
    expect(offshore.text).toContain(
      "in the open ocean, the forecast model's phytoplankton runs lower"
    )
  })

  it("gives shares for thresholds, here and around a pin", () => {
    const arag: OutlookItem = {
      kind: "threshold",
      variable: "ARAG",
      level: "surface",
      threshold: 1,
      values: [0.9, 0.9, 0.9],
      shares: [0.42, 0.45, 0.6],
    }
    const b = blurbFor(arag, outlook, ctx)!
    expect(b.text).toMatch(/^42% of the surface water on screen is corrosive/)
    expect(b.text).toContain("By Wednesday: 60%.")
    const pin = blurbFor(
      { ...arag, shares: [0, 0, 0], values: [1.4, 1.4, 1.4] },
      outlook,
      { ...ctx, where: "Pin 1" }
    )!
    expect(pin.status).toBe("Not corrosive")
    expect(pin.text).toContain("around Pin 1")

    const hypoxia: OutlookItem = {
      ...arag,
      variable: "oxygen",
      level: "bottom",
      threshold: 62.5,
      values: [150, 150, 150],
      shares: [0, 0, 0],
    }
    expect(blurbFor(hypoxia, outlook, ctx)!.text).toMatch(
      /^No hypoxic water on the sea floor on screen/
    )
  })
})
