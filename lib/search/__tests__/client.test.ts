import { describe, expect, test } from "vitest"

import { allowsModelDownload } from "../client"

describe("allowsModelDownload", () => {
  test("downloads when the browser reports nothing", () => {
    expect(allowsModelDownload({})).toBe(true)
  })

  test("does not download on a data-saver connection", () => {
    expect(allowsModelDownload({ connection: { saveData: true } })).toBe(false)
    expect(allowsModelDownload({ connection: { saveData: false } })).toBe(true)
  })

  test("does not download on a device with under 4 GB of memory", () => {
    expect(allowsModelDownload({ deviceMemory: 2 })).toBe(false)
    expect(allowsModelDownload({ deviceMemory: 4 })).toBe(true)
    expect(allowsModelDownload({ deviceMemory: 8 })).toBe(true)
  })
})
