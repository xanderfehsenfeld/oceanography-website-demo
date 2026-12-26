import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { CONSENT_STORAGE_KEY } from "@/lib/analytics/consent"
import { startAnalytics, stopAnalytics } from "@/lib/analytics/posthog"

import { Analytics } from "../analytics"
import { ConsentSetting } from "../consent-setting"

vi.mock(import("@/lib/analytics/posthog"), async (importOriginal) => ({
  ...(await importOriginal()),
  startAnalytics: vi.fn(),
  stopAnalytics: vi.fn(),
}))

const banner = () => screen.queryByRole("region", { name: /recording/i })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test")
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("consent", () => {
  test("nothing is recorded before a yes, which can be taken back", () => {
    render(
      <>
        <Analytics />
        <ConsentSetting />
      </>
    )
    expect(banner()).not.toBeNull()
    expect(startAnalytics).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Allow" }))
    expect(startAnalytics).toHaveBeenCalledOnce()
    expect(banner()).toBeNull()

    vi.mocked(stopAnalytics).mockClear()
    fireEvent.click(screen.getByRole("radio", { name: "Off" }))
    expect(stopAnalytics).toHaveBeenCalledOnce()
    expect(localStorage.getItem(CONSENT_STORAGE_KEY)).toBe("no")
    expect(banner()).toBeNull()
  })

  test("a no is kept, and not asked again", () => {
    render(<Analytics />)
    fireEvent.click(screen.getByRole("button", { name: "No thanks" }))
    cleanup()
    render(<Analytics />)
    expect(banner()).toBeNull()
    expect(startAnalytics).not.toHaveBeenCalled()
  })

  test("a browser that refuses for its reader is not asked", () => {
    vi.stubGlobal(
      "navigator",
      Object.assign(Object.create(navigator), { globalPrivacyControl: true })
    )
    render(<Analytics />)
    expect(banner()).toBeNull()
    expect(startAnalytics).not.toHaveBeenCalled()
  })

  test("without a token there is nothing to ask", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "")
    render(<Analytics />)
    act(() => undefined)
    expect(banner()).toBeNull()
  })
})
