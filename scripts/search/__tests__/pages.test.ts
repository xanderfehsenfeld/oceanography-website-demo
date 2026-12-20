// @vitest-environment node
import { describe, expect, test } from "vitest"

import { PageRoutes } from "@/lib/pageroutes"

import { loadPageMeta, loadReactPages, reactPageRoutes } from "../pages"

describe("React page search metadata", () => {
  test("every non-docs route and the home page has a search-meta.ts", async () => {
    const pages = await loadReactPages()

    expect(pages.map((page) => page.href)).toEqual(
      reactPageRoutes().map((route) => route.href)
    )
    pages.forEach((page) => {
      expect(page.meta.title.trim(), page.href).not.toBe("")
      expect(page.meta.description.trim(), page.href).not.toBe("")
      expect(page.meta.body.trim(), page.href).not.toBe("")
    })
  })

  test("titles match the navigation, so search and sidebar agree", async () => {
    const pages = await loadReactPages()

    pages
      .filter((page) => page.href !== "/")
      .forEach((page) => {
        const route = PageRoutes.find((it) => it.href === page.href)
        expect(page.meta.title).toBe(route?.title)
      })
  })

  test("a route without search-meta.ts fails with the file to create", async () => {
    await expect(loadPageMeta("/interactive/nothing-here")).rejects.toThrow(
      /app\/interactive\/nothing-here\/search-meta\.ts/
    )
  })
})
