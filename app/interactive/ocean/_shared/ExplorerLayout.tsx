import type { ReactNode } from "react"

/**
 * Height of an explorer's map: what is left of the window under the site
 * header and the page title, so the map is most of the first screen.
 */
export const EXPLORER_MAP_HEIGHT =
  "min-h-[max(26rem,calc(100vh-18rem))] max-h-[max(26rem,calc(100vh-18rem))]"

/**
 * An explorer page: the map across the full width first, everything else
 * under it. Charts and other things to investigate on the left, the
 * explanation on the right (stacked on narrow screens).
 */
export default function ExplorerLayout({
  map,
  panel,
  children,
  className = "",
}: {
  map: ReactNode
  /** Charts, pins and the few controls that are not about the map itself */
  panel?: ReactNode
  /** The page's explanation */
  children: ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      {map}
      <div className="mt-8 grid gap-x-10 gap-y-6 lg:grid-cols-2">
        {panel && <div className="min-w-0">{panel}</div>}
        {/* the first heading lines up with the panel beside it */}
        <div
          className={`min-w-0 [&>:first-child]:mt-0 ${panel ? "" : "lg:col-span-2"}`}
        >
          {children}
        </div>
      </div>
    </div>
  )
}
