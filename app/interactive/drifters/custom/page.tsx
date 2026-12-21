import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import DrifterTracks from "../_tracks/DrifterTracks"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/drifters/custom")

export default async function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb
        paths={["drifters", "custom"]}
        prefix={"/interactive"}
      />
      <div className="space-y-4">
        <h1 className="text-3xl font-semibold">
          {searchMeta.heading ?? searchMeta.title}
        </h1>
        <p className="text-sm">{searchMeta.description}</p>
        <Separator />
      </div>
      <Typography>
        <section className="pb-4">
          <DrifterTracks
            dataFilenames={{
              tracks: "willapa25_tracks.json",
              times: "willapa25_times.json",
            }}
            initialLat={46.725}
            initialLong={-124.05}
            initialZoomLevel={9}
            showAllLines
          >
            <h3> Willapa Bay Customized Drifter Tracks</h3>

            <p>
              The map plot shows tracks from simulated drifter tracks over three
              days from the most recent LiveOcean daily forecast. At the start
              time you can see the initial drifter release locations as six
              clusters of blue dots at locations in and near Willapa Bay. The
              magenta lines show the tracks that the drifters take over the full
              three days, about six tidal cycles.
            </p>
            <p>
              Using the "Time Slider" you can see where each particle goes in
              time. If you click on the map with some drifters nearby they will
              turn yellow. They will stay yellow when you use the Time Slider. By
              selecting different groups of particles at different times you can
              explore questions such as: Where do all the particles from a given
              release site go? or Where did all the particles that ended up in
              some place come from?
            </p>
            <p>
              The model used here is a high-resolution model of these two
              estuaries, nested inside the larger LiveOcean model. It has 200 m
              horizontal resolution, 30 vertical layers, and wetting-and-drying
              of the intertidal. The particles stay at the ocean surface, and so
              can accumulate along convergence fronts. The tides in this model
              tend to lag real tides by about an hour. This is something that
              will be improved in the next version of the model.
            </p>
          </DrifterTracks>
        </section>
        <Pagination pathname={"drifters/custom"} prefix="interactive" />
      </Typography>
    </section>
  )
}
