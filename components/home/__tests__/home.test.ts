import { existsSync } from "node:fs"
import path from "node:path"

import {
  MOVIE_CLIPS,
  TOOL_CLIPS,
  YEAR_CHAPTERS,
} from "@/scripts/home-media/recipes"
import { MOVIES, READING, TOOL_GROUPS } from "@/settings/home"
import { YEAR_TEXT } from "@/settings/home-year"
import { describe, expect, test } from "vitest"

import { PageRoutes } from "@/lib/pageroutes"

import { chapterFrames, dayLabel, framePosition } from "../year-frames"

const tools = TOOL_GROUPS.flatMap((group) => group.tools)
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
      ...MOVIES.flatMap(({ media }) => [
        `movies/${media}.webp`,
        `movies/${media}.mp4`,
      ]),
      ...YEAR_TEXT.flatMap(({ id, dates }) =>
        dates.map((_, i) => `year/${id}-${i}.webp`)
      ),
    ].filter((file) => !inPublic(file))
    expect(missing).toEqual([])
  })

  test("the year's text has the dates its pictures were taken on", () => {
    expect(YEAR_TEXT.map(({ id, dates }) => ({ id, dates }))).toEqual(
      YEAR_CHAPTERS.map(({ id, dates }) => ({ id, dates }))
    )
  })
})

describe("the year", () => {
  const boxes = [
    { top: 0, height: 1000 },
    { top: 1000, height: 1000 },
  ]
  const at = (middle: number) => framePosition(boxes, [4, 2], middle)

  test("goes through each chapter's pictures, whatever their number", () => {
    expect(at(-500)).toBe(0)
    expect(at(500)).toBe(1.5)
    expect(at(1000)).toBe(3.5)
    expect(at(1500)).toBe(4.5)
    expect(at(5000)).toBe(5)
  })

  test("names the day between two pictures", () => {
    const frames = chapterFrames("a", ["2021-03-01", "2021-03-11"])
    expect(dayLabel(frames, 0)).toBe("March 1")
    expect(dayLabel(frames, 0.5)).toBe("March 6")
    expect(dayLabel(frames, 1)).toBe("March 11")
    expect(chapterFrames("a", ["2021-08"])[0].day * 86_400_000).toBe(
      Date.UTC(2021, 7, 15)
    )
  })
})
