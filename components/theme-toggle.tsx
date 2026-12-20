"use client"

import * as React from "react"
import { useTheme } from "next-themes"
import { RxMoon, RxSun } from "react-icons/rx"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/** The light/dark switch: in the navbar, and on the map in fullscreen. */
export function ModeToggle({
  className,
  variant = "outline",
}: Pick<React.ComponentProps<typeof Button>, "className" | "variant">) {
  // `resolvedTheme`, not `theme`: the latter stays "system" until a choice
  // is made, so on a dark system the first click would ask for dark again
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <Button
      variant={variant}
      size="icon"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      className={cn("h-9 w-9 cursor-pointer", className)}
    >
      <RxSun className="scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
      <RxMoon className="absolute scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
      <span className="sr-only">Toggle theme</span>
    </Button>
  )
}
