"use client"

import { useState, type ReactNode } from "react"

import {
  MapFrameContext,
  useWideWindow,
} from "@/components/map/deck/land/map-frame"

import AboutDrawer from "./AboutDrawer"

/**
 * Height of an explorer's map: what is left of the window under the site
 * header and the page title, so the map is most of the first screen.
 */
export const EXPLORER_MAP_HEIGHT =
  "min-h-[max(26rem,calc(100vh-18rem))] max-h-[max(26rem,calc(100vh-18rem))]"

/** What a page whose map fills the window says about itself */
export interface PageAbout {
  title: string
  /** Two or three sentences: the About card on the map */
  summary: ReactNode
  /** How far to trust what is shown, small, under the summary */
  check?: ReactNode
}

/**
 * An explorer page whose map fills the window, under the site's top bar and
 * beside its menu. Everything else is on the map: the page's `landPanels`,
 * an About card with the summary, and the explanation (`children`) in a
 * drawer that the card opens. On a phone the map is a block, with `panel`
 * and the explanation under it.
 *
 * With something in it that has `data-over-window` it fills the window, over
 * the site's top bar and menu too. On a phone that is only lifted over them.
 *
 * `data-map-frame` also takes the page's margins away: see `has-` in
 * app/layout.tsx and app/interactive/layout.tsx.
 */
function MapFrame({
  map,
  panel,
  children,
  className,
  about,
}: {
  map: ReactNode
  panel?: ReactNode
  children: ReactNode
  className: string
  about: PageAbout
}) {
  const isWide = useWideWindow()
  const [isOpen, setIsOpen] = useState(false)
  const { title, summary, check } = about
  const frame = {
    panels: [
      {
        id: "about",
        title: "About",
        priority: 4,
        onChip: () => setIsOpen(true),
        size: { width: 300, height: 150 },
        narrow: 230,
        content: (
          <div data-testid="about-card">
            <p className="mb-1 font-semibold">{title}</p>
            <p className="leading-snug">{summary}</p>
            {check && (
              <p
                className="mt-1 text-[11px] leading-snug opacity-75"
                data-testid="model-check"
              >
                {check}
              </p>
            )}
            <button
              type="button"
              className="mt-1 cursor-pointer font-medium underline underline-offset-2"
              onClick={() => setIsOpen(true)}
            >
              Read more
            </button>
          </div>
        ),
      },
    ],
  }

  return (
    <MapFrameContext value={frame}>
      <div
        data-map-frame
        className={`relative isolate bg-background has-data-over-window:z-[60] md:h-[max(26rem,calc(100dvh-4rem))] md:overflow-hidden md:has-data-over-window:fixed md:has-data-over-window:inset-0 md:has-data-over-window:h-dvh ${className}`}
      >
        {map}
        {!isWide && panel && <div className="mt-8">{panel}</div>}
        <AboutDrawer
          title={title}
          open={isOpen && isWide}
          isWide={isWide}
          onClose={() => setIsOpen(false)}
        >
          {children}
        </AboutDrawer>
      </div>
    </MapFrameContext>
  )
}

/**
 * An explorer page: the map on the left, and beside it on the right the
 * charts and tables (`panel`) followed by the explanation (`children`).
 * On narrow screens they stack, the map first.
 *
 * `about` makes the map fill the window instead: see `MapFrame`.
 */
export default function ExplorerLayout({
  map,
  panel,
  children,
  className = "",
  about,
}: {
  map: ReactNode
  /** Charts, pins and the few controls that are not about the map itself */
  panel?: ReactNode
  /** The page's explanation */
  children: ReactNode
  className?: string
  about?: PageAbout
}) {
  if (about)
    return (
      <MapFrame map={map} panel={panel} about={about} className={className}>
        {children}
      </MapFrame>
    )
  return (
    <div className={`gap-4 lg:flex ${className}`}>
      <div className="min-w-0 lg:flex-1">{map}</div>
      <div className="min-w-0 space-y-6 max-lg:mt-8 lg:flex-1 [&>:first-child]:mt-0">
        {panel}
        {children && <div className="[&>:first-child]:mt-0">{children}</div>}
      </div>
    </div>
  )
}
