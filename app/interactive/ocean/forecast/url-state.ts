import { mapCamera, numberLists, oneOf } from "@/lib/url-state"

import { FORECAST_VARIABLES } from "./variables"

/**
 * What the forecast page keeps in its address, and what a link to it can
 * ask for, such as `?v=oxygen&z=bottom`. A forecast movie's "View more" is
 * such a link (components/forecast-movie/explorer-link.ts).
 */
export const FORECAST_URL_STATE = {
  region: oneOf("r", ["full", "wgh"], "full"),
  variable: oneOf(
    "v",
    FORECAST_VARIABLES.map((v) => v.id),
    "salt"
  ),
  level: oneOf("z", ["surface", "10", "30", "100", "bottom"], "surface"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
  /** lat, lng of each pin */
  pins: numberLists("p", 2),
  /** lat, lng of each corner of a cross-section's line */
  section: numberLists("x", 2),
}
