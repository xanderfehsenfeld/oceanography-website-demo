import { existsSync } from "node:fs"
import path from "node:path"

import { MOVIE_CLIPS, TOOL_CLIPS } from "@/scripts/home-media/recipes"
import { MOVIE_SECTIONS, READING, TOOLS } from "@/settings/home"
import { describe, expect, test } from "vitest"

import { PageRoutes } from "@/lib/pageroutes"

const tools = TOOLS
const MOVIES = MOVIE_SECTIONS.flatMap((section) => section.links)
const inPublic = (file: string) =>
  existsSync(path.join(process.cwd(), "public/home", file))

describe("content", () => {
  test("the home page links to every page of the site", () => {
    const linked = [
      ...tools,
      ...MOVIES,
      ...READING.flatMap((group) => group.links),
    ].map(({ href }) => href)
    expect([...linked].sort()).toEqual(PageRoutes.map((p) => p.href).sort())
  })

  test("every card's picture and clip is made, and is there", () => {
    expect(tools.map((t) => t.media).sort()).toEqual(
      TOOL_CLIPS.map((c) => c.id).sort()
    )
    expect(MOVIES.map((m) => m.media).sort()).toEqual(
      MOVIE_CLIPS.map((c) => c.id).sort()
    )
    const missing = [
      ...tools.flatMap(({ media, still }) =>
        ["light", "dark"].flatMap((theme) => [
          `${theme}/${media}.webp`,
          ...(still ? [] : [`${theme}/${media}.mp4`]),
        ])
      ),
      ...MOVIES.flatMap(({ media }) =>
        ["light", "dark"].flatMap((theme) => [
          `${theme}/movies/${media}.webp`,
          `${theme}/movies/${media}.mp4`,
        ])
      ),
    ].filter((file) => !inPublic(file))
    expect(missing).toEqual([])
  })
})
