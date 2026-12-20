import type { ReactNode } from "react"

/**
 * Height of an explorer's map: what is left of the window under the site
 * header and the page title, so the map is most of the first screen.
 */
export const EXPLORER_MAP_HEIGHT =
  "min-h-[max(26rem,calc(100vh-18rem))] max-h-[max(26rem,calc(100vh-18rem))]"

/**
 * An explorer page: the map on the left, and beside it on the right the
 * charts and tables (`panel`) followed by the explanation (`children`).
 * On narrow screens they stack, the map first.
 *
 * `stacked` puts everything under a full-width map instead, for a page
 * whose map comes with a wide plot of its own (cross-sections).
 */
export default function ExplorerLayout({
  map,
  panel,
  children,
  className = "",
  stacked = false,
}: {
  map: ReactNode
  /** Charts, pins and the few controls that are not about the map itself */
  panel?: ReactNode
  /** The page's explanation */
  children: ReactNode
  className?: string
  stacked?: boolean
}) {
  if (stacked)
    return (
      <div className={className}>
        {map}
        <div className="mt-8 space-y-6 [&>:first-child]:mt-0">
          {panel}
          {children}
        </div>
      </div>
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
