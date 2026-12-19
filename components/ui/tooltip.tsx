import { ReactNode, useEffect, useRef, useState } from "react"

export const Tooltip = ({
  x,
  y,
  children,
}: {
  x: number
  y: number
  children: ReactNode
}) => {
  const [{ top, left }, setTopLeft] = useState({ top: y, left: x })

  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const boundingDiv = ref.current?.getBoundingClientRect() as DOMRect

    setTopLeft({
      top: y - (boundingDiv.height + 13),
      left: x - boundingDiv.width / 2,
    })
  }, [x, y, setTopLeft])

  return (
    <div
      ref={ref}
      style={{
        top,
        left,
        position: "absolute",
        zIndex: 600,
        // Never under the pointer's hit test, or hover would flicker
        pointerEvents: "none",
      }}
    >
      {/* Same surface as the other map controls (see .map-surface) */}
      <div
        role="tooltip"
        className="map-surface pointer-events-none relative rounded border px-2 py-1 text-xs shadow-md"
        style={{ maxWidth: 360 }}
      >
        {children}
        <svg
          aria-hidden
          className="absolute top-full left-[calc(50%-8px)] block fill-map-panel"
          width="16"
          height="8"
          viewBox="0 0 30 10"
          preserveAspectRatio="none"
        >
          <polygon points="0,0 30,0 15,10"></polygon>
        </svg>
      </div>
    </div>
  )
}
