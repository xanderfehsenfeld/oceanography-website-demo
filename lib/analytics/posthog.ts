import type { PostHog, PostHogConfig } from "posthog-js"

const HOST = "https://us.i.posthog.com"

/** Without a token, as in local development, nothing is asked or recorded */
export const isAnalyticsOn = () =>
  Boolean(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN)

/** On the only box whose typing a replay shows: it goes in its `data-replay` */
export const SHOWN_IN_REPLAYS = "shown"

const config: Partial<PostHogConfig> = {
  defaults: "2026-01-30",
  // Visitors have no accounts: this lists them all the same, as anonymous
  person_profiles: "always",
  disable_surveys: true,
  session_recording: {
    maskAllInputs: true,
    maskInputFn: (text, element) =>
      element?.dataset.replay === SHOWN_IN_REPLAYS
        ? text
        : "*".repeat(text.length),
    // The maps are canvases. Few and small pictures, to not slow them down
    captureCanvas: { recordCanvas: true, canvasFps: 2, canvasQuality: "0.4" },
    canvasCapture: { resolutionScale: 0.5 },
  },
}

let loading: Promise<PostHog> | null = null
let isAllowed = false

/** Its code is fetched only here, so not for a reader who has not agreed */
async function load() {
  const { default: posthog } = await import("posthog-js")
  // Refused while it was fetched
  if (isAllowed)
    posthog.init(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN!, {
      ...config,
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || HOST,
    })
  return posthog
}

/** Records the visit from now on. Only for a reader who agreed to it */
export async function startAnalytics() {
  if (!isAnalyticsOn()) return
  isAllowed = true
  try {
    const posthog = await (loading ??= load())
    if (!isAllowed) return
    // Agreed again, after having refused on this or an earlier visit
    if (posthog.has_opted_out_capturing()) {
      posthog.opt_in_capturing()
      posthog.startSessionRecording()
    }
  } catch {
    // Kept away by a blocker, or no connection: the site works without it
    loading = null
  }
}

export async function stopAnalytics() {
  isAllowed = false
  const posthog = await loading?.catch(() => null)
  if (isAllowed || !posthog?.__loaded) return
  posthog.stopSessionRecording()
  posthog.opt_out_capturing()
}

/** Something the reader did, if they agreed to it being recorded */
export function track(event: string, properties?: Record<string, unknown>) {
  if (!isAllowed) return
  void loading
    ?.then((posthog) => {
      if (isAllowed) posthog.capture(event, properties)
    })
    .catch(() => undefined)
}
