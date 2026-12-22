"use client"

import { useEffect, useState } from "react"
import { LuCircleCheck, LuClock, LuRadio } from "react-icons/lu"
import useSWR from "swr"

import {
  fetchBatchTimes,
  forecastStatus,
  formatSpan,
  formatWhen,
  type ForecastStatus,
} from "@/lib/home/forecast-status"
import { cn } from "@/lib/utils"

const REFRESH_MS = 5 * 60_000

/** The time now, again every minute; null until the page runs in a browser */
function useNow() {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = window.setTimeout(tick, 0)
    const timer = window.setInterval(tick, 30_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [])
  return now
}

function nextLine({ next, state }: ForecastStatus, now: number) {
  if (state === "waiting")
    return `in about ${formatSpan(next.expectedAt - now)}`
  if (state === "due") return "any time now"
  return `${formatSpan(now - next.expectedAt)} later than usual`
}

/**
 * When the last forecast file arrived upstream and when the next should.
 * The space it takes is the same before the times are known.
 */
export function StatusCard({
  className,
  showFiles = false,
}: {
  className?: string
  /** List all the files from the start, not on request */
  showFiles?: boolean
}) {
  const now = useNow()
  const { data: batches, error } = useSWR(
    "home/forecast-status",
    fetchBatchTimes,
    { refreshInterval: REFRESH_MS }
  )
  const status = batches && now ? forecastStatus(batches, now) : null

  return (
    <section
      aria-label="LiveOcean's latest forecast files"
      data-testid="forecast-status"
      className={cn("map-surface rounded-lg border p-4 text-sm", className)}
    >
      <h2 className="flex items-center gap-2 font-semibold">
        <LuRadio aria-hidden className="size-4 text-map-panel-cool" />
        LiveOcean&apos;s latest forecast files
      </h2>

      {error && !status ? (
        <p className="mt-2 text-muted-foreground">
          LiveOcean&apos;s file server isn&apos;t answering, so the latest file
          times can&apos;t be shown.
        </p>
      ) : (
        <>
          <dl className="mt-3 flex justify-between gap-4 sm:grid sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Latest file posted</dt>
              <dd className="mt-0.5 min-h-10">
                <span className="block font-semibold whitespace-nowrap tabular-nums">
                  {status && now
                    ? formatWhen(status.latest.updatedAt, now)
                    : "…"}
                </span>
                <span className="block text-muted-foreground">
                  {status && now
                    ? `${formatSpan(now - status.latest.updatedAt)} ago`
                    : ""}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Next expected</dt>
              <dd className="mt-0.5 min-h-10">
                <span className="block font-semibold whitespace-nowrap tabular-nums">
                  {status && now
                    ? formatWhen(status.next.expectedAt, now)
                    : "…"}
                </span>
                <span
                  className={cn(
                    "block text-muted-foreground",
                    status?.state === "late" && "text-map-panel-warm"
                  )}
                >
                  {status && now ? nextLine(status, now) : ""}
                </span>
              </dd>
            </div>
          </dl>
          <details className="group mt-3 border-t pt-2.5" open={showFiles}>
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
              What arrives when
            </summary>
            <ul className="mt-2 space-y-1.5">
              {status &&
                now &&
                [...status.batches]
                  .sort((a, b) => a.updatedAt - b.updatedAt)
                  .map((batch) => {
                    const isNew =
                      status.latest.updatedAt - batch.updatedAt < 12 * 3_600_000
                    const Icon = isNew ? LuCircleCheck : LuClock
                    return (
                      <li key={batch.id} className="flex items-center gap-2">
                        <Icon
                          aria-hidden
                          className="size-3.5 shrink-0 text-map-panel-cool"
                        />
                        <span className="flex-1">{batch.label}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {formatWhen(batch.updatedAt, now)}
                        </span>
                      </li>
                    )
                  })}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Pacific time. The model runs once a day; the next time is a day
              after the last, so take it as a guide.
            </p>
          </details>
        </>
      )}
    </section>
  )
}
