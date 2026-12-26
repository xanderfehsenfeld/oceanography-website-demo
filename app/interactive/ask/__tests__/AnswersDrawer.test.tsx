import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, test, vi } from "vitest"

import AnswersDrawer, { heightOf, restAt, type Rest } from "../AnswersDrawer"

const ROOM = 600
afterEach(cleanup)

const drawer = (rest: Rest) => {
  const onRest = vi.fn<(rest: Rest) => void>()
  render(
    <AnswersDrawer rest={rest} onRest={onRest} room={ROOM}>
      <div data-answers data-testid="text">
        An answer
      </div>
    </AnswersDrawer>
  )
  return onRest
}

const swipe = (from: number, to: number) => {
  const text = screen.getByTestId("text")
  const at = (clientY: number) => ({ touches: [{ clientX: 50, clientY }] })
  fireEvent.touchStart(text, at(from))
  // Whether the text is kept from scrolling
  const isHeld = [0.2, 0.6, 1]
    .map((share) => !fireEvent.touchMove(text, at(from + share * (to - from))))
    .some(Boolean)
  fireEvent.touchEnd(text, { touches: [] })
  return isHeld
}

describe("the answers' drawer", () => {
  test("rests at the nearest height, or the next one when it is flicked", () => {
    const half = heightOf("half", ROOM)
    expect(restAt(half + 20, 0, ROOM)).toBe("half")
    expect(restAt(half + 20, 1, ROOM)).toBe("full")
    expect(restAt(half - 20, -1, ROOM)).toBe("low")
    expect(restAt(ROOM, 1, ROOM)).toBe("full")
  })

  test("is pulled by its text until it is all the way up", () => {
    const onRest = drawer("half")
    expect(swipe(500, 200)).toBe(true)
    expect(onRest).toHaveBeenLastCalledWith("full")
  })

  test("is pulled down by its text when that is at its beginning", () => {
    const onRest = drawer("half")
    expect(swipe(200, 500)).toBe(true)
    expect(onRest).toHaveBeenLastCalledWith("low")
  })

  test("leaves the text to scroll when it is up", () => {
    const onRest = drawer("full")
    expect(swipe(500, 200)).toBe(false)
    screen.getByTestId("text").scrollTop = 100
    expect(swipe(200, 500)).toBe(false)
    expect(onRest).not.toHaveBeenCalled()
  })

  test("its handle can be tapped, and moved with the keyboard", () => {
    const onRest = drawer("half")
    const handle = screen.getByRole("button")
    fireEvent.pointerDown(handle, { clientY: 300 })
    fireEvent.pointerUp(handle, { clientY: 300 })
    fireEvent.click(handle)
    expect(onRest).toHaveBeenLastCalledWith("full")
    fireEvent.keyDown(handle, { key: "ArrowDown" })
    expect(onRest).toHaveBeenLastCalledWith("low")
  })
})
