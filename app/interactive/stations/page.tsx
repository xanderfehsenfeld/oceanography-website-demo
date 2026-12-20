import dynamic from "next/dynamic"

import { toMetadata } from "@/lib/search/metadata"
import { Separator } from "@/components/ui/separator"
import { Typography } from "@/components/ui/typography"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"
import { Pagination } from "@/components/article/pagination"

import ClientStationsMap from "./ClientStationsMap"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/stations")

export default function Stations() {
  return (
    <section className="flex-3">
      <ArticleBreadcrumb paths={["stations"]} prefix={"/interactive"} />
      <div className="space-y-4">
        <h1 className="text-3xl font-semibold">
          {searchMeta.heading ?? searchMeta.title}
        </h1>
        <p className="text-sm">{searchMeta.description}</p>
        <Separator />
      </div>
      <Typography>
        <section>
          <h3>
            {" "}
            Click on a marker on the map to see a plot of the model-data
            comparisons for that station.
          </h3>

          <ClientStationsMap />
        </section>
        <Pagination pathname={"stations"} prefix="interactive" />
      </Typography>
    </section>
  )
}
