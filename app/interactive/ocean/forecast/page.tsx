import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import ForecastExplorer from "./ForecastExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ocean/forecast")

export default async function Pages() {
  return (
    <ExplorerPage paths={["ocean", "forecast"]} meta={searchMeta}>
      <ForecastExplorer
        about={{
          title: "The next three days",
          summary:
            "LiveOcean's newest forecast, hour by hour: the tide, salinity and temperature, blooms, oxygen and corrosive water, from the surface to the sea floor. It opens at the present hour. Click the water to chart the forecast there.",
        }}
      >
        <h3>About this visualization</h3>

        <p>
          Every morning the LiveOcean model at the University of Washington
          forecasts the next three days of the coastal ocean from Oregon to
          Vancouver Island and the inland waters of the Salish Sea. This map
          plays the newest forecast hour by hour. It opens at the present hour,
          marked <strong>Now</strong> on the strip at the bottom, with the
          nights shaded. Choose what to show in the legend:
        </p>

        <ul>
          <li>
            <strong>Salinity</strong> (every hour) shows fresh river water on
            top of the sea: the Columbia River plume on the coast, the Fraser
            in the Strait of Georgia, and the Skagit and other rivers in Puget
            Sound. Watch the plumes swing as the wind and tide change.
          </li>
          <li>
            <strong>Temperature</strong> (every hour) at the surface.
          </li>
          <li>
            <strong>Sea level</strong> (every hour) is the tide. High water
            arrives from the Pacific, runs in through the Strait of Juan de
            Fuca and reaches the far end of Puget Sound hours later, where the
            range is largest. See{" "}
            <Link href="/docs/background/tides_background">
              How Tides Work in Puget Sound
            </Link>
            .
          </li>
          <li>
            <strong>Phytoplankton</strong>, the microscopic algae at the base of
            the food web: blooms are dark green. The model does not tell
            harmful species from others.
          </li>
          <li>
            <strong>Oxygen</strong>: choose <strong>Bottom</strong> to see
            hypoxic water, below 2 mg/L, marked by the notch on the colour bar.
          </li>
          <li>
            <strong>Nitrate</strong>, the nutrient phytoplankton grow on.
          </li>
          <li>
            <strong>pH</strong> and <strong>aragonite saturation</strong> are
            measures of ocean acidification. Where aragonite saturation is
            below 1 (orange-brown), the water is corrosive to the shells of
            oysters, clams and the tiny swimming snails called pteropods.
            Upwelled and deep water is often corrosive.
          </li>
        </ul>

        <p>
          The biology and chemistry are forecast every four hours, at the
          surface, at 10, 30 and 100 m and at the sea floor (choose the depth
          under the variables). The map blends smoothly between them.
        </p>

        <h4>Willapa Bay and Grays Harbor</h4>

        <p>
          Switch to <strong>Willapa &amp; Grays</strong> for a second, finer
          model of these two estuaries, nested inside the first, with cells
          about 200 m across. They are among the most productive
          shellfish-growing waters on the West Coast, and growers watch their
          pH and aragonite saturation closely.
        </p>

        <h4>Exploring the map</h4>

        <p>
          Pause, drag the strip at the bottom of the map or step an hour at a
          time with the arrow buttons. The line in the strip is the tide at
          Seattle (or Toke Point, in Willapa Bay). Point at the water to read
          the value there. The colours are fitted to each forecast; zoom in and
          press <strong>Fit colours to view</strong> to bring out detail. Click
          the water to drop up to three pins and chart the forecast there,
          beside an area average, and use <strong>Download CSV</strong> for the
          numbers.
        </p>

        <h4>About the data</h4>

        <p>
          The forecast is the LiveOcean model run <code>cas7_t2_x11b</code>,
          driven by a weather forecast, river flows and the global ocean. Its
          surface, layer and Willapa/Grays extractions are published each day on
          the LiveOcean share (
          <a href="https://s3.kopah.uw.edu/liveocean-share/">
            s3.kopah.uw.edu/liveocean-share
          </a>
          ), and this site copies the newest one every afternoon, Pacific
          time. The code that runs the model is{" "}
          <a href="https://github.com/parkermac/LO">github.com/parkermac/LO</a>.
          Values are rounded to one of 255 steps for the web. A forecast is a
          model, not a measurement: it can be wrong, more so further ahead and
          for the biology and chemistry. See the{" "}
          <Link href="/docs/forecastmovies/p5_Phab_full_salt_top">
            forecast movies
          </Link>{" "}
          for LiveOcean&rsquo;s own pictures of the same forecast.
        </p>
        <Pagination pathname={"ocean/forecast"} prefix="interactive" />
      </ForecastExplorer>
    </ExplorerPage>
  )
}
