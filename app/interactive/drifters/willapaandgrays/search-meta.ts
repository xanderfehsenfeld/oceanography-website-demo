import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Drifters: Willapa & Grays",
  heading: "Willapa Bay & Grays Harbor Drifter Tracks",
  description:
    "The map plot shows tracks from simulated drifter tracks over three days from the most recent LiveOcean daily forecast.",
  keywords: [
    "drifters",
    "drifter tracks",
    "particle tracking",
    "Willapa Bay",
    "Grays Harbor",
    "outer coast",
    "estuary",
    "map",
  ],
  body: "The map plot shows tracks from simulated drifter tracks over three days from the most recent LiveOcean daily forecast. At the start time you can see the initial drifter release locations as two clusters of blue dots near the beaches north and south of Willapa Bay. The thin blue lines show the tracks that the drifters take over the full three days, about six tidal cycles. Using the Time Slider you can see where each particle goes in time. If you click on the map with some drifters nearby they will be highlighted, along with their paths: solid for the way travelled so far, dashed for the way still to go. They will stay highlighted when you use the Time Slider. By selecting different groups of particles at different times you can explore questions such as: Where do all the particles from the North release site go? or Where did all the particles that ended up in some place come from? The model used here is a high-resolution model of these two estuaries, nested inside the larger LiveOcean model. It has 200 m horizontal resolution, 30 vertical layers, and wetting-and-drying of the intertidal. The particles are tracked in 3-D, including dispersion due to turbulence.",
}
