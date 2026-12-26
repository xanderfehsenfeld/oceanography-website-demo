import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

const posthog = {
  __loaded: false,
  isOut: false,
  init: vi.fn(),
  capture: vi.fn(),
  has_opted_out_capturing: () => posthog.isOut,
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  startSessionRecording: vi.fn(),
  stopSessionRecording: vi.fn(),
}
vi.mock("posthog-js", () => ({ default: posthog }))

const load = () => import("../posthog")

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  posthog.__loaded = false
  posthog.isOut = false
  posthog.init.mockImplementation(() => {
    posthog.__loaded = true
  })
  posthog.opt_out_capturing.mockImplementation(() => {
    posthog.isOut = true
  })
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test")
})
afterEach(() => vi.unstubAllEnvs())

describe("analytics", () => {
  test("does nothing without a token", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "")
    const { startAnalytics, track } = await load()
    await startAnalytics()
    track("x")
    await Promise.resolve()
    expect(posthog.init).not.toHaveBeenCalled()
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test("sends events only between a yes and a no", async () => {
    const { startAnalytics, stopAnalytics, track } = await load()
    track("before")
    const started = startAnalytics()
    // Kept until the code is there
    track("while loading")
    await started
    await vi.waitFor(() => expect(posthog.capture).toHaveBeenCalledOnce())
    expect(posthog.capture.mock.calls[0][0]).toBe("while loading")

    await stopAnalytics()
    track("after")
    await Promise.resolve()
    expect(posthog.capture).toHaveBeenCalledOnce()
    expect(posthog.stopSessionRecording).toHaveBeenCalledOnce()
    expect(posthog.opt_out_capturing).toHaveBeenCalledOnce()

    await startAnalytics()
    expect(posthog.init).toHaveBeenCalledOnce()
    expect(posthog.opt_in_capturing).toHaveBeenCalledOnce()
    expect(posthog.startSessionRecording).toHaveBeenCalledOnce()
  })

  test("a no while the code is fetched keeps it from starting", async () => {
    const { startAnalytics, stopAnalytics } = await load()
    await Promise.all([startAnalytics(), stopAnalytics()])
    expect(posthog.init).not.toHaveBeenCalled()
  })

  test("replays show only what is typed in the question's box", async () => {
    const { startAnalytics, SHOWN_IN_REPLAYS } = await load()
    await startAnalytics()
    const { maskInputFn } = posthog.init.mock.calls[0][1].session_recording
    const box = document.createElement("textarea")
    expect(maskInputFn("secret", box)).toBe("******")
    expect(maskInputFn("secret")).toBe("******")
    box.dataset.replay = SHOWN_IN_REPLAYS
    expect(maskInputFn("tides", box)).toBe("tides")
  })
})
