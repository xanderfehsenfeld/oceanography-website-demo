import type { ButtonHTMLAttributes } from "react"

/**
 * Button for the map's controls panel, which is always dark. (Radix Themes'
 * soft buttons follow the page theme and turn dim blue-on-black there.)
 */
export default function PanelButton({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded bg-white/12 px-2 text-xs text-white hover:bg-white/22 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none disabled:cursor-default disabled:opacity-40 ${className}`}
    />
  )
}
