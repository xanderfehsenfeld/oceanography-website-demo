import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Drifters",
  heading: "Drifters: where the water goes",
  description:
    "Simulated drifters from the most recent LiveOcean forecast on one map: Puget Sound and the straits, Willapa Bay and Grays Harbor, and six release sites in Willapa Bay. Play all of them through three days, or point at the water to see where drifters from that spot go.",
  keywords: [
    "drifters",
    "drifter tracks",
    "pathways",
    "particle tracking",
    "surface currents",
    "transport",
    "connectivity",
    "flushing",
    "ebb tide",
    "flood tide",
    "Puget Sound",
    "Salish Sea",
    "Willapa Bay",
    "Grays Harbor",
    "outer coast",
    "estuary",
    "custom release sites",
    "convergence fronts",
    "time slider",
    "map",
  ],
  body: "The map shows simulated drifters from the most recent LiveOcean daily forecast. Two switches on the map choose what is shown. The first is the area, and the map flies there: Puget Sound and the straits; Willapa Bay and Grays Harbor; and Willapa Bay with six release sites, a simulation of 2025. The second is the view: all drifters, or from one spot. All drifters: at the start time you can see the initial drifter release locations as blue dots. Using the time slider you can see where each particle goes in time. Use the playback buttons to play the forecast at different speeds. The tail behind each drifter shows where it was over the last three hours, so a long tail means a fast current. If you click on a drifter, a line will appear showing its path over the length of the forecast: solid for the way travelled so far, dashed for the way still to go. If you click on the map (not a single drifter), all the drifters within a certain distance will be highlighted. Increase or decrease the area of selection by zooming in or out of the map. By selecting different groups of particles at different times you can explore questions such as: Where do all the particles from one place go? or Where did all the particles that ended up in some place come from? From one spot: it shows the paths of only the drifters that are under your mouse at a chosen time, for as long as you choose. Move your mouse over the water. Lines grow outward from the mouse location, tracing where each nearby drifter goes next, with a dot marking its current position. The colour along a line shows the time since the drift start, from violet at the start to amber at the end. Click to hold the lines where they are, and click again to let them follow the mouse. Only drifters in water joined to the mouse are followed, not those across a peninsula or an island. On a touch screen, tap the map instead. The Where they go box puts the paths into words: the named waters where the drifters begin, the ones most of them pass through and about how long that takes, and where they end up. The slider below the map has two handles. The left handle sets the drift start and the right handle the drift end, from one hour up to the full three days of the forecast. The search area is a small circle around the mouse, so zooming in looks at a more precise spot, and zooming out gathers drifters from a wider area. When fewer than five drifters are inside it, the five nearest are shown. Questions to explore: Where does water near this beach end up after six hours, or after three days? Does water in this inlet stay in the inlet or flush out to the main basin? Does the answer change if you start on an ebb tide instead of a flood tide? The areas: in Puget Sound the drifters are released at the surface over the whole Sound and the straits. In Willapa Bay and Grays Harbor they start as two clusters near the beaches north and south of Willapa Bay, and thin lines show the tracks over the full three days, about six tidal cycles; the particles are tracked in 3-D, including dispersion due to turbulence. The Willapa Bay 2025 simulation has six clusters in and near the bay; its particles stay at the ocean surface, and so can accumulate along convergence fronts. Both use a high-resolution model of these two estuaries, nested inside the larger LiveOcean model, with 200 m horizontal resolution, 30 vertical layers, and wetting-and-drying of the intertidal. The tides in this model tend to lag real tides by about an hour.",
}
