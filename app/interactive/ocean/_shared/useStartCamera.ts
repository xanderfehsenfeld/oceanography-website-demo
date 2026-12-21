import { useState } from "react"

import {
  fillingCamera,
  isWideWindow,
} from "@/components/map/deck/land/map-frame"

/** Latitude, longitude and site zoom */
type Camera = number[]

/**
 * Where a page's map opens: the camera in its link, or the page's own, which
 * is closer where the map fills the window than on a phone (`narrow`). Null
 * until the link has been read (`ready`); after that it does not change, as
 * a map only reads its camera when it is made.
 */
export function useStartCamera(
  ready: boolean,
  linked: Camera | null,
  narrow: Camera,
  wide: () => Camera = fillingCamera
) {
  const [start, setStart] = useState<{
    initial: Camera
    toLink: (at: { lat: number; lng: number; zoom: number }) => Camera | null
  } | null>(null)

  if (ready && !start) {
    const home = isWideWindow() ? wide() : narrow
    setStart({
      initial: linked ?? home,
      /** What to keep in the link: null while the map is where it opened */
      toLink: (camera) => {
        const now = [camera.lat, camera.lng, camera.zoom]
        return now.some((v, i) => Math.abs(v - home[i]) > 1e-3) ? now : null
      },
    })
  }
  return start
}
