import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import { Measure } from "@/components/settings/measure"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import DrifterTracks from "../_tracks/DrifterTracks"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/drifters/custom")

export default async function Pages() {
  return (
    <ExplorerPage paths={["drifters", "custom"]} meta={searchMeta}>
      <DrifterTracks
        about={{
          title: "Willapa Bay customized drifter tracks",
          summary:
            "Where simulated drifters from six places in and near Willapa Bay go over the three days of the latest LiveOcean forecast. Click a drifter to see its path, or the water to follow all the drifters nearby; click where there are none to clear.",
        }}
        dataFilenames={{
          tracks: "willapa25_tracks.json",
          times: "willapa25_times.json",
        }}
        initialLat={46.5}
        initialLong={-124.15}
        initialZoomLevel={10}
        showAllLines
      >
        <h3> Willapa Bay Customized Drifter Tracks</h3>

        <p>
          The map plot shows tracks from simulated drifter tracks over three
          days from the most recent LiveOcean daily forecast. At the start time
          you can see the initial drifter release locations as six clusters of
          blue dots at locations in and near Willapa Bay. The thin blue lines
          show the tracks that the drifters take over the full three days, about
          six tidal cycles.
        </p>
        <p>
          Using the "Time Slider" you can see where each particle goes in time.
          If you click on the map with some drifters nearby they will be
          highlighted, along with their paths: solid for the way travelled so
          far, dashed for the way still to go. They will stay highlighted when
          you use the Time Slider. By selecting different groups of particles at
          different times you can explore questions such as: Where do all the
          particles from a given release site go? or Where did all the particles
          that ended up in some place come from?
        </p>
        <p>
          The model used here is a high-resolution model of these two estuaries,
          nested inside the larger LiveOcean model. It has{" "}
          <Measure of={200} unit="m" /> horizontal resolution, 30 vertical
          layers, and wetting-and-drying of the intertidal. The particles stay
          at the ocean surface, and so can accumulate along convergence fronts.
          The tides in this model tend to lag real tides by about an hour. This
          is something that will be improved in the next version of the model.
        </p>
        <Pagination pathname={"drifters/custom"} prefix="interactive" />
      </DrifterTracks>
    </ExplorerPage>
  )
}
