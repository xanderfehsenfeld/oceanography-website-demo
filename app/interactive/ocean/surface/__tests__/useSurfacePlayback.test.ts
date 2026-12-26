import { useState } from "react"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { loadSurfaceFrames } from "@/lib/ocean/surface-frames-loader"

import { useSurfaceDay } from "../useSurfaceDay"
import { useSurfacePlayback } from "../useSurfacePlayback"

vi.mock(import("@/lib/ocean/surface-frames-loader"), () => ({
  loadSurfaceFrames: vi.fn(),
}))
vi.mock(import("../useSurfaceDay"), () => ({
  useSurfaceDay: vi.fn(),
  prefetchSurfaceDay: vi.fn(),
}))

// These tests assert what playback is doing (playing or not, which day,
// holding or not, which fields), never where a slider is or how long
// anything takes.

const DAY_COUNT = 12

/** One recognisable array per variable and day, the same one every time. */
const fields = new Map<string, Float32Array>()
const fieldOf = (kind: string, variable: string, day: number) => {
  const key = `${kind}/${variable}/${day}`
  if (!fields.has(key)) fields.set(key, Float32Array.of(day))
  return fields.get(key)!
}

/** Stand-in for SurfaceFrames: days below `loadedBelow` are in memory, and
 * those from `brokenFrom` on cannot be read. */
function fakeFrames({ loadedBelow = DAY_COUNT, brokenFrom = DAY_COUNT }) {
  const state = { loadedBelow, brokenFrom }
  return {
    state,
    frame: (variable: string, day: number) =>
      day >= state.brokenFrom
        ? "error"
        : day < state.loadedBelow
          ? fieldOf("frame", variable, day)
          : null,
    prefetch: vi.fn(),
  }
}

/** The full-resolution loader: `loaded` is the variable/day it has. */
const full = { loaded: null as string | null }
const fullValues = (key: string) => {
  const [variable, day] = key.split("/")
  return fieldOf("full", variable, Number(day))
}

/** Animation frames, run by hand: `frame(ms)` runs one, `ms` after the last. */
let callbacks = new Map<number, FrameRequestCallback>()
let clock = 0
let nextHandle = 1
const frame = (ms = 16) => {
  clock += ms
  const due = [...callbacks.values()]
  callbacks = new Map()
  act(() => due.forEach((cb) => cb(clock)))
}
/** Let promises settle, then run animation frames. */
const run = async (count: number, ms = 16) => {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      await Promise.resolve()
    })
    frame(ms)
  }
}

function useHarness(variable: string, startDay: number, stepDays: number) {
  const [day, setDay] = useState(startDay)
  const [playing, setPlaying] = useState(false)
  const playback = useSurfacePlayback({
    variable,
    day,
    dayCount: DAY_COUNT,
    playing,
    stepDays,
    setDay,
    setPlaying,
  })
  return { day, setDay, playing, setPlaying, playback }
}

const start = (variable: string, startDay = 0, stepDays = 1) => {
  const days: number[] = []
  const hook = renderHook(() => {
    const h = useHarness(variable, startDay, stepDays)
    if (days[days.length - 1] !== h.day) days.push(h.day)
    return h
  })
  return { hook, days, now: () => hook.result.current }
}

beforeEach(() => {
  callbacks = new Map()
  clock = 0
  full.loaded = null
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    callbacks.set(nextHandle, cb)
    return nextHandle++
  })
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    callbacks.delete(handle)
  })
  vi.spyOn(performance, "now").mockImplementation(() => clock)
  vi.mocked(useSurfaceDay).mockImplementation((variable, day) => {
    const key = `${variable}/${day}`
    return {
      values: full.loaded ? fullValues(full.loaded) : null,
      loadedKey: full.loaded,
      isLoading: full.loaded !== key,
      error: null,
    }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe("useSurfacePlayback, paused", () => {
  it("shows the full-resolution day and runs no animation", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    full.loaded = "paused/3"
    const { now } = start("paused", 3)
    await run(3)
    expect(now().playback.values).toBe(fieldOf("full", "paused", 3))
    expect(now().playback.valuesNext).toBeNull()
    expect(now().playback.blend).toBe(0)
    expect(now().playback.shownDay).toBe(3)
    expect(now().playback.isLoading).toBe(false)
    expect(callbacks.size).toBe(0)
  })

  it("names the day on screen while another loads", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    full.loaded = "stepping/3"
    const { now } = start("stepping", 3)
    act(() => now().setDay(4))
    expect(now().playback.values).toBe(fieldOf("full", "stepping", 3))
    expect(now().playback.shownDay).toBe(3)
    expect(now().playback.isLoading).toBe(true)
  })
})

describe("useSurfacePlayback, playing", () => {
  it("plays every day in turn from the frames, then stops on the last day", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    const { now, days } = start("whole", 2)
    act(() => now().setPlaying(true))
    await run(5)
    expect(now().playing).toBe(true)
    // the day named is the nearer of the two fields being blended
    const { values, valuesNext, blend } = now().playback
    expect([values, valuesNext]).toContain(fieldOf("frame", "whole", now().day))
    expect(blend).toBeGreaterThanOrEqual(0)
    expect(now().playback.blend).toBeLessThan(1)

    await run(400)
    expect(now().playing).toBe(false)
    expect(now().day).toBe(DAY_COUNT - 1)
    expect(days).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it("blends towards the next day's field between days", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    const { now } = start("blend", 0)
    act(() => now().setPlaying(true))
    const seen = new Set<number>()
    for (let i = 0; i < 60; i++) {
      await run(1)
      const { values, valuesNext, blend } = now().playback
      if (blend > 0 && values) {
        const base = values[0]
        expect(valuesNext).toBe(fieldOf("frame", "blend", base + 1))
        seen.add(base)
      }
    }
    expect(seen.size).toBeGreaterThan(1)
  })

  it("does not skip days after a long gap between frames", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    const { now, days } = start("gap", 0)
    act(() => now().setPlaying(true))
    await run(3)
    await run(1, 60_000) // the tab was hidden for a minute
    await run(3)
    expect(now().playing).toBe(true)
    await run(400)
    expect(days).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it("holds on the last loaded day, and carries on when the next arrives", async () => {
    const frames = fakeFrames({ loadedBelow: 5 })
    vi.mocked(loadSurfaceFrames).mockResolvedValue(frames as never)
    const { now, days } = start("hold", 2)
    act(() => now().setPlaying(true))
    await run(400)
    expect(now().playing).toBe(true)
    expect(now().day).toBe(4)
    expect(now().playback.isLoading).toBe(true)
    expect(now().playback.values).toBe(fieldOf("frame", "hold", 4))
    expect(now().playback.blend).toBe(0)

    frames.state.loadedBelow = DAY_COUNT
    await run(5)
    expect(now().playback.isLoading).toBe(false)
    await run(400)
    expect(now().playing).toBe(false)
    expect(days).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it("waits for the manifest", async () => {
    let resolve: (frames: unknown) => void = () => undefined
    vi.mocked(loadSurfaceFrames).mockReturnValue(
      new Promise((r) => (resolve = r)) as never
    )
    full.loaded = "manifest/1"
    const { now } = start("manifest", 1)
    act(() => now().setPlaying(true))
    await run(20)
    expect(now().playing).toBe(true)
    expect(now().day).toBe(1)
    expect(now().playback.isLoading).toBe(true)
    // the paused day stays up meanwhile
    expect(now().playback.values).toBe(fieldOf("full", "manifest", 1))

    resolve(fakeFrames({}))
    await run(10)
    expect(now().playback.isLoading).toBe(false)
  })

  it("keeps the last frame up when stopped, until the full-resolution day is in", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    full.loaded = "settle/0"
    const { now, hook } = start("settle", 0)
    act(() => now().setPlaying(true))
    await run(40)
    act(() => now().setPlaying(false))
    const day = now().day
    expect(day).toBeGreaterThan(0)
    // the loader still holds day 0: the playback frame for `day` stays
    expect(now().playback.values).toBe(fieldOf("frame", "settle", day))
    expect(now().playback.shownDay).toBe(day)
    expect(now().playback.blend).toBe(0)
    expect(now().playback.valuesNext).toBeNull()
    expect(callbacks.size).toBe(0)

    full.loaded = `settle/${day}`
    hook.rerender()
    expect(now().playback.values).toBe(fieldOf("full", "settle", day))
    expect(now().playback.isLoading).toBe(false)
  })

  it("starts again from the first day when play is pressed on the last", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    const { now } = start("restart", DAY_COUNT - 1)
    act(() => now().setPlaying(true))
    await run(3)
    expect(now().playing).toBe(true)
    expect(now().day).toBeLessThan(DAY_COUNT - 1)
  })

  it("follows the page when it moves the day during playback", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    const { now, days } = start("moved", 0)
    act(() => now().setPlaying(true))
    await run(5)
    act(() => now().setDay(8))
    await run(400)
    expect(days.slice(days.indexOf(8))).toEqual([8, 9, 10, 11])
    expect(days).not.toContain(5)
  })

  it("in week steps, goes from week to week over the same frames", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    const { now, days } = start("weeks", 1, 7)
    act(() => now().setPlaying(true))
    await run(3)
    expect(now().playback.values).toBe(fieldOf("frame", "weeks", 1))
    expect(now().playback.valuesNext).toBe(fieldOf("frame", "weeks", 8))
    await run(400)
    expect(now().playing).toBe(false)
    // a week at a time, then what is left of the record
    expect(days).toEqual([1, 8, 11])
  })
})

describe("useSurfacePlayback, without the frames", () => {
  it("stops with an error when there is no manifest, and play tries again", async () => {
    vi.mocked(loadSurfaceFrames).mockRejectedValue(new Error("404"))
    const { now } = start("none", 2)
    await run(3)
    // Nothing has been asked of it yet
    expect(now().playback.error).toBeNull()
    act(() => now().setPlaying(true))
    await run(3)
    expect(now().playing).toBe(false)
    expect(now().day).toBe(2)
    expect(now().playback.error).toBe("Couldn't load the playback")

    vi.mocked(loadSurfaceFrames).mockResolvedValue(fakeFrames({}) as never)
    act(() => now().setPlaying(true))
    await run(3)
    expect(now().playing).toBe(true)
    expect(now().playback.error).toBeNull()
  })

  it("stops with an error at a day that can't be read", async () => {
    vi.mocked(loadSurfaceFrames).mockResolvedValue(
      fakeFrames({ brokenFrom: 5 }) as never
    )
    const { now } = start("broken", 2)
    act(() => now().setPlaying(true))
    await run(400)
    expect(now().playing).toBe(false)
    expect(now().day).toBe(4)
    expect(now().playback.error).toBe("Couldn't load the playback")
  })
})
