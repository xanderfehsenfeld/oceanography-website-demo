import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import HeatwaveExplorer from "./HeatwaveExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ocean/heatwaves")

export default async function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb
        paths={["ocean", "heatwaves"]}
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
          <HeatwaveExplorer>
            <h3>About this visualization</h3>

            <p>
              A temperature <strong>anomaly</strong> is the difference between
              the temperature in one month and the usual temperature for that
              month. Here, &ldquo;usual&rdquo; is the average of all eleven
              years of the same month (all eleven Januaries, for example), a
              monthly <em>climatology</em>. Red areas were warmer than usual and
              blue areas cooler. The map opens on February 2015, when the Blob
              had spread a band of water more than 2 °C warmer than normal
              across the coastal ocean.
            </p>

            <h4>Exploring the map</h4>

            <p>
              Use the slider, the arrow buttons or the play button below the map
              to move through the months. Hover over the water to read the
              temperature at that spot, what is normal for that month, and the
              anomaly; the marker on the colour bar shows where that value
              falls. Switch between <strong>Anomaly</strong> and{" "}
              <strong>Temperature</strong> to see the departures from normal or
              the actual temperatures. You can pan and zoom the map as usual.
            </p>

            <h4>Investigating places and times</h4>

            <p>
              Click the water to drop a numbered pin (up to three), and drag a
              pin to move it. The chart compares the pins with the average over
              an area you choose: the whole map, the open ocean, the shelf, the
              Columbia River plume, the Strait of Juan de Fuca, Puget Sound or
              the Strait of Georgia. The areas are simple boxes, outlined on the
              map, so they are approximate. Click the chart to jump to a month,
              or use the arrow keys after clicking it. Use{" "}
              <strong>Download CSV</strong> to take the numbers into a
              spreadsheet.
            </p>

            <p>
              The grid of coloured squares shows every month at once, one row
              per year, for the area or for a pin. Long runs of red show a
              heatwave that lasted for months; a column of the same colour in
              every row would show a season that is always unusual.
            </p>

            <h4>Questions to explore</h4>

            <p>
              When did the Blob reach the coast, and when did it reach Puget
              Sound? Are the inland waters of the Salish Sea as affected as the
              open ocean? Do the shelf and the Columbia River plume follow the
              open ocean, or are they driven by something else, such as summer
              upwelling or river flow? Were there other warm or cold spells
              after 2016?
            </p>

            <h4>About the data</h4>

            <p>
              These are monthly averages of the surface layer from the LiveOcean
              hindcast run <code>cas7_t0_x4b</code>, available for download on
              the{" "}
              <Link href="/docs/aboutthemodel/data_access">Data Access</Link>{" "}
              page. They were reduced for the web by stepping temperatures in
              0.04 °C (anomalies) and 0.11 °C (normals), and cropped to the area
              this map can show. Model output has biases; see the Data Access
              page for known issues.
            </p>
          </HeatwaveExplorer>
        </section>
        <Pagination pathname={"ocean/heatwaves"} prefix="interactive" />
      </Typography>
    </section>
  )
}
