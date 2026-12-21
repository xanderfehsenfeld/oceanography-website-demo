import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import ObservationsExplorer from "./ObservationsExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(
  searchMeta,
  "/interactive/observationsviewer"
)

export default function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb
        paths={["observationsviewer"]}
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
          <ObservationsExplorer>
            <h3>About this visualization</h3>

            <p>
              Each dot is a <strong>cast</strong>: a set of bottles lowered into
              the water at one place, each closed at its own depth, and the
              water in them analysed afterwards. The charts show what the
              bottles held, one line per cast, with the surface at the top.
            </p>

            <h4>Exploring the map</h4>

            <p>
              The casts of one year are on the map. Those in the outlined area
              are <strong>blue</strong>, and those made in the month shown are{" "}
              <strong>orange</strong>, on the map and in the charts alike. Press{" "}
              <em>Draw an area</em> and drag a rectangle on the map to choose
              another place, or <em>Whole map</em> to take in every cast.
            </p>

            <p>
              The months play when the page opens. Pause, drag the strip at the
              bottom of the map or use the arrow buttons to choose a month. The
              line in the strip is the number of casts in the area, month by
              month, so the peaks are the times there is most to see. Point at a
              dot or a line to follow one cast through every chart, and click it
              to keep it. The address of the page records what you are looking
              at, so you can share the link.
            </p>

            <h4>Comparing with the model</h4>

            <p>
              Every bottle has a partner in the LiveOcean model: its value at
              the same place, depth and time, from the hindcast run{" "}
              <code>cas7_t0_x4b</code>. When you point at a cast, the charts add
              the model&rsquo;s values as a dashed line. Press{" "}
              <em>Compare with model</em> to plot all the bottles, measured
              against modelled. The diagonal is perfect agreement. Under each
              chart, <strong>bias</strong> is how far the model is too high (+)
              or too low (−) on average, and <strong>RMS</strong> is the typical
              size of a miss in either direction.
            </p>

            <p>
              Inside the Salish Sea this run&rsquo;s nitrate is generally too
              high, and its oxygen near the bottom is sometimes too low; the{" "}
              <Link href="/docs/aboutthemodel/data_access">Data Access</Link>{" "}
              page lists the known biases, and{" "}
              <Link href="/docs/aboutthemodel/how_we_test_it">
                How We Test It
              </Link>{" "}
              has more on testing the model.
            </p>

            <h4>About the data</h4>

            <p>
              The observations come from several agencies and programs: the WA
              Department of Ecology, the UW Washington Ocean Acidification
              Center cruises, the NOAA West Coast Ocean Acidification cruises,
              Fisheries and Oceans Canada, and others. The complete reference
              for the data sources is{" "}
              <Link href="https://github.com/parkermac/LO/blob/main/obs/README.md">
                here
              </Link>
              . Not every property was measured on every cast, and inorganic
              carbon and alkalinity only on some cruises. Coverage thins out
              after 2019, and stops in September 2023.
            </p>

            <p>
              Temperature is Conservative Temperature and salinity is Absolute
              Salinity. Concentrations are in micromoles per litre (µM). Months
              are in UTC.
            </p>
          </ObservationsExplorer>
        </section>
        <Pagination pathname={"observationsviewer"} prefix="interactive" />
      </Typography>
    </section>
  )
}
