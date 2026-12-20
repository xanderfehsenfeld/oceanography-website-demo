import GithubSlugger from "github-slugger"
import grayMatter from "gray-matter"
import remarkGfm from "remark-gfm"
import remarkMdx from "remark-mdx"
import remarkParse from "remark-parse"
import { unified } from "unified"
import type { Node } from "unist"

/** Sections longer than this are split so a result points near the match. */
const MAX_SECTION_WORDS = 300
const TARGET_PART_WORDS = 220

// Components whose content is a diagram or a file listing, not prose
const SKIPPED_COMPONENTS = new Set(["Mermaid", "FileTree", "Script", "pre"])

export interface MdxSection {
  /** Heading text; undefined for what comes before the first heading. */
  heading?: string
  /** The id rehype-slug gives the heading on the rendered page. */
  anchor?: string
  /** 1 for the first part of a section, 2… when a long one is split. */
  part: number
  text: string
}

export interface MdxDocument {
  title?: string
  description?: string
  keywords: string[]
  sections: MdxSection[]
}

interface MdxNode extends Node {
  value?: string
  name?: string | null
  depth?: number
  lang?: string | null
  children?: MdxNode[]
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMdx)

/** The words of a node, as the reader sees them: no markup, no code blocks. */
function textOf(node: MdxNode): string {
  if (node.type === "text" || node.type === "inlineCode") {
    return node.value ?? ""
  }
  if (
    node.type === "code" ||
    node.type === "mdxTextExpression" ||
    node.type === "mdxFlowExpression" ||
    node.type === "mdxjsEsm" ||
    node.type === "html"
  ) {
    return ""
  }
  if (node.type === "break") return " "
  return (node.children ?? []).map(textOf).join("")
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim()

const countWords = (text: string) => (text ? text.split(/\s+/).length : 0)

function normaliseKeywords(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === "string") {
    return value
      .split(",")
      .map((keyword) => keyword.trim())
      .filter(Boolean)
  }
  return []
}

/** Groups paragraphs into parts of about TARGET_PART_WORDS words. */
function splitLongSection(paragraphs: string[]): string[] {
  const total = countWords(paragraphs.join(" "))
  if (total <= MAX_SECTION_WORDS) return [paragraphs.join(" ")]

  const parts: string[] = []
  let current: string[] = []
  let words = 0

  for (const paragraph of paragraphs) {
    const size = countWords(paragraph)
    if (current.length > 0 && words + size > TARGET_PART_WORDS) {
      parts.push(current.join(" "))
      current = []
      words = 0
    }
    current.push(paragraph)
    words += size
  }
  if (current.length > 0) parts.push(current.join(" "))

  return parts
}

/**
 * Splits an MDX file into one section per `##` / `###` heading.
 *
 * Anchors are made the way the docs renderer makes them (rehype-slug, which
 * is github-slugger over every heading in document order), so a result can
 * link to `/docs/page#anchor` and land on the heading.
 */
export function parseMdx(rawMdx: string): MdxDocument {
  const { content, data } = grayMatter(rawMdx)
  const tree = parser.parse(content) as MdxNode
  const slugger = new GithubSlugger()

  const open: { heading?: string; anchor?: string; paragraphs: string[] }[] = [
    { paragraphs: [] },
  ]

  const walk = (node: MdxNode) => {
    if (node.type === "heading") {
      const heading = squash(textOf(node))
      // Every heading takes a slug, so repeated headings count as on the page
      const anchor = slugger.slug(heading)
      if (node.depth === 2 || node.depth === 3) {
        open.push({ heading, anchor, paragraphs: [] })
      } else if (heading) {
        open[open.length - 1].paragraphs.push(heading)
      }
      return
    }

    if (
      (node.type === "mdxJsxFlowElement" ||
        node.type === "mdxJsxTextElement") &&
      node.name &&
      SKIPPED_COMPONENTS.has(node.name)
    ) {
      return
    }

    // The references page keeps its citations in ```text blocks: prose
    if (node.type === "code" && node.lang === "text") {
      const clean = squash(node.value ?? "")
      if (clean) open[open.length - 1].paragraphs.push(clean)
      return
    }

    // Blocks that hold inline text directly become one paragraph each
    if (node.type === "paragraph" || node.type === "tableRow") {
      const text =
        node.type === "tableRow"
          ? (node.children ?? []).map(textOf).join(" ")
          : textOf(node)
      const clean = squash(text)
      if (clean) open[open.length - 1].paragraphs.push(clean)
      return
    }

    node.children?.forEach(walk)
  }

  walk(tree)

  const totalWords = countWords(
    open.map((section) => section.paragraphs.join(" ")).join(" ")
  )

  // A short page is one result; its headings are just more of its words
  const kept =
    totalWords <= MAX_SECTION_WORDS
      ? [
          {
            paragraphs: open.flatMap((section) => [
              ...(section.heading ? [section.heading] : []),
              ...section.paragraphs,
            ]),
          } as (typeof open)[number],
        ]
      : open.reduce<typeof open>((list, section, index) => {
          // A heading with nothing under it is not worth a result of its
          // own; its words stay findable in the section before it
          if (index > 0 && section.paragraphs.length === 0) {
            list[list.length - 1].paragraphs.push(section.heading ?? "")
          } else {
            list.push(section)
          }
          return list
        }, [])

  const sections: MdxSection[] = []
  for (const { heading, anchor, paragraphs } of kept) {
    // An empty opening (the page starts with a heading) is not a section
    if (!heading && paragraphs.length === 0) continue
    splitLongSection(paragraphs).forEach((text, index) => {
      sections.push({ heading, anchor, part: index + 1, text })
    })
  }

  return {
    title: typeof data.title === "string" ? data.title.trim() : undefined,
    description:
      typeof data.description === "string"
        ? data.description.trim()
        : undefined,
    keywords: normaliseKeywords(data.keywords),
    sections,
  }
}
