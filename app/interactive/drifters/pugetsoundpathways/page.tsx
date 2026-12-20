import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import DrifterPathways from "../_pathways/DrifterPathways"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/drifters/pugetsoundpathways")

export default async function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb
        paths={["drifters", "pugetsoundpathways"]}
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
            dataFilenames={{ tracks: "PS_tracks.json", times: "PS_times.json" }}
            initialLat={48}
            initialLong={-123}
            initialZoomLevel={8}
            // Over the Olympic Peninsula
            textBox={{
              anchor: [48.02, -123.95],
              refZoom: 8,
              width: 175,
              height: 150,
            }}
          >
            <h3>Puget Sound Drifter Pathways</h3>

            <p>
              This map uses the same simulated surface drifter tracks as the{" "}
              <Link href="/interactive/drifters/pugetsound">
                Puget Sound Drifter Tracks
              </Link>{" "}
              page, from the most recent LiveOcean daily forecast. Instead of
              playing the whole forecast forward in time, it shows the paths of
              only the drifters that are under your mouse at a chosen time, for
              as long as you choose.
            </p>

            <h4>Exploring pathways</h4>

            <p>
              Move your mouse over the water. Green lines grow outward from the
              mouse location, tracing where each nearby drifter goes next, with
              a blue dot marking its current position. When you move the mouse,
              the lines clear and start again from the new location. On a touch
              screen, tap the map instead. The box on the map over the Olympic
              Peninsula shows how many drifters are nearby and how far into the
              drift the animation has reached.
            </p>

            <h4>Choosing the drift start and end</h4>

            <p>
              The slider below the map has two handles. The left handle sets the{" "}
              <strong>drift start</strong>: only drifters that are near the
              mouse at that moment are followed, so moving it shows how the same
              spot connects to different places as the tides change. The right
              handle sets the <strong>drift end</strong>. The time between the
              two handles is the drift duration, from one hour up to the full
              three days of the forecast.
            </p>

            <p>
              The search area is a small circle around the mouse, so zooming in
              looks at a more precise spot, and zooming out gathers drifters
              from a wider area. You can still pan and zoom the map as usual.
            </p>

            <h4>Questions to explore</h4>

            <p>
              Use this view to ask questions such as: Where does water near this
              beach end up after six hours, or after three days? Does water in
              this inlet stay in the inlet or flush out to the main basin? Does
              the answer change if you start on an ebb tide instead of a flood
              tide? How do the pathways change from one side of a channel to the
              other?
            </p>
          </DrifterPathways>
        </section>
        <Pagination
          pathname={"drifters/pugetsoundpathways"}
          prefix="interactive"
        />
      </Typography>
    </section>
  )
}
