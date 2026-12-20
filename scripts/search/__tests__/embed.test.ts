// @vitest-environment node
import { describe, expect, test } from "vitest"

import type { SearchRecord } from "@/lib/search/types"

import { embeddingText, isEmbedded, quantise } from "../embed"

const record: SearchRecord = {
  id: "/tides#spring",
  url: "/tides#spring",
  type: "article",
  title: "How Tides Work",
  section: "Spring and neap",
  breadcrumb: ["Background"],
  keywords: [],
  body: "Larger range at full moon.",
}

describe("embedding input", () => {
  test("is the title, the heading and the text", () => {
    expect(embeddingText(record)).toBe(
      "How Tides Work. Spring and neap. Larger range at full moon."
    )
  })

  test("skips a missing heading", () => {
    expect(embeddingText({ ...record, section: undefined })).toBe(
      "How Tides Work. Larger range at full moon."
    )
  })

  test("leaves stations out", () => {
    expect(isEmbedded(record)).toBe(true)
    expect(isEmbedded({ ...record, type: "station" })).toBe(false)
  })
})

describe("quantise", () => {
  test("scales a unit vector to int8", () => {
    expect(quantise([1, -1, 0, 0.5])).toEqual([127, -127, 0, 64])
  })

  test("clamps values that rounding pushed past one", () => {
    expect(quantise([1.01, -1.01])).toEqual([127, -127])
  })
})
