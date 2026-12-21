import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Drifter Pathways: Puget Sound",
  heading: "Puget Sound: Drifter Pathways",
  description:
    "Choose when to start and stop drifting, then hover over the map to see where simulated surface drifters near any spot travel, using the most recent LiveOcean daily forecast.",
  keywords: [
    "drifters",
    "pathways",
    "particle tracking",
    "surface currents",
    "connectivity",
    "flushing",
    "ebb tide",
    "flood tide",
    "Salish Sea",
    "map",
  ],
  body: "This map uses the same simulated surface drifter tracks as the Puget Sound Drifter Tracks page, from the most recent LiveOcean daily forecast. Instead of playing the whole forecast forward in time, it shows the paths of only the drifters that are under your mouse at a chosen time, for as long as you choose. Exploring pathways: move your mouse over the water. Lines grow outward from the mouse location, tracing where each nearby drifter goes next, with a dot marking its current position. The colour along a line shows the time since the drift start, from violet at the start to amber at the end. When you move the mouse, the lines clear and start again from the new location. On a touch screen, tap the map instead. The box on the map over the Olympic Peninsula shows how many drifters are nearby and how far into the drift the animation has reached. Choosing the drift start and end: the slider below the map has two handles. The left handle sets the drift start: only drifters that are near the mouse at that moment are followed, so moving it shows how the same spot connects to different places as the tides change. The right handle sets the drift end. The time between the two handles is the drift duration, from one hour up to the full three days of the forecast. The search area is a small circle around the mouse, so zooming in looks at a more precise spot, and zooming out gathers drifters from a wider area. When fewer than five drifters are inside it, the five nearest are shown. You can still pan and zoom the map as usual. Questions to explore: Where does water near this beach end up after six hours, or after three days? Does water in this inlet stay in the inlet or flush out to the main basin? Does the answer change if you start on an ebb tide instead of a flood tide? How do the pathways change from one side of a channel to the other?",
}
