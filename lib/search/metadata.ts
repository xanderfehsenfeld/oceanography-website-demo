import type { Metadata } from "next"

import { Settings } from "@/types/settings"

import type { PageSearchMeta } from "./types"

/**
 * Next.js `metadata` for a React page, from the same object the search index
 * reads. `path` is the page's route ("/interactive/stations").
 */
export function toMetadata(meta: PageSearchMeta, path: string): Metadata {
  // The home page is the site itself: no "LiveOcean - LiveOcean"
  const title =
    meta.title === Settings.title
      ? meta.title
      : `${meta.title} - ${Settings.title}`
  const url = `${Settings.metadataBase}${path === "/" ? "" : path}`

  return {
    title,
    description: meta.description,
    keywords: meta.keywords,
    openGraph: {
      title,
      description: meta.description,
      url,
      siteName: Settings.openGraph.siteName,
      type: "website",
      images: Settings.openGraph.images.map((image) => ({
        ...image,
        url: `${Settings.metadataBase}${image.url}`,
      })),
    },
    alternates: { canonical: url },
  }
}
