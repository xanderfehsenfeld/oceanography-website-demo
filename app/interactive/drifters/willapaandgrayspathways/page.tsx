import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import DrifterPathways from "../_pathways/DrifterPathways"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/drifters/willapaandgrayspathways")

export default async function Pages() {
  return (
    <section className="flex-3 pb-4">
      <ArticleBreadcrumb
        paths={["drifters", "willapaandgrayspathways"]}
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
          <DrifterPathways
            dataFilenames={{
              tracks: "wgh0_tracks.json",
              times: "wgh0_times.json",
            }}
            initialLat={46.55}
            initialLong={-124.05}
            initialZoomLevel={9}
            // Over the land between Grays Harbor and Willapa Bay
            textBox={{
              anchor: [46.88, -124.02],
              refZoom: 9,
              width: 150,
              height: 120,
            }}
          >
            <h3>Willapa Bay & Grays Harbor Drifter Pathways</h3>

            <p>
              This map uses the same simulated drifter tracks as the{" "}
              <Link href="/interactive/drifters/willapaandgrays">
                Willapa Bay & Grays Harbor Drifter Tracks
              </Link>{" "}
              page. The drifters are released in two clusters near the beaches
              north and south of Willapa Bay and tracked for three days, about
              six tidal cycles. Instead of playing the forecast forward in time,
              this map shows the paths of only the drifters that are under your
              mouse at a chosen time, for as long as you choose.
            </p>
            <p>
              Move your mouse over the water near the release sites or along the
              coast. Green lines grow outward from the mouse location, tracing
              where each nearby drifter goes next, with a blue dot marking its
              current position. When you move the mouse, the lines clear and
              start again from the new location. On a touch screen, tap the map
              instead. The box on the map shows how many drifters are nearby and
              how far into the drift the animation has reached. You can still
              pan and zoom the map as usual; zooming in narrows the search to a
              more precise spot.
            </p>
            <p>
              The slider below the map has two handles. The left handle sets the{" "}
              <strong>drift start</strong>: only drifters near the mouse at that
              moment are followed. The right handle sets the{" "}
              <strong>drift end</strong>. The time between them is the drift
              duration, from one hour up to the full three days.
            </p>
            <p>
              By hovering over different places and times you can explore
              questions such as: Does water near the mouth of Willapa Bay get
              carried into the estuary or along the coast? Where do particles
              near a given beach end up after one tidal cycle, or after three
              days?
            </p>
            <p>
              The model used here is a high-resolution model of these two
              estuaries, nested inside the larger LiveOcean model. It has 200 m
              horizontal resolution, 30 vertical layers, and wetting-and-drying
              of the intertidal. The particles are tracked in 3-D, including
              dispersion due to turbulence.
            </p>
          </DrifterPathways>
        </section>
        <Pagination
          pathname={"drifters/willapaandgrayspathways"}
          prefix="interactive"
        />
      </Typography>
    </section>
  )
}
