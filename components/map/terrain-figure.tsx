"use client"

import dynamic from "next/dynamic"

import { Skeleton } from "@/components/ui/skeleton"

const HEIGHT = "h-[70vh] max-h-[36rem]"

// deck.gl needs WebGL, so the map only renders in the browser
const TerrainMap = dynamic(() => import("./deck/terrain-map"), {
  ssr: false,
  loading: () => <Skeleton className={HEIGHT} />,
})

/** The map itself, to try, in the article about how it is made */
export default function TerrainFigure() {
  return (
    <figure
      className="not-prose my-6"
      aria-label="3D map of the land and the sea floor around Puget Sound"
    >
      <TerrainMap heightClassName={HEIGHT} />
      <figcaption className="mt-2 text-sm text-muted-foreground">
        Drag to move the map, or drag with the right mouse button or two fingers
        to turn and tilt it. To zoom, pinch, double-click, or hold Ctrl or ⌘ and
        scroll. The wave button hides the sea floor.
      </figcaption>
    </figure>
  )
}
