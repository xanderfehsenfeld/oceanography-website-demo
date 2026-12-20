import type { ButtonHTMLAttributes } from "react"

/**
 * Button for the map's controls panel, which is the opposite of the page
 * theme, so it is coloured from the map-panel tokens. (Radix Themes' soft
 * buttons turn dim blue-on-black there.)
 */
export default function PanelButton({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded bg-map-panel-foreground/12 px-2 text-xs text-map-panel-foreground hover:bg-map-panel-foreground/22 focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-40 ${className}`}
    />
  )
}
