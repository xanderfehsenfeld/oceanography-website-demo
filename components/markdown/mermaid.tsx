"use client"

import { useEffect, useRef } from "react"
import clsx from "clsx"
import mermaid from "mermaid"

interface MermaidProps {
  chart: string
  className?: string
}

mermaid.initialize({
  theme: "neutral",
})

const Mermaid = ({ chart, className }: MermaidProps) => {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!ref.current) return

    ref.current.innerHTML = chart

    try {
      mermaid.contentLoaded()
    } catch (error) {
      console.error("Mermaid diagram render error:", error)
    }
  }, [chart])

  return <div className={clsx("mermaid", className)} ref={ref} />
}

export default Mermaid
