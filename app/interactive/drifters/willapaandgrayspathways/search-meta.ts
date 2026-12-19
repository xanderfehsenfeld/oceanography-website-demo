import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Drifter Pathways: Willapa & Grays",
  heading: "Willapa Bay & Grays Harbor Drifter Pathways",
  description:
    "Choose when to start and stop drifting, then hover over the map to see where simulated drifters near any spot travel, using the most recent LiveOcean daily forecast.",
  keywords: [
    "drifters",
    "pathways",
    "particle tracking",
    "Willapa Bay",
    "Grays Harbor",
    "outer coast",
    "estuary",
    "where the water goes",
    "connectivity",
    "map",
  ],
  body: "This map uses the same simulated drifter tracks as the Willapa Bay & Grays Harbor Drifter Tracks page. The drifters are released in two clusters near the beaches north and south of Willapa Bay and tracked for three days, about six tidal cycles. Instead of playing the forecast forward in time, this map shows the paths of only the drifters that are under your mouse at a chosen time, for as long as you choose. Move your mouse over the water near the release sites or along the coast. Green lines grow outward from the mouse location, tracing where each nearby drifter goes next, with a blue dot marking its current position. When you move the mouse, the lines clear and start again from the new location. On a touch screen, tap the map instead. The box on the map shows how many drifters are nearby and how far into the drift the animation has reached. You can still pan and zoom the map as usual; zooming in narrows the search to a more precise spot. The slider below the map has two handles. The left handle sets the drift start: only drifters near the mouse at that moment are followed. The right handle sets the drift end. The time between them is the drift duration, from one hour up to the full three days. By hovering over different places and times you can explore questions such as: Does water near the mouth of Willapa Bay get carried into the estuary or along the coast? Where do particles near a given beach end up after one tidal cycle, or after three days? The model used here is a high-resolution model of these two estuaries, nested inside the larger LiveOcean model. It has 200 m horizontal resolution, 30 vertical layers, and wetting-and-drying of the intertidal. The particles are tracked in 3-D, including dispersion due to turbulence.",
}
