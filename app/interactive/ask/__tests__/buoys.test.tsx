import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import AnswerText from "../AnswerText"
import BuoyMarkers, { readingsOf } from "../BuoyMarkers"
import { findBuoys, useBuoys, type Buoy } from "../buoys"
import { SceneContext } from "../SceneContext"
import type { Scene } from "../scenes"

const buoy = (name: string): Buoy => ({
  name,
  lat: 48,
  lng: -123,
  at: "2026-12-26T20:00:00Z",
  values: [{ variable: "temp", deep: 1, measured: 9.8, model: 9.6 }],
})
const dungeness = buoy("New Dungeness buoy")
const chaba = buoy("Cha'ba buoy off La Push")

describe("a buoy is found in an answer", () => {
  const named = (text: string, buoys = [dungeness, chaba]) =>
    findBuoys(text, buoys).flatMap(({ text, buoy }) =>
      buoy ? [[text, buoy.name]] : []
    )

  test.each([
    ["The New Dungeness buoy has 9.8.", "New Dungeness buoy", dungeness],
    ["At the buoy at New Dungeness", "buoy at New Dungeness", dungeness],
    ["The Cha’ba buoy off La Push", "Cha’ba buoy off La Push", chaba],
    ["The Cha'ba buoy has 9.8.", "Cha'ba buoy", chaba],
  ])("by its name: %s", (text, name, { name: own }) => {
    expect(named(text)).toEqual([[name, own]])
  })

  test("as the buoy, where there is only one", () => {
    expect(named("The buoy has 9.8.")).toEqual([])
    expect(named("The buoy has 9.8.", [dungeness])).toEqual([
      ["buoy", dungeness.name],
    ])
    // The place is not the buoy, and others are not this one
    expect(named("Off New Dungeness, buoys drift.", [dungeness])).toEqual([])
  })

  test("without losing any of the text", () => {
    const text = "The New Dungeness buoy and the Cha'ba buoy differ."
    const pieces = findBuoys(text, [dungeness, chaba])
    expect(pieces.map(({ text }) => text).join("")).toBe(text)
  })
})

test("what it measures is beside LiveOcean's", () => {
  expect(readingsOf(dungeness, "metric")).toEqual([
    expect.stringMatching(/9\.8.*LiveOcean 9\.6/),
  ])
})

describe("on the map", () => {
  const onHidden = vi.fn()
  /** What is found where the marker is: a panel may lie over it */
  let onTop: () => Element | null

  function Page() {
    const { shown, point, keep, toggle, clear } = useBuoys()
    return (
      <SceneContext
        value={{
          shown: null,
          show: vi.fn(),
          peek: vi.fn(),
          point: vi.fn(),
          find: null,
          visit: vi.fn(),
          buoys: shown,
          pointBuoy: point,
          keepBuoy: keep,
          toggleBuoy: toggle,
        }}
      >
        <AnswerText
          text="The New Dungeness buoy has 9.8. [The Cha'ba buoy is colder](#1)."
          scenes={[
            { key: "1", id: 1, layer: "temp", waters: [] } as never as Scene,
          ]}
          buoys={[dungeness, chaba]}
        />
        <BuoyMarkers
          project={() => [100, 100]}
          width={500}
          onEnter={vi.fn()}
          onHidden={onHidden}
        />
        <button onClick={clear}>Next question</button>
      </SceneContext>
    )
  }

  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({
      // Reduced motion: the text is there at once
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    onTop = () => document.querySelector("[data-buoy]")
    document.elementFromPoint = () => onTop()
    onHidden.mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const move = (type: string, on: HTMLElement) =>
    fireEvent(
      on,
      Object.assign(new MouseEvent(type, { bubbles: true }), {
        pointerType: "mouse",
      })
    )
  const name = () => screen.getByRole("button", { name: dungeness.name })
  const markers = () => document.querySelectorAll("[data-buoy]")
  const isTold = () => screen.queryByText(/^Measured/) !== null

  test("it is there while pointed at, then a dot until the next question", () => {
    vi.useFakeTimers()
    render(<Page />)
    expect(markers()).toHaveLength(0)
    // Only passing
    move("pointerover", name())
    expect(isTold()).toBe(true)
    move("pointerout", name())
    expect(markers()).toHaveLength(0)

    move("pointerover", name())
    act(() => void vi.advanceTimersByTime(300))
    move("pointerout", name())
    expect(markers()).toHaveLength(1)
    expect(isTold()).toBe(false)
    // The dot can be pointed at too
    move("pointerover", markers()[0] as HTMLElement)
    expect(isTold()).toBe(true)
    move("pointerout", markers()[0] as HTMLElement)
    fireEvent.click(screen.getByText("Next question"))
    expect(markers()).toHaveLength(0)
  })

  test("a click keeps what it measures in view, and another does not", () => {
    render(<Page />)
    fireEvent.click(name())
    expect(isTold()).toBe(true)
    expect(name().getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(markers()[0])
    expect(isTold()).toBe(false)
    expect(markers()).toHaveLength(1)
  })

  test("the camera goes to one that cannot be seen", async () => {
    render(<Page />)
    fireEvent.click(name())
    expect(onHidden).not.toHaveBeenCalled()
    fireEvent.click(name())
    onTop = () => null
    fireEvent.click(name())
    await waitFor(() => expect(onHidden).toHaveBeenCalledWith(dungeness))
  })

  test("one named in a phrase is there with what the phrase shows", () => {
    render(<Page />)
    const phrase = screen.getByRole("button", { name: /is colder/ })
    move("pointerover", phrase)
    expect(markers()).toHaveLength(1)
    expect(isTold()).toBe(true)
    move("pointerout", phrase)
    expect(markers()).toHaveLength(0)
    fireEvent.click(phrase)
    expect(markers()).toHaveLength(1)
  })
})
