import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import { Measure } from "@/components/settings/measure"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import DrifterTracks from "../_tracks/DrifterTracks"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(
  searchMeta,
  "/interactive/drifters/willapaandgrays"
)

export default async function Pages() {
  return (
    <ExplorerPage paths={["drifters", "willapaandgrays"]} meta={searchMeta}>
      <DrifterTracks
        about={{
          title: "Willapa Bay & Grays Harbor drifter tracks",
          summary:
            "Where simulated drifters go over the three days of the latest LiveOcean forecast, about six tidal cycles. Click a drifter to see its path, or the water to follow all the drifters nearby; click where there are none to clear.",
        }}
        dataFilenames={{
          tracks: "wgh0_tracks.json",
          times: "wgh0_times.json",
        }}
        initialLat={46.6}
        initialLong={-124.15}
        initialZoomLevel={9.8}
        showAllLines
      >
        <h3> Willapa Bay & Grays Harbor Drifter Tracks</h3>

        <p>
          The map plot shows tracks from simulated drifter tracks over three
          days from the most recent LiveOcean daily forecast. At the start time
          you can see the initial drifter release locations as two clusters of
          blue dots near the beaches north and south of Willapa Bay. The thin
          blue lines show the tracks that the drifters take over the full three
          days, about six tidal cycles.
        </p>
        <p>
          Using the "Time Slider" you can see where each particle goes in time.
          If you click on the map with some drifters nearby they will be
          highlighted, along with their paths: solid for the way travelled so
          far, dashed for the way still to go. They will stay highlighted when
          you use the Time Slider. By selecting different groups of particles at
          different times you can explore questions such as: Where do all the
          particles from the North release site go? or Where did all the
          particles that ended up in some place come from?
        </p>
        <p>
          The model used here is a high-resolution model of these two estuaries,
          nested inside the larger LiveOcean model. It has{" "}
          <Measure of={200} unit="m" /> horizontal resolution, 30 vertical
          layers, and wetting-and-drying of the intertidal. The particles are
          tracked in 3-D, including dispersion due to turbulence.
        </p>
        <Pagination
          pathname={"drifters/willapaandgrays"}
          prefix="interactive"
        />
      </DrifterTracks>
    </ExplorerPage>
  )
}
