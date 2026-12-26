import Link from "next/link"

import { toMetadata } from "@/lib/search/metadata"
import { Pagination } from "@/components/article/pagination"
import { ByUnits, Measure } from "@/components/settings/measure"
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
            "LiveOcean's newest forecast, hour by hour: salinity and temperature, blooms, oxygen and corrosive water, and the tide in 3D, from the surface to the sea floor. It opens at the present hour. Click the water to chart the forecast there.",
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
            top of the sea: the Columbia River plume on the coast, the Fraser in
            the Strait of Georgia, and the Skagit and other rivers in Puget
            Sound. Watch the plumes swing as the wind and tide change.
          </li>
          <li>
            <strong>Temperature</strong> (every hour) at the surface.
          </li>
          <li>
            <strong>Phytoplankton</strong>, the microscopic algae at the base of
            the food web: blooms are dark green. The model does not tell harmful
            species from others.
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
            measures of ocean acidification. Where aragonite saturation is below
            1 (orange-brown), the water is corrosive to the shells of oysters,
            clams and the tiny swimming snails called pteropods. Upwelled and
            deep water is often corrosive.
          </li>
          <li>
            <strong>Water height</strong> (every hour, whole coast only): the
            tide in three dimensions. The map tilts, and the water stands as
            high as it is, thousands of times taller than life; the legend says
            how much. Watch the tide run up the coast and slosh into Puget
            Sound, which is often low while the coast is high.{" "}
            <Link href="/docs/background/tides_background#spatial-patterns-of-the-tide">
              Why the tide has these patterns
            </Link>
            . Drag with the right mouse button to turn the map.
          </li>
        </ul>

        <h4>Cross-sections</h4>

        <p>
          Press <strong>Cross-section</strong> beside the strip and click two
          places to see down into the water between them. The map turns to face
          the line and draws the water along it down to the sea floor, many
          times deeper than life. The label on the map says how many, and the
          depths beside it and in the chart below are the true ones. Drag the
          ends, A and B, to move the line, or a dot between them to bend it;
          double-click a corner to take it away. LiveOcean publishes the
          forecast at a dozen depths and at the sea floor, every 4 hours: what
          is shown between those is a straight line from one to the next.
        </p>

        <p>
          The biology and chemistry are forecast every four hours, at the
          surface, at <Measure of={[10, 30, 100]} unit="m" joint="and" /> and at
          the sea floor (choose the depth under the variables). The map blends
          smoothly between them.
        </p>

        <h4>Willapa Bay and Grays Harbor</h4>

        <p>
          Switch to <strong>Willapa &amp; Grays</strong> for a second, finer
          model of these two estuaries, nested inside the first, with cells
          about <Measure of={200} unit="m" /> across. They are among the most
          productive shellfish-growing waters on the West Coast, and growers
          watch their pH and aragonite saturation closely.
        </p>

        <h4>Exploring the map</h4>

        <p>
          Pause, drag the strip at the bottom of the map or step an hour at a
          time with the arrow buttons. Point at the water to read the value
          there. The colours fit themselves to the water in view over all three
          days, so they hold still while the hours play; zoom in to bring out
          detail. At <Measure of={[10, 30, 100]} unit="m" joint="or" /> the
          values lie on a level sheet at that depth, and the sea floor rises
          through it where it is shallower; tilt the map to see it. At the
          bottom they lie on the sea floor itself. Click the water to drop up to
          three pins and chart the forecast there, beside an area average, and
          use <strong>Download CSV</strong> for the numbers.
        </p>

        <h4>The forecast in words</h4>

        <p>
          The card beside the legend sums up the days to come for the water on
          screen: the wind and tide at the nearest mooring, what is unusual,
          what changes most, and what the model tends to get wrong there. The
          sentences are written by fixed rules from the numbers on this page,
          not by a language model.
        </p>

        <h4>Is this unusual?</h4>

        <p>
          The card&rsquo;s other side says whether the forecast is unusual for
          the time of year, for the water you are looking at: what is on screen,
          or, once you drop a pin, the few{" "}
          <ByUnits metric="kilometres" imperial="miles" /> around it. Each
          day&apos;s forecast average over that water is ranked among the same
          water&apos;s daily averages in LiveOcean&apos;s 2013–2024 hindcast, on
          every day within 15 days of the date. Outside the 10th to 90th
          percentile is <strong>unusual</strong>; outside the middle half,{" "}
          <strong>a little</strong> high or low. Each bar shows that range, the
          median and a dot per forecast day. The row of what is on the map says
          why in words; click another row to map that instead.
        </p>

        <p>
          The forecast runs on a newer version of the model than the hindcast,
          so before comparing the two we checked them against each other with a
          year and a half of past forecasts. Temperature and salinity agree.
          Oxygen does too, except in Puget Sound, and phytoplankton except in
          the open ocean; there they are not compared. The newer model&apos;s
          nitrate is systematically lower, so nitrate is not compared at all.
          There is no long record of pH, so pH and aragonite are reported as
          they are, with the share of water corrosive to shells and of sea floor
          that is hypoxic.
        </p>

        <h4>Can I trust it here?</h4>

        <p>
          The note under the legend compares the model with bottle samples taken
          in the water on screen from 2013 to 2023, in the same half of the year
          and at the same depth. <strong>Show where</strong> puts each measured
          place on the map. The samples were compared with an older version of
          the model than the one that makes this forecast. What counts as good
          is our own choice: a typical error of up to{" "}
          <Measure of={0.8} unit="°C" isDifference />, 1 psu, 1 mg/L of oxygen
          or 4 µM of nitrate.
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
          ), and this site copies the newest one every afternoon, Pacific time.
          The code that runs the model is{" "}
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
