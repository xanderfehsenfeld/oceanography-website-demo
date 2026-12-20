import { existsSync } from "fs"
import path from "path"
import { pathToFileURL } from "url"

import { PageRoutes } from "@/lib/pageroutes"
import type { PageSearchMeta } from "@/lib/search/types"

const appDir = path.join(process.cwd(), "app")

export interface ReactPage {
  href: string
  breadcrumb: string[]
  meta: PageSearchMeta
}

/** The routes that are React pages, not MDX: the home page and the tools. */
export function reactPageRoutes(): { href: string; breadcrumb: string[] }[] {
  return [
    { href: "/", breadcrumb: [] },
    ...PageRoutes.filter((route) => !route.href.startsWith("/docs")).map(
      (route) => ({ href: route.href, breadcrumb: route.breadCrumb })
    ),
  ]
}

/**
 * Reads `search-meta.ts` from a route's folder. Throws with the file to
 * create when it is missing or incomplete, which is what fails the build for
 * a page nobody described.
 */
export async function loadPageMeta(href: string): Promise<PageSearchMeta> {
  const file = path.join(appDir, href, "search-meta.ts")
  const shown = path.relative(process.cwd(), file)

  if (!existsSync(file)) {
    throw new Error(
      `Search index: the page ${href} has no ${shown}. ` +
        `Add one that exports \`searchMeta\` (see lib/search/types.ts).`
    )
  }

  const mod = await import(/* @vite-ignore */ pathToFileURL(file).href)
  const meta: PageSearchMeta | undefined = mod.searchMeta

  if (!meta?.title?.trim() || !meta?.description?.trim()) {
    throw new Error(
      `Search index: ${shown} must export \`searchMeta\` with a title and a description.`
    )
  }

  return meta
}

export async function loadReactPages(): Promise<ReactPage[]> {
  return Promise.all(
    reactPageRoutes().map(async ({ href, breadcrumb }) => ({
      href,
      breadcrumb,
      meta: await loadPageMeta(href),
    }))
  )
}
