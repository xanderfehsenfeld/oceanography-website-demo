import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import BloomExplorer from "./BloomExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ocean/bloom")

export default async function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb paths={["ocean", "bloom"]} prefix={"/interactive"} />
      <div className="space-y-4">
        <h1 className="text-3xl font-semibold">
          {searchMeta.heading ?? searchMeta.title}
        </h1>
        <p className="text-sm">{searchMeta.description}</p>
        <Separator />
      </div>

      <Typography>
        <section className="pb-4">
          <BloomExplorer>
            <h3>About this visualization</h3>

            <p>
              Phytoplankton are the microscopic drifting algae at the base of
              the marine food web. Through the winter there is too little light
              for them to grow much. In spring, longer days and calmer, more
              layered water let them multiply quickly: the{" "}
              <strong>spring bloom</strong>. When it starts matters to
              everything that eats them, from zooplankton to young salmon and
              herring, whose own timing is tuned to it. The map shows, for one
              year, the day the bloom started at each of the model&rsquo;s grid
              cells. Dark purple is early, yellow is late.
            </p>

            <h4>Exploring the map</h4>

            <p>
              The years play when the page opens. Pause, drag the strip at the
              bottom of the map or use the arrow buttons to choose a year. The
              line in the strip is the median start in Puget Sound; higher is
              later. Point at the water to read the date there and how it
              compares with the usual one. Under the colour bar, switch to{" "}
              <strong>Versus usual</strong> to see each place compared with its
              own median start over all the years: purple is earlier than usual,
              orange is later. Grey, hatched water is where no start was found
              (or, in that second view, where too few years have one to say what
              is usual); it is never drawn as a date. You can pan, zoom and tilt
              the map as usual. The address of the page records what you are
              looking at, so you can share the link.
            </p>

            <h4>What counts as the start</h4>

            <p>
              There is no single agreed definition of a bloom&rsquo;s start.
              This page uses the most common one in the research literature, a
              threshold on each place&rsquo;s own typical level (after Siegel
              and others, 2002): the 7-day average of surface phytoplankton has
              to rise more than 5% above that place&rsquo;s median for the year
              and stay there for two weeks, between 1 January and 31 July. The
              exact numbers in use are printed under the table. Click the water
              to pin a point and see its daily series for the year with the
              threshold and the start drawn on it, so you can judge the rule for
              yourself.
            </p>

            <p>
              Two things follow from that rule. First, the date marks the water
              reaching its typical growing-season level, not the first day
              anything grew: inside the Salish Sea the model&rsquo;s
              phytoplankton usually begins to climb two to four weeks before the
              date shown. Second, the rule is steadier in some places than
              others. Inside the Salish Sea, changing the 5% or the two weeks
              moves the regional dates by days. On the shelf and offshore the
              model&rsquo;s phytoplankton rises in two steps, a small one in
              late winter and a larger one when summer upwelling begins, and
              either can be picked: there the dates can move by a month or more
              with small changes to the rule, so treat them with caution.
            </p>

            <h4>Is the bloom getting earlier?</h4>

            <p>
              The table next to this text gives, for each region, the median
              start in the year on the map and the straight-line trend through
              the twelve years, in days per decade with its uncertainty. The line in
              the strip at the bottom of the map is Puget Sound&rsquo;s median
              start, year by year.{" "}
              <strong>Twelve years is a short record.</strong> The start moves
              by two to four weeks from one year to the next, so a trend would
              have to be very large to stand out, and in this model run none of
              the regions has one that can be told apart from no trend at all.
              That is not evidence that nothing is changing; it means these
              twelve years cannot say.
            </p>

            <h4>About the data</h4>

            <p>
              The dates are computed from the daily, tidally averaged surface
              phytoplankton of the LiveOcean hindcast run{" "}
              <code>cas7_t0_x4b</code> (the same files as the{" "}
              <Link href="/interactive/ocean/surface">
                Daily Ocean Surface Explorer
              </Link>
              ; see{" "}
              <Link href="/docs/aboutthemodel/data_access">Data Access</Link>
              ). The quantity is the nitrogen held in phytoplankton, in
              millimoles per cubic metre (mmol N m⁻³), in the model&rsquo;s top
              layer; it is not chlorophyll, though the two rise and fall
              together. This is a model, not a measurement: it has a single
              phytoplankton group, so it cannot show the succession of species
              in a real bloom, and its bloom timing has not been compared with
              observations for this page (
              <Link href="/docs/aboutthemodel/how_we_test_it">
                How We Test the Model
              </Link>{" "}
              describes what has been). The regions are simple hand-drawn
              outlines: the shelf is water 10 to 200 m deep off Washington and
              Oregon, and the Puget Sound box includes Hood Canal. Regional
              medians count every grid cell equally. In the Columbia and Fraser
              rivers the model has almost no phytoplankton, and no start is
              found there.
            </p>
          </BloomExplorer>
        </section>
        <Pagination pathname={"ocean/bloom"} prefix="interactive" />
      </Typography>
    </section>
  )
}
