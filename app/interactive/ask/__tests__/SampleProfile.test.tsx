import { render, screen } from "@testing-library/react"
import { expect, test } from "vitest"

import SampleProfile from "../SampleProfile"

test("a sample is told bottle by bottle, without the model where it has nothing", () => {
  render(
    <SampleProfile
      sample={{
        day: "2014-11-05",
        station: "ELB015",
        by: "WA Department of Ecology",
        variable: "salt",
        depths: [1, 30.5],
        measured: [26.58, 30.37],
        model: [28.98, null],
        was: "far off",
      }}
    />
  )
  expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
    "Salinity by depth. 1 m: measured 26.6, model 29.0; 31 m: measured 30.4"
  )
  expect(screen.getByText(/November 5, 2014, station ELB015/)).toBeTruthy()
  expect(screen.getByText(/far off/)).toBeTruthy()
})
