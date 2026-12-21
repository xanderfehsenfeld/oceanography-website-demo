import { usePathname } from "next/navigation"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, expect, test, vi } from "vitest"

import { SidebarFrame } from "../frame"

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }))

const ARTICLE = "/docs/gallery/salinity_year"
const MAP = "/interactive/stations"

beforeAll(() => {
  // jsdom has neither
  Element.prototype.getAnimations = () => []
  window.matchMedia = vi.fn().mockReturnValue({ matches: false })
  window.ResizeObserver = class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
})
afterEach(cleanup)

const at = (path: string) => {
  vi.mocked(usePathname).mockReturnValue(path)
  return (
    <SidebarFrame>
      <p>{path}</p>
    </SidebarFrame>
  )
}
const menu = () => screen.queryByLabelText("Page navigation")

test("the menu is the same one on an article and on a map", () => {
  const { rerender } = render(at(ARTICLE))
  const before = menu()
  expect(before).not.toBeNull()

  rerender(at(MAP))
  expect(menu()).toBe(before)
  expect(before?.querySelector('[aria-current="page"]')).toHaveProperty(
    "pathname",
    MAP
  )
})

test("a folded section stays folded until a page in it is opened", () => {
  const { rerender } = render(at(MAP))
  const link = () => menu()?.querySelector(`a[href="${ARTICLE}"]`)
  const gallery = screen.getByText("Gallery").parentElement!
  fireEvent.click(gallery.querySelector("button")!)
  expect(link()).toBeFalsy()

  rerender(at("/docs/background/exchange_flow"))
  expect(link()).toBeFalsy()

  rerender(at(ARTICLE))
  expect(link()).toBeTruthy()
})

test("other pages have no menu", () => {
  render(at("/"))
  expect(menu()).toBeNull()
})
