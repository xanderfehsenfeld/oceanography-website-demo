import { ComponentProps } from "react"

import { cn } from "@/lib/utils"

/**
 * A panel drawn on the map (time controls, popups). Controls are the
 * opposite of the map: dark on the light map, light on the dark map. The
 * colours come from `.map-surface` in globals.css, which also re-points the
 * ordinary tokens, so components inside need no theme of their own.
 *
 * It sets its own text size: panels are used inside article prose, whose
 * smaller size they would otherwise inherit.
 */
export function MapPanel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div className={cn("map-surface border text-base", className)} {...props} />
  )
}
