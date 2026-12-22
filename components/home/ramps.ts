import { reversed, sequential, type Interpolator } from "@/lib/ocean/colormap"

/** A colour ramp of the maps, as CSS */
const css = (ramp: Interpolator) =>
  `linear-gradient(to right, ${Array.from({ length: 9 }, (_, i) => ramp(i / 8)).join(", ")})`

/** The ramps of the tools whose maps the year is made of */
export const YEAR_RAMPS = {
  salinity: css(sequential("blues")),
  phytoplankton: css(sequential("greens")),
  temperature: css(sequential("oranges")),
  oxygen: css(reversed(sequential("oranges"))),
}
