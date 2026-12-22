import { toMetadata } from "@/lib/search/metadata"
import { HomeToday } from "@/components/home/variants"

import { searchMeta } from "./search-meta"

export const metadata = toMetadata(searchMeta, "/")

export default function Home() {
  return <HomeToday />
}
