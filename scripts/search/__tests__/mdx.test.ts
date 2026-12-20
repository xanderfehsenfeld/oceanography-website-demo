// @vitest-environment node
import { readFileSync } from "fs"
import path from "path"

import { describe, expect, test } from "vitest"

import { parseMdx } from "../mdx"

const words = (count: number, word = "water") =>
  Array.from({ length: count }, () => word).join(" ")

const longPage = `---
title: Tides
description: About tides.
keywords: tide, moon
---

Opening words about the page. ${words(120)}

## Why are there two tides a day?

First section. ${words(120)}

<Mermaid chart="graph TD; A-->B" />

\`\`\`js
const hidden = "code is not prose"
\`\`\`

### Spring & Neap: the cycle

<Note title="Remember">
  Text inside a component is kept.
</Note>

${words(100)}

## Resources

${words(60)}

## Resources

A second heading with the same words.
`

describe("parseMdx", () => {
  test("reads the frontmatter", () => {
    const doc = parseMdx(longPage)

    expect(doc.title).toBe("Tides")
    expect(doc.description).toBe("About tides.")
    expect(doc.keywords).toEqual(["tide", "moon"])
  })

  test("splits a long page on ## and ### headings", () => {
    const doc = parseMdx(longPage)

    expect(doc.sections.map((section) => section.heading)).toEqual([
      undefined,
      "Why are there two tides a day?",
      "Spring & Neap: the cycle",
      "Resources",
      "Resources",
    ])
    expect(doc.sections[0].text).toMatch(/^Opening words about the page/)
    expect(doc.sections[1].text).toMatch(/^First section/)
  })

  test("gives headings the ids rehype-slug gives them on the page", () => {
    const doc = parseMdx(longPage)

    expect(doc.sections.map((section) => section.anchor)).toEqual([
      undefined,
      "why-are-there-two-tides-a-day",
      "spring--neap-the-cycle",
      "resources",
      // github-slugger numbers a repeated heading
      "resources-1",
    ])
  })

  test("drops code and diagrams but keeps text inside components", () => {
    const text = parseMdx(longPage)
      .sections.map((section) => section.text)
      .join(" ")

    expect(text).not.toContain("hidden")
    expect(text).not.toContain("graph TD")
    expect(text).toContain("Text inside a component is kept.")
  })

  test("splits a section of more than 300 words into parts with one anchor", () => {
    const paragraphs = Array.from({ length: 8 }, () => words(100)).join("\n\n")
    const doc = parseMdx(`## Long\n\n${paragraphs}\n`)

    expect(doc.sections.length).toBeGreaterThan(2)
    doc.sections.forEach((section, index) => {
      expect(section.anchor).toBe("long")
      expect(section.part).toBe(index + 1)
      expect(section.text.split(" ").length).toBeLessThanOrEqual(300)
    })
  })

  test("keeps a short page as one section, headings included", () => {
    const doc = parseMdx(
      `<Video src="/a.mp4" />\n\n### About this movie\n\nThe colour shows oxygen.\n`
    )

    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0].heading).toBeUndefined()
    expect(doc.sections[0].text).toBe(
      "About this movie The colour shows oxygen."
    )
  })

  test("folds a heading with nothing under it into the section before", () => {
    const doc = parseMdx(
      `## First\n\n${words(200)}\n\n### Only a heading\n\n## Second\n\n${words(200)}\n`
    )

    expect(doc.sections.map((section) => section.heading)).toEqual([
      "First",
      "Second",
    ])
    expect(doc.sections[0].text).toContain("Only a heading")
  })

  test("the tides page's own in-page links land on indexed headings", () => {
    // The author wrote these links against the ids the page really renders,
    // so they check our ids against the renderer's
    const raw = readFileSync(
      path.join(
        process.cwd(),
        "contents/docs/background/tides_background/index.mdx"
      ),
      "utf-8"
    )
    const anchors = new Set(
      parseMdx(raw).sections.map((section) => section.anchor)
    )
    // Only the contents list at the top; further down there are links to
    // figure ids, which are not headings
    const contents = raw.slice(0, raw.indexOf("## Why are there two tides"))
    const links = [...contents.matchAll(/\]\(#([^)]+)\)/g)].map(
      (match) => match[1]
    )

    expect(links.length).toBeGreaterThan(5)
    links.forEach((link) => expect(anchors, link).toContain(link))
  })
})
