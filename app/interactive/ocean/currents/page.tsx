import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import CurrentsExplorer from "./CurrentsExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ocean/currents")

export default async function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb
        paths={["ocean", "currents"]}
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
          <CurrentsExplorer>
            <h3>About this visualization</h3>

            <p>
              Each moving line follows the water at the sea surface. Lines move
              faster where the current is faster, and their colour shows the
              speed. They are drawn only to show the pattern of the flow: a line
              crosses the screen far sooner than water would cross the map.
            </p>

            <p>
              <strong>
                These are monthly averages, not what a boat would feel.
              </strong>{" "}
              In the Salish Sea most of the current at any moment is the tide,
              which runs one way and then the other, often at more than a metre
              per second. Averaged over a month the tide nearly cancels. What is
              left, and what this map shows, is the slow steady part underneath:
              usually a few centimetres to a few tens of centimetres per second.
              For the tides themselves, see{" "}
              <Link href="/docs/background/tides_background">
                How Tides Work in Puget Sound
              </Link>
              .
            </p>

            <h4>Exploring the map</h4>

            <p>
              The months play when the page opens. Pause with the button at the
              bottom of the map, step with the arrows beside it, or drag the
              strip to choose a month; while playing, the flow changes smoothly
              from one month to the next, and the line on the strip is the mean
              surface speed over the whole map. Hover over the water to read
              the speed and the direction the water is moving towards. You can
              pan, zoom and tilt the map as usual, and the lines keep flowing
              while you do. In the card at the top of the map,{" "}
              <strong>Typical month</strong> shows the average of each calendar
              month over all eleven years instead of one particular month, and{" "}
              <strong>Colour the water by speed</strong> adds the speed as a
              coloured layer under the lines. If your device is set to reduce
              motion, the lines are replaced with fixed arrows and the months
              wait for you to press play. The address of the page records what
              you are looking at, so you can share the link.
            </p>

            <h4>Things to look for</h4>

            <p>
              <strong>The Strait of Juan de Fuca.</strong> At the surface the
              average flow is out to sea, at every time of year. Rivers make the
              surface water of the Salish Sea fresher and lighter than the
              ocean, and it flows out on top while saltier ocean water flows in
              underneath. This is{" "}
              <Link href="/docs/background/exchange_flow">
                the estuarine exchange flow
              </Link>
              ; the same pattern, weaker, runs through Admiralty Inlet and Puget
              Sound. The{" "}
              <Link href="/interactive/ocean/sections">Cross-sections</Link>{" "}
              page shows the inflow below.
            </p>

            <p>
              <strong>The shelf.</strong> In summer, winds from the north drive
              the surface water over the shelf southward, in a band that is
              fastest some way offshore. In winter the winds turn to blow from
              the south, and the flow near the coast turns northward (the
              Davidson Current). Step from January to July to see it reverse.
            </p>

            <p>
              <strong>The Columbia River plume.</strong> The river&rsquo;s fresh
              water leaves the mouth as a fast jet. In winter it turns north and
              hugs the Washington coast; in summer it is carried offshore and to
              the south-west.
            </p>

            <h4>About the data</h4>

            <p>
              The currents are the top layer of the LiveOcean hindcast run{" "}
              <code>cas7_t0_x4b</code>, monthly means available for download on
              the{" "}
              <Link href="/docs/aboutthemodel/data_access">Data Access</Link>{" "}
              page. The top layer is thin and follows the sea surface: a small
              fraction of the depth, thicker over the deep ocean than in shallow
              water. The model&rsquo;s eastward and northward velocities are
              averaged from the faces of each grid cell to its centre. The
              typical months are averages of the monthly velocities, so where
              the flow reverses from year to year they are weaker than any one
              year. The lines stop at the model&rsquo;s coastline, which is
              blockier than the map&rsquo;s; narrow channels and river mouths
              that the model does not resolve have no lines.
            </p>
          </CurrentsExplorer>
        </section>
        <Pagination pathname={"ocean/currents"} prefix="interactive" />
      </Typography>
    </section>
  )
}
