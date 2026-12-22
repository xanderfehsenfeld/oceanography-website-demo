import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import DrifterPathways from "../_pathways/DrifterPathways"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(
  searchMeta,
  "/interactive/drifters/pugetsoundpathways"
)

export default async function Pages() {
  return (
    <ExplorerPage paths={["drifters", "pugetsoundpathways"]} meta={searchMeta}>
      <DrifterPathways
        about={{
          title: "Puget Sound drifter pathways",
          summary:
            "Point at the water to see where drifters starting near there go, in the latest three-day LiveOcean forecast. Click to hold a spot. The two handles under the map set when the drift starts and ends.",
        }}
        dataFilenames={{ tracks: "PS_tracks.json", times: "PS_times.json" }}
        initialLat={47.8}
        initialLong={-122.75}
        initialZoomLevel={9.2}
      >
        <h3>Puget Sound Drifter Pathways</h3>

        <p>
          This map uses the same simulated surface drifter tracks as the{" "}
          <Link href="/interactive/drifters/pugetsound">
            Puget Sound Drifter Tracks
          </Link>{" "}
          page, from the most recent LiveOcean daily forecast. Instead of
          playing the whole forecast forward in time, it shows the paths of only
          the drifters that are under your mouse at a chosen time, for as long
          as you choose.
        </p>

        <h4>Exploring pathways</h4>

        <p>
          Move your mouse over the water. Lines grow outward from the mouse
          location, tracing where each nearby drifter goes next, with a dot
          marking its current position. The colour along a line shows the time
          since the drift start, from violet at the start to amber at the end.
          When you move the mouse, the lines clear and start again from the new
          location. Click to hold the lines where they are, and click again to
          let them follow the mouse. Only drifters in water joined to the mouse
          are followed, not those across a peninsula or an island. On a touch
          screen, tap the map instead. The box on the map over the Olympic
          Peninsula shows how many drifters are nearby and how far into the
          drift the animation has reached.
        </p>

        <p>
          The <strong>Where they go</strong> box puts the paths into words: the
          named waters where the drifters begin, the ones most of them pass
          through and about how long that takes, and where they end up, with how
          many go to each place when they part ways. It closes with their
          average speed over the whole drift. Waters that only a few drifters
          reach are left out, and the edges between named waters are
          approximate.
        </p>

        <h4>Choosing the drift start and end</h4>

        <p>
          The slider below the map has two handles. The left handle sets the{" "}
          <strong>drift start</strong>: only drifters that are near the mouse at
          that moment are followed, so moving it shows how the same spot
          connects to different places as the tides change. The right handle
          sets the <strong>drift end</strong>. The time between the two handles
          is the drift duration, from one hour up to the full three days of the
          forecast.
        </p>

        <p>
          The search area is a small circle around the mouse, so zooming in
          looks at a more precise spot, and zooming out gathers drifters from a
          wider area. When fewer than five drifters are inside it, the five
          nearest are shown. When fewer than five drifters are inside it, the
          five nearest are shown. You can still pan and zoom the map as usual.
        </p>

        <h4>Questions to explore</h4>

        <p>
          Use this view to ask questions such as: Where does water near this
          beach end up after six hours, or after three days? Does water in this
          inlet stay in the inlet or flush out to the main basin? Does the
          answer change if you start on an ebb tide instead of a flood tide? How
          do the pathways change from one side of a channel to the other?
        </p>
        <Pagination
          pathname={"drifters/pugetsoundpathways"}
          prefix="interactive"
        />
      </DrifterPathways>
    </ExplorerPage>
  )
}
