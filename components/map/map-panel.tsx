"use client"

import { ComponentProps } from "react"
import { Theme } from "@radix-ui/themes"
import { useTheme } from "next-themes"

import { cn } from "@/lib/utils"

/**
 * A panel drawn on the map (time controls, popups). Controls are the
 * opposite of the map: dark on the light map, light on the dark map; the
 * colours come from the `.map-surface` tokens in globals.css.
 *
 * Radix Themes components (slider, segmented control) take their colours
 * from Radix's own appearance rather than from those tokens, so the panel
 * also nests a Radix theme with the opposite appearance.
 */
export function MapPanel({ className, ...props }: ComponentProps<"div">) {
  // `resolvedTheme`, not `theme`: the latter is "system" by default
  const { resolvedTheme } = useTheme()
  return (
    <Theme
      asChild
      appearance={resolvedTheme === "dark" ? "light" : "dark"}
      hasBackground={false}
    >
      <div className={cn("map-surface border", className)} {...props} />
    </Theme>
  )
}
