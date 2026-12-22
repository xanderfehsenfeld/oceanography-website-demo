import { toMetadata } from "@/lib/search/metadata"
import { HomePage } from "@/components/home/home-page"

import { searchMeta } from "./search-meta"

export const metadata = toMetadata(searchMeta, "/")

export default function Home() {
  return <HomePage />
}
