import type { ReactNode } from "react"

import type { PageSearchMeta } from "@/lib/search/types"
import { ArticleBreadcrumb } from "@/components/article/breadcrumb"

/**
 * The page around an explorer whose map fills the window. The breadcrumb,
 * title and description are above the map on a phone only: elsewhere the
 * map carries the title itself (its About card and the text's drawer), and
 * here it is left for screen readers.
 */
export default function ExplorerPage({
  paths,
  meta,
  children,
}: {
  /** The route after /interactive, for the breadcrumb */
  paths: string[]
  meta: PageSearchMeta
  children: ReactNode
}) {
  return (
    <section className="min-w-0 flex-3">
      <div className="md:hidden">
        <ArticleBreadcrumb paths={paths} prefix="/interactive" />
      </div>
      <h1 className="text-3xl font-semibold md:sr-only">
        {meta.heading ?? meta.title}
      </h1>
      <p className="mt-4 mb-6 text-sm md:hidden">{meta.description}</p>
      {children}
    </section>
  )
}
