import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { makeColorScale } from "@/lib/ocean/colormap"
import { shownUnit } from "@/lib/units"
import ColorLegend from "@/components/charts/color-legend"

import { Measure } from "../measure"
import { SettingsPanel } from "../settings-panel"
import { setUnitSystem, UNITS_STORAGE_KEY } from "../unit-system"

const Page = () => (
  <>
    <SettingsPanel />
    <p data-testid="depth">
      <Measure of={200} unit="m" />
    </p>
  </>
)
const depth = () => screen.getByTestId("depth").textContent
const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Settings" }))
const choice = (name: string) => screen.getByRole("radio", { name })

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  act(() => setUnitSystem("metric"))
})

describe("the units setting", () => {
  it("is metric until changed, and changes what is on the page", () => {
    render(<Page />)
    expect(depth()).toBe("200 m")
    open()
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy()
    expect(choice("Metric").getAttribute("aria-checked")).toBe("true")

    fireEvent.click(choice("Imperial"))
    expect(choice("Imperial").getAttribute("aria-checked")).toBe("true")
    expect(depth()).toBe("656 ft")
    expect(localStorage.getItem(UNITS_STORAGE_KEY)).toBe("imperial")

    fireEvent.click(choice("Metric"))
    expect(depth()).toBe("200 m")
    expect(localStorage.getItem(UNITS_STORAGE_KEY)).toBe("metric")
  })

  it("is still there on the next visit, after the server's metric page", () => {
    localStorage.setItem(UNITS_STORAGE_KEY, "imperial")
    expect(renderToString(<Page />)).toContain("200 m")
    render(<Page />)
    expect(depth()).toBe("656 ft")
  })

  it("follows a change made in another tab", () => {
    render(<Page />)
    localStorage.setItem(UNITS_STORAGE_KEY, "imperial")
    act(() => void window.dispatchEvent(new StorageEvent("storage")))
    expect(depth()).toBe("656 ft")
  })

  it("holds on the page when it cannot be stored", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied")
    })
    render(<Page />)
    act(() => setUnitSystem("imperial"))
    expect(depth()).toBe("656 ft")
  })

  it("takes anything else that is stored as metric", () => {
    localStorage.setItem(UNITS_STORAGE_KEY, "cubits")
    render(<Page />)
    expect(depth()).toBe("200 m")
  })
})

it("gives a colour bar round numbers in the unit shown", () => {
  const scale = makeColorScale(() => "rgb(0,0,0)", [6, 20])
  const legend = (system: "metric" | "imperial") =>
    render(
      <ColorLegend
        scale={scale}
        unit={shownUnit("°C", system)}
        format={(v, digits = 0) => v.toFixed(digits)}
      />
    ).container.textContent
  expect(legend("metric")).toBe("61320 °C")
  // 65 °F is where the unit is written
  expect(legend("imperial")).toBe("45505560°F")
})
