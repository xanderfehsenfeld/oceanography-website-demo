import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import TimelineStrip from "../timeline-strip"

beforeEach(() => {
  // jsdom lays nothing out
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private tell: ResizeObserverCallback) {}
      observe() {
        this.tell(
          [{ contentRect: { width: 100, height: 60 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver
        )
      }
      disconnect = () => undefined
    }
  )
  Element.prototype.setPointerCapture = () => undefined
})

afterEach(cleanup)

const show = (onChange = vi.fn(), onSelectIndex = vi.fn()) => {
  const strip = (hasClip: boolean) => (
    <TimelineStrip
      label="Time"
      times={Array.from({ length: 101 }, (_, i) => i * 1000)}
      selectedIndex={45}
      onSelectIndex={onSelectIndex}
      formatValue={String}
      formatTime={String}
      clip={
        hasClip
          ? { from: 40, to: 60, step: 10, least: 10, onChange }
          : undefined
      }
    />
  )
  const { rerender } = render(strip(true))
  return {
    onChange,
    onSelectIndex,
    setClip: (hasClip: boolean) => rerender(strip(hasClip)),
  }
}
/** jsdom has no PointerEvent, and leaves out where it is */
const pointer = (at: Element, type: string, clientX = 0) =>
  fireEvent(at, new MouseEvent(type, { bubbles: true, clientX }))
const handle = (which: "Start" | "End") =>
  screen.getByRole("slider", { name: `${which} of the hours played` })

test("the time stays in the clip", () => {
  const { onSelectIndex } = show()
  const time = screen.getByRole("slider", { name: "Time" })
  fireEvent.keyDown(time, { key: "End" })
  fireEvent.keyDown(time, { key: "Home" })
  expect(onSelectIndex.mock.calls).toEqual([[60], [40]])
})

test("a handle makes it longer by a step, or no shorter than the least", () => {
  const { onChange } = show()
  fireEvent.keyDown(handle("End"), { key: "ArrowRight" })
  fireEvent.keyDown(handle("Start"), { key: "ArrowLeft" })
  expect(onChange.mock.calls).toEqual([
    [40, 70],
    [30, 60],
  ])
})

test("a drag is told of once it is let go of", () => {
  const { onChange } = show()
  const end = handle("End")
  pointer(end, "pointerdown", 300)
  pointer(end, "pointermove", 321)
  expect(end.getAttribute("aria-valuenow")).toBe("80")
  expect(onChange).not.toHaveBeenCalled()
  // Past the end of the strip
  pointer(end, "pointermove", 500)
  pointer(end, "pointerup")
  expect(onChange.mock.calls).toEqual([[40, 100]])
})

test("it stays the element whose width is watched without a clip", () => {
  const { setClip } = show()
  const time = screen.getByRole("slider", { name: "Time" })
  for (const hasClip of [false, true]) {
    setClip(hasClip)
    expect(screen.getByRole("slider", { name: "Time" })).toBe(time)
    expect(screen.getAllByRole("slider")).toHaveLength(hasClip ? 3 : 1)
  }
})
