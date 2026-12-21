import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const KEY = "map:closed-panels"

/** The store as a newly loaded page has it: it reads the storage once */
const load = async () => {
  vi.resetModules()
  return import("../land/closed-panels")
}

describe("closed panels", () => {
  beforeEach(() => sessionStorage.clear())

  it("starts with none closed", async () => {
    const { useClosedPanels } = await load()
    const { result } = renderHook(() => useClosedPanels())
    expect([...result.current]).toEqual([])
  })

  it("tells every map when a panel is closed or let back", async () => {
    const { setPanelClosed, useClosedPanels } = await load()
    const { result } = renderHook(() => useClosedPanels())
    act(() => setPanelClosed("about", true))
    expect([...result.current]).toEqual(["about"])
    act(() => setPanelClosed("about", false))
    expect([...result.current]).toEqual([])
  })

  it("remembers them on the next page load", async () => {
    const before = await load()
    act(() => before.setPanelClosed("matrix", true))
    const { useClosedPanels } = await load()
    const { result } = renderHook(() => useClosedPanels())
    expect([...result.current]).toEqual(["matrix"])
  })

  it.each(["not json", '{"a":1}', "null"])(
    "ignores stored nonsense: %s",
    async (stored) => {
      sessionStorage.setItem(KEY, stored)
      const { useClosedPanels } = await load()
      const { result } = renderHook(() => useClosedPanels())
      expect([...result.current]).toEqual([])
    }
  )
})
