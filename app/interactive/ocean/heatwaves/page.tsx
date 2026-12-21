import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import HeatwaveExplorer from "./HeatwaveExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ocean/heatwaves")

export default async function Pages() {
  return (
    <section className="min-w-0 flex-3">
      {/* On a phone, above the map. Elsewhere the map fills the window and
          carries the title itself (its About card and the text's drawer). */}
      <div className="md:hidden">
        <ArticleBreadcrumb
          paths={["ocean", "heatwaves"]}
          prefix={"/interactive"}
        />
      </div>
      <h1 className="text-3xl font-semibold md:sr-only">
        {searchMeta.heading ?? searchMeta.title}
      </h1>
      <p className="mt-4 mb-6 text-sm md:hidden">{searchMeta.description}</p>

      <HeatwaveExplorer
        about={{
          title: "Marine heatwaves",
          summary:
            "Eleven years of sea surface temperature from the LiveOcean model, month by month: red water was warmer than usual for the time of year, blue cooler. Click the water to pin up to three places and compare them.",
        }}
      >
        <h3>About this visualization</h3>

        <p>
          A temperature <strong>anomaly</strong> is the difference between the
          temperature in one month and the usual temperature for that month.
          Here, &ldquo;usual&rdquo; is the average of all eleven years of the
          same month (all eleven Januaries, for example), a monthly{" "}
          <em>climatology</em>. Red areas were warmer than usual and blue areas
          cooler. The map starts in February 2015, when the Blob had spread a
          band of water more than 2 °C warmer than normal across the coastal
          ocean.
        </p>

        <h4>Exploring the map</h4>

        <p>
          The months play when the page opens. Pause, drag the strip at the
          bottom of the map or use the arrow buttons to choose a month. The line
          in the strip is the average anomaly over the whole map, shaded where
          it is warmer or cooler than usual. Point at the water to read the
          anomaly, the temperature and what is normal for that month; the marker
          on the colour bar shows where that value falls. Switch between{" "}
          <strong>Anomaly</strong> and <strong>Temperature</strong> under the
          colour bar to see the departures from normal or the actual
          temperatures. You can pan, zoom and tilt the map as usual. The address
          of the page records what you are looking at, so you can share the
          link.
        </p>

        <h4>Investigating places and times</h4>

        <p>
          The labels on the map give the average of six areas for the month
          shown: the open ocean (deeper than 1000 m), the Washington and Oregon
          shelf (10 to 200 m deep), the Columbia River plume, the Strait of
          Juan de Fuca, Puget Sound and the Strait of Georgia. The average of
          the whole map is under the month. The areas are simple boxes, dashed
          on the map where all the water in them counts, so they are
          approximate. Zoom in if there is no room for them all.
        </p>

        <p>
          The grid of coloured squares (<strong>Every month</strong>) shows
          every month at once, one row per year. Long runs of red show a
          heatwave that lasted for months; a column of the same colour in every
          row would show a season that is always unusual. Click a square to jump
          to that month.
        </p>

        <p>
          Click the water to drop a numbered pin (up to three), and drag a pin
          to move it. A chart then compares the pins with the whole-map average,
          and the grid of squares can show a pin instead. Click the chart to
          jump to a month, and use <strong>Download CSV</strong> to take the
          numbers into a spreadsheet.
        </p>

        <p className="max-md:hidden">
          Tables and charts lie on the land, where they cover no data. One with
          no room, or that you have closed, is a button above the time strip:
          click it to see it over the map.
        </p>

        <h4>Questions to explore</h4>

        <p>
          When did the Blob reach the coast, and when did it reach Puget Sound?
          Are the inland waters of the Salish Sea as affected as the open ocean?
          Do the shelf and the Columbia River plume follow the open ocean, or
          are they driven by something else, such as summer upwelling or river
          flow? Were there other warm or cold spells after 2016?
        </p>

        <h4>About the data</h4>

        <p>
          These are monthly averages of the surface layer from the LiveOcean
          hindcast run <code>cas7_t0_x4b</code>, available for download on the{" "}
          <Link href="/docs/aboutthemodel/data_access">Data Access</Link> page.
          They were reduced for the web by stepping temperatures in 0.04 °C
          (anomalies) and 0.11 °C (normals), and cropped to the area this map
          can show. Model output has biases; see the Data Access page for known
          issues.
        </p>
        <Pagination pathname={"ocean/heatwaves"} prefix="interactive" />
      </HeatwaveExplorer>
    </section>
  )
}
