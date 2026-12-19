import Link from "next/link"

import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import HypoxiaExplorer from "./HypoxiaExplorer"

export default async function Pages() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb paths={["ocean", "hypoxia"]} prefix={"/interactive"} />
      <div className="space-y-4">
        <h1 className="text-3xl font-semibold">
          Hypoxia Tracker: Oxygen at the Sea Floor
        </h1>
        <p className="text-sm">
          See where and when the water at the sea floor runs low on oxygen in
          the LiveOcean model, month by month from 2014 to 2024, and how much of
          Hood Canal, Puget Sound, the Strait of Georgia and the Washington and
          Oregon shelf is affected.
        </p>
        <Separator />
      </div>

      <Typography>
        <section className="pb-4">
          <HypoxiaExplorer>
            <h3>About this visualization</h3>

            <p>
              Fish, crabs and other animals need oxygen dissolved in the water.
              When there is less than about 2 mg in each litre, the water is
              called <strong>hypoxic</strong>, and animals that cannot leave are
              stressed or die. Oxygen is lowest near the sea floor: the water
              there is out of contact with the air, and sinking dead plankton
              uses oxygen up as it decays. The map shows the monthly average
              oxygen in the model&rsquo;s deepest layer, the water just above
              the bottom. Darker red is less oxygen.
            </p>

            <h4>Exploring the map</h4>

            <p>
              The area below the chosen threshold is <strong>outlined</strong>{" "}
              in white and crossed with thin diagonal lines. Switch the
              threshold between 2 mg/L (hypoxic), 3 mg/L and 5 mg/L (a common
              water-quality standard) with the buttons below the map; the notch
              on the colour bar moves with it. Drag the strip below the map, use
              the arrow buttons, or press play to move through the months. Hover
              over the water to read the oxygen there, the depth of the sea
              floor and the month. You can pan, zoom and tilt the map as usual;
              zoom in on Hood Canal to see its narrow basin.
            </p>

            <h4>How much, where and when</h4>

            <p>
              The chart shows the area of sea floor below the threshold in one
              region, each month. Choose the region above the chart; it is
              outlined with a dashed line on the map. Click the chart to jump to
              that month. <strong>Compare years</strong> draws every year over
              the same January-to-December axis, so you can see whether low
              oxygen arrived early, lasted late or spread wider in one year than
              in the others. Click the water to pin up to three points and chart
              the oxygen there. The address of the page records what you are
              looking at, so you can share the link.
            </p>

            <h4>Things to look for</h4>

            <p>
              On the <strong>shelf</strong>, low oxygen is seasonal. In spring
              and summer, winds from the north push surface water offshore and
              deep water, naturally low in oxygen, wells up onto the shelf;
              decay of the plankton that bloom in it lowers the oxygen further.
              It is lowest in late summer, and autumn storms mix the water and
              end it. In <strong>Hood Canal</strong>, a long, deep fjord with a
              shallow sill and slow exchange with the rest of Puget Sound, the
              southern end is low in oxygen at the bottom by late summer in most
              years. Offshore, where the sea floor is hundreds to thousands of
              metres down, the bottom water is low in oxygen all year. That is
              the ocean&rsquo;s natural <em>oxygen minimum zone</em>, not a
              seasonal event, and it is why the &ldquo;Whole map&rdquo; area
              never goes to zero.
            </p>

            <h4>About the data</h4>

            <p>
              These are monthly averages of the bottom layer of the LiveOcean
              hindcast run <code>cas7_t0_x4b</code>, available for download on
              the{" "}
              <Link href="/docs/aboutthemodel/data_access">Data Access</Link>{" "}
              page, converted from the model&rsquo;s mmol/m³ to mg/L (1 mmol of
              O₂ is 32 mg) and stored in steps of 0.05 mg/L. Areas use the true
              area of each model grid cell, and count a cell when its monthly
              average is below the threshold. A monthly average hides shorter
              events, and the layer&rsquo;s thickness varies with depth.
            </p>

            <p>
              <strong>Read the numbers with care.</strong> In this model run,
              bottom oxygen is sometimes biased low, particularly inside the
              Salish Sea, so the low-oxygen areas here are likely larger than in
              the real ocean. In the deep Strait of Georgia the model&rsquo;s
              oxygen also drifts downward through 2014 and 2015, which is more
              likely the model settling than a real change. The regions are
              simple hand-drawn outlines: the shelf is water 10 to 200 m deep
              off Washington and Oregon, and the Puget Sound box includes Hood
              Canal.
            </p>
          </HypoxiaExplorer>
        </section>
        <Pagination pathname={"ocean/hypoxia"} prefix="interactive" />
      </Typography>
    </section>
  )
}
