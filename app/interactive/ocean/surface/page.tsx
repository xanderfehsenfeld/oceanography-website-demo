import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import { searchMeta } from "./search-meta"
import SurfaceExplorer from "./SurfaceExplorer"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ocean/surface")

export default async function Pages() {
  return (
    <ExplorerPage paths={["ocean", "surface"]} meta={searchMeta}>
      <SurfaceExplorer
        about={{
          title: "Daily ocean surface",
          summary:
            "The sea surface day by day from 2013 to 2024 in the LiveOcean model: temperature, salinity, oxygen, phytoplankton or nitrate, chosen in the legend. The labels give regional averages. Click the water to pin up to three places and chart them.",
        }}
      >
        <h3>About this visualization</h3>

        <p>
          Each map is one day of the LiveOcean hindcast at the sea surface, with
          the tides averaged out. It covers the coastal ocean from Oregon to
          Vancouver Island and the inland waters of the Salish Sea. Choose a
          variable with the buttons under the colour bar:
        </p>

        <ul>
          <li>
            <strong>Temperature</strong> shows summer upwelling, when northerly
            winds bring cold, deep water up along the coast, and the warm
            surface water of the Blob in 2014–2016.
          </li>
          <li>
            <strong>Salinity</strong> shows fresh water from rivers: the
            Columbia River plume swinging north in winter and south in summer,
            and the Fraser River in the Strait of Georgia.
          </li>
          <li>
            <strong>Oxygen</strong> is high where phytoplankton are
            photosynthesizing and low where upwelled or deep water reaches the
            surface.
          </li>
          <li>
            <strong>Phytoplankton</strong> shows the spring bloom and summer
            blooms in upwelled water. Its colours use a logarithmic scale
            because blooms are many times denser than background levels.
          </li>
          <li>
            <strong>Nitrate</strong> is a nutrient phytoplankton use up; it is
            high in upwelled water and in winter, and low during blooms.
          </li>
        </ul>

        <h4>Exploring the map</h4>

        <p>
          The days play when the page opens, blending from one to the next.
          Pause, then drag the strip at the bottom of the map (it covers the
          year, with the average for Puget Sound as its line), step a day at a
          time with the arrow buttons, or type a date to jump to another year.
          Point at the water to read the value at that spot. The colours are set
          for the whole region; zoom in and press{" "}
          <strong>Fit colours to view</strong> to stretch them over the range of
          values you can see, which brings out detail in places like Puget
          Sound.
        </p>

        <h4>Investigating places and times</h4>

        <p>
          Click the water to drop up to three numbered pins (drag them to move).
          A chart then shows the daily values at each pin beside the Puget Sound
          average, for three months, the year, or all twelve years around the
          date on the map. Click the chart to jump the map to that day, and use{" "}
          <strong>Download CSV</strong> to take the numbers into a spreadsheet.
        </p>

        <p>
          The labels on the map give the average of each region for the day
          shown. The regions are simple boxes, so they are approximate.
        </p>

        <h4>Questions to explore</h4>

        <p>
          When does the spring bloom start in Puget Sound, and does it start at
          the same time every year? How far south does the Columbia River plume
          reach in summer? How quickly does the coast cool when upwelling winds
          start? Is low oxygen at the surface connected to upwelling or to
          rivers?
        </p>

        <h4>About the data</h4>

        <p>
          The maps are read directly from the daily surface files of the
          hindcast run <code>cas7_t0_x4b</code> listed on the{" "}
          <Link href="/docs/aboutthemodel/data_access">Data Access</Link> page:
          each day is fetched from that file on its own (about 1 MB), so loading
          a new day can take a moment. The pin and area charts come from a
          summary prepared in advance. Model output has biases, for example
          nitrate that is generally too high inside the Salish Sea; see the Data
          Access page for details.
        </p>
        <Pagination pathname={"ocean/surface"} prefix="interactive" />
      </SurfaceExplorer>
    </ExplorerPage>
  )
}
