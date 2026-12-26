"use client"

import { setConsent, useConsent } from "@/lib/analytics/consent"
import { isAnalyticsOn } from "@/lib/analytics/posthog"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

/** Where a reader changes their mind about being recorded */
export function ConsentSetting() {
  const consent = useConsent()
  if (!isAnalyticsOn()) return null
  return (
    <div className="space-y-2">
      <h3 id="consent-label" className="text-sm font-medium">
        Record my visits
      </h3>
      <ToggleGroup
        size="lg"
        className="grid w-full min-w-0"
        aria-labelledby="consent-label"
        aria-describedby="consent-hint"
        value={consent === "yes" ? "yes" : "no"}
        onValueChange={(value) => setConsent(value === "yes" ? "yes" : "no")}
      >
        <ToggleGroupItem value="no">Off</ToggleGroupItem>
        <ToggleGroupItem value="yes">On</ToggleGroupItem>
      </ToggleGroup>
      <p id="consent-hint" className="text-sm text-muted-foreground">
        What you do here and what you ask the assistant, to improve the site.
        {/* Not a client-side link: that would leave the panel open */}{" "}
        <a href="/privacy" className="underline underline-offset-2">
          What is recorded
        </a>
      </p>
    </div>
  )
}
