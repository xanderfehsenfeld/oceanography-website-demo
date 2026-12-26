import { WebMercatorViewport } from "@deck.gl/core"

import type { UnitSystem } from "@/lib/units"
import { defaultsOf, formatSearch } from "@/lib/url-state"
import { toSiteZoom } from "@/components/map/deck/deck-map"
import { FORECAST_URL_STATE } from "@/app/interactive/ocean/forecast/url-state"
import {
  levelLabel,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import type { DrifterSetId, MovieBounds, MovieSpec } from "./movies"

/** The page of each set of drifters */
const DRIFTER_PAGES: Record<DrifterSetId, { href: string; about: string }> = {
  PS: {
    href: "/interactive/drifters/pugetsound",
    about: "the Puget Sound drifter tracks",
  },
  wgh0: {
    href: "/interactive/drifters/willapaandgrays",
    about: "the Willapa Bay and Grays Harbor drifter tracks",
  },
}

/** The camera (latitude, longitude, site zoom) that shows an area in a window */
function cameraOn(
  bounds: MovieBounds,
  window: { width: number; height: number }
): number[] {
  // The page's header and time controls take some of the window
  const { latitude, longitude, zoom } = new WebMercatorViewport({
    width: Math.max(200, window.width),
    height: Math.max(200, window.height * 0.75),
  }).fitBounds([
    [bounds.west, bounds.south],
    [bounds.east, bounds.north],
  ])
  return [latitude, longitude, Math.round(toSiteZoom(zoom) * 100) / 100]
}

/**
 * The interactive page with more about what a movie shows, opened on the
 * same quantity, depth and area. The currents go to the drifters they are
 * drawn from.
 */
export function explorerLink(
  spec: MovieSpec,
  window: { width: number; height: number },
  system: UnitSystem
): { href: string; about: string } {
  if (spec.drifters) return DRIFTER_PAGES[spec.drifters]
  const search = formatSearch(FORECAST_URL_STATE, {
    ...defaultsOf(FORECAST_URL_STATE),
    region: spec.region,
    variable: spec.variable,
    level: spec.level,
    // The Willapa and Grays model opens on the movies' area by itself
    camera:
      spec.region === "full" && spec.bounds
        ? cameraOn(spec.bounds, window)
        : null,
  })
  return {
    href: `/interactive/ocean/forecast${search}`,
    about: `${levelLabel(spec.level, system).toLowerCase()} ${variableById(spec.variable).label.toLowerCase()} in the three-day forecast`,
  }
}
