"use client"

import { useRef, useState, type ReactNode } from "react"

/**
 * A time strip with a card for the hour under the pointer: the time, and
 * what `describe` says of it, such as the sea level and the wind then.
 */
export default function HoverStrip({
  range: [i0, i1],
  describe,
  children,
  className = "",
}: {
  /** the first and last hour on the strip */
  range: [number, number]
  describe: (index: number) => ReactNode
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ i: number; x: number; width: number } | null>(
    null
  )
  return (
    <div
      ref={ref}
      className={`relative ${className}`}
      onPointerMove={(e) => {
        const el = ref.current
        if (!el || i1 <= i0 || e.pointerType === "touch") return
        const box = el.getBoundingClientRect()
        const f = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
        setAt({
          i: i0 + Math.round(f * (i1 - i0)),
          x: f * box.width,
          width: box.width,
        })
      }}
      onPointerLeave={() => setAt(null)}
    >
      {children}
      {at && (
        <div
          role="status"
          className="map-surface pointer-events-none absolute bottom-full z-20 mb-1 w-max max-w-64 rounded border px-2 py-1 text-xs leading-snug shadow"
          style={{
            left: at.x,
            transform: `translateX(${at.x > at.width - 130 ? "-100%" : at.x < 130 ? "0" : "-50%"})`,
          }}
        >
          {describe(at.i)}
        </div>
      )}
    </div>
  )
}
