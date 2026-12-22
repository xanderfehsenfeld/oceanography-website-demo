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
 * a map only reads its camera when it is made. A page with more than one map
 * names the one shown (`map`): each opens anew.
 */
export function useStartCamera(
  ready: boolean,
  linked: Camera | null,
  narrow: Camera,
  wide: () => Camera = fillingCamera,
  map = ""
) {
  const open = () => {
    const home = isWideWindow() ? wide() : narrow
    return {
      map,
      initial: linked ?? home,
      /** What to keep in the link: null while the map is where it opened */
      toLink: (camera: { lat: number; lng: number; zoom: number }) => {
        const now = [camera.lat, camera.lng, camera.zoom]
        return now.some((v, i) => Math.abs(v - home[i]) > 1e-3) ? now : null
      },
    }
  }
  const [start, setStart] = useState(() => (ready ? open() : null))
  if (ready && start?.map !== map) {
    const next = open()
    setStart(next)
    return next
  }
  return start
}
