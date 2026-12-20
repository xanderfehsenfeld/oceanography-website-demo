"use client"

import {
  ThemeProvider as NextThemesProvider,
  ThemeProviderProps,
} from "next-themes"

export function ThemeProvider({ children, ...props }: ThemeProviderProps) {
  return (
    // The page's base font, colours and stacking context: see globals.css
    <div className="site-root">
      <NextThemesProvider {...props}>{children}</NextThemesProvider>
    </div>
  )
}
