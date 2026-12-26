"use client"

import { useEffect } from "react"
import Link from "next/link"

import { setConsent, useConsent } from "@/lib/analytics/consent"
import {
  isAnalyticsOn,
  startAnalytics,
  stopAnalytics,
} from "@/lib/analytics/posthog"
import { Button } from "@/components/ui/button"

/** Asks whether the visit may be recorded, and records it only after a yes */
export function Analytics() {
  const consent = useConsent()
  useEffect(() => {
    if (consent === "yes") void startAnalytics()
    else void stopAnalytics()
  }, [consent])

  if (consent !== "unasked" || !isAnalyticsOn()) return null
  return (
    // At the top: at the bottom of a map are its controls, or the question's box
    <section
      aria-label="Recording your visit"
      className="fixed inset-x-3 top-18 z-40 mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-background px-4 py-3 text-sm text-foreground shadow-lg"
    >
      <p className="min-w-60 flex-1">
        May we record how you use this site, including what you ask the
        assistant, to improve it?{" "}
        <Link href="/privacy" className="underline underline-offset-2">
          What is recorded
        </Link>
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setConsent("no")}>
          No thanks
        </Button>
        <Button variant="outline" size="sm" onClick={() => setConsent("yes")}>
          Allow
        </Button>
      </div>
    </section>
  )
}
