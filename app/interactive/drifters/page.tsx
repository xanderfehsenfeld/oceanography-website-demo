import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import { Measure } from "@/components/settings/measure"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import DrifterExplorer from "./DrifterExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/drifters")

export default async function Pages() {
  return (
    <ExplorerPage paths={["drifters"]} meta={searchMeta}>
      <DrifterExplorer>
        <h3>Drifters</h3>

        <p>
          The map shows simulated drifters from the most recent LiveOcean daily
          forecast. Two switches on the map choose what is shown: the{" "}
          <strong>area</strong>, which the map flies to, and the{" "}
          <strong>view</strong>, all the drifters or the paths from one spot.
        </p>

        <h4>All drifters</h4>

        <p>
          At the start time you can see the initial drifter release locations as
          blue dots. Using the time slider you can see where each particle goes
          in time. Use the playback buttons to play the forecast at different
          speeds. The tail behind each drifter shows where it was over the last
          three hours, so a long tail means a fast current.
        </p>
        <p>
          If you click on a drifter, a line will appear showing its path over
          the length of the forecast: solid for the way travelled so far, dashed
          for the way still to go. Use this to find the origin and destination
          of any single drifter.
        </p>
        <p>
          If you click on the map (not a single drifter), all the drifters
          within a certain distance will be highlighted, and stay so when you
          use the time slider. Increase or decrease the area of selection by
          zooming in or out of the map. By selecting different groups of
          particles at different times you can explore questions such as: Where
          do all the particles from one place go? or Where did all the particles
          that ended up in some place come from?
        </p>

        <h4>From one spot</h4>

        <p>
          Instead of playing the whole forecast forward in time, this view shows
          the paths of only the drifters that are under your mouse at a chosen
          time, for as long as you choose.
        </p>
        <p>
          Move your mouse over the water. Lines grow outward from the mouse
          location, tracing where each nearby drifter goes next, with a dot
          marking its current position. The colour along a line shows the time
          since the drift start, from violet at the start to amber at the end.
          When you move the mouse, the lines clear and start again from the new
          location. Click to hold the lines where they are, and click again to
          let them follow the mouse. Only drifters in water joined to the mouse
          are followed, not those across a peninsula or an island. On a touch
          screen, tap the map instead. A box on the map shows how many drifters
          are nearby and how far into the drift the animation has reached.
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
          nearest are shown.
        </p>
        <p>
          Use this view to ask questions such as: Where does water near this
          beach end up after six hours, or after three days? Does water in this
          inlet stay in the inlet or flush out to the main basin? Does the
          answer change if you start on an ebb tide instead of a flood tide?
        </p>

        <h4>The areas</h4>

        <p>
          <strong>Puget Sound and the straits.</strong> Surface drifters
          released over the whole Sound and the straits north of it, in the
          LiveOcean model itself.
        </p>
        <p>
          <strong>Willapa Bay and Grays Harbor.</strong> The drifters start as
          two clusters near the beaches north and south of Willapa Bay. The thin
          blue lines show the tracks that they take over the full three days,
          about six tidal cycles. The particles are tracked in 3-D, including
          dispersion due to turbulence.
        </p>
        <p>
          <strong>Willapa Bay, six release sites.</strong> A simulation of 2025,
          not the daily forecast: six clusters in and near Willapa Bay. The
          particles stay at the ocean surface, and so can accumulate along
          convergence fronts.
        </p>
        <p>
          Both Willapa maps use a high-resolution model of these two estuaries,
          nested inside the larger LiveOcean model. It has{" "}
          <Measure of={200} unit="m" /> horizontal resolution, 30 vertical
          layers, and wetting-and-drying of the intertidal. The tides in this
          model tend to lag real tides by about an hour. This is something that
          will be improved in the next version of the model.
        </p>
        <Pagination pathname={"drifters"} prefix="interactive" />
      </DrifterExplorer>
    </ExplorerPage>
  )
}
