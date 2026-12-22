import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import DrifterTracks from "../_tracks/DrifterTracks"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(
  searchMeta,
  "/interactive/drifters/pugetsound"
)

export default async function Pages() {
  return (
    <ExplorerPage paths={["drifters", "pugetsound"]} meta={searchMeta}>
      <DrifterTracks
        about={{
          title: "Puget Sound drifter tracks",
          summary:
            "Where simulated drifters released at the surface go over the three days of the latest LiveOcean forecast. Click a drifter to see its whole path, or the water to follow all the drifters nearby; click where there are none to clear.",
        }}
        dataFilenames={{ tracks: "PS_tracks.json", times: "PS_times.json" }}
        initialLat={47.8}
        initialLong={-122.75}
        initialZoomLevel={9.2}
        speedMultiplier={4}
      >
        <h3>Puget Sound Drifter Tracks</h3>

        <p>
          The map plot shows tracks from simulated surface drifter tracks over
          three days from the most recent LiveOcean daily forecast. At the start
          time you can see the initial drifter release locations as blue dots.
          Using the "Time Slider" you can see where each particle goes in time.
          Use the playback buttons to play the forecast at different speeds. The
          tail behind each drifter shows where it was over the last three hours,
          so a long tail means a fast current. The tail behind each drifter
          shows where it was over the last three hours, so a long tail means a
          fast current.
        </p>

        <h4>Selecting a single drifter</h4>

        <p>
          If you click on a drifter, a line will appear showing its path over
          the length of the forecast: solid for the way travelled so far, dashed
          for the way still to go. Use this feature to determine the origin and
          destination of any single drifter.
        </p>

        <h4>Selecting and tracking groups of drifters</h4>

        <p>
          If you click on the map (not a single drifter), all the drifters
          within a certain distance will be highlighted. Increase or decrease
          the area of selection by zooming in or out of the map. By selecting
          different groups of particles at different times you can explore
          questions such as: Where do all the particles from one place go? or
          Where did all the particles that ended up in some place come from?
        </p>
        <Pagination pathname={"drifters/pugetsound"} prefix="interactive" />
      </DrifterTracks>
    </ExplorerPage>
  )
}
