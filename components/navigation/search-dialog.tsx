"use client"

import { ReactNode, RefObject, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  LuActivity,
  LuFileText,
  LuHouse,
  LuMap,
  LuMapPin,
  LuSlidersHorizontal,
} from "react-icons/lu"

import { PageRoutes } from "@/lib/pageroutes"
import type { SearchHit } from "@/lib/search/engine"
import type { Snippet } from "@/lib/search/snippet"
import type { SearchRecordType } from "@/lib/search/types"
import { useSearch } from "@/lib/search/useSearch"
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"

const TYPES: Record<
  SearchRecordType,
  { label: string; plural: string; icon: typeof LuFileText }
> = {
  tool: { label: "Interactive tool", plural: "Interactive tools", icon: LuMap },
  article: { label: "Article", plural: "Articles", icon: LuFileText },
  page: { label: "Page", plural: "Pages", icon: LuHouse },
  place: { label: "Place", plural: "Places", icon: LuMapPin },
  station: { label: "Station", plural: "Stations", icon: LuActivity },
  preset: { label: "View", plural: "Views", icon: LuSlidersHorizontal },
}

// Below this many results one flat list reads faster than headed groups
const GROUP_ABOVE = 5

const RECENT_KEY = "search-recent"
const MAX_RECENT = 5

/** What the dialog lists: a search result, or a suggested or recent page. */
interface Entry {
  id: string
  url: string
  type: SearchRecordType
  title: string
  section?: string
  breadcrumb: string[]
  snippet?: Snippet
}

const tools: Entry[] = PageRoutes.filter((route) =>
  route.href.startsWith("/interactive")
).map((route) => ({
  id: route.href,
  url: route.href,
  type: "tool",
  title: route.title,
  breadcrumb: [],
}))

function readRecent(): Entry[] {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")
    return Array.isArray(stored) ? stored.slice(0, MAX_RECENT) : []
  } catch {
    // Private mode, or something else wrote the key: no recent list
    return []
  }
}

function remember(entry: Entry) {
  const { id, url, type, title, section, breadcrumb } = entry
  const recent = [
    {
      id: `recent:${id.replace(/^recent:/, "")}`,
      url,
      type,
      title,
      section,
      breadcrumb,
    },
    ...readRecent().filter((it) => it.url !== url),
  ].slice(0, MAX_RECENT)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent))
  } catch {
    // Not being able to remember is not worth telling anyone about
  }
}

/**
 * Next scrolls to a `#heading` only if it is in the page when the route
 * changes. A docs page first shows its loading skeleton, so the heading
 * arrives later and the page would stay at the top: wait for it, briefly.
 */
function scrollToHeadingWhenReady(url: string) {
  const [path, hash] = url.split("#")
  if (!hash) return

  const giveUp = Date.now() + 8000
  const attempt = () => {
    if (window.location.pathname === path.split("?")[0]) {
      const heading = document.getElementById(decodeURIComponent(hash))
      if (heading) {
        heading.scrollIntoView()
        return
      }
    }
    if (Date.now() < giveUp) setTimeout(attempt, 100)
  }
  attempt()
}

/** The snippet as text nodes, with the matched words in <mark>. */
function MarkedSnippet({ snippet }: { snippet: Snippet }) {
  const parts: ReactNode[] = []
  let at = 0

  snippet.ranges.forEach(([start, end], index) => {
    if (start < at) return
    if (start > at) parts.push(snippet.text.slice(at, start))
    parts.push(
      <mark
        key={index}
        className="bg-transparent font-semibold text-foreground"
      >
        {snippet.text.slice(start, end)}
      </mark>
    )
    at = end
  })
  parts.push(snippet.text.slice(at))

  return <>{parts}</>
}

function EntryItem({
  entry,
  onOpen,
}: {
  entry: Entry
  onOpen: (entry: Entry) => void
}) {
  const { label, icon: Icon } = TYPES[entry.type] ?? TYPES.article

  return (
    <CommandItem
      value={entry.id}
      onSelect={() => onOpen(entry)}
      className="min-h-11"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className="truncate font-medium">{entry.title}</span>
          {entry.section && (
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              › {entry.section}
            </span>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {/* A tool's breadcrumb only repeats that it is a tool */}
          {[label, ...(entry.type === "tool" ? [] : entry.breadcrumb)].join(
            " · "
          )}
        </div>
        {entry.snippet && entry.snippet.text && (
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
            <MarkedSnippet snippet={entry.snippet} />
          </p>
        )}
      </div>
    </CommandItem>
  )
}

/** Results in rank order, under a heading per type when there are many. */
function groupHits(
  hits: SearchHit[]
): { heading?: string; hits: SearchHit[] }[] {
  if (hits.length <= GROUP_ABOVE) return [{ hits }]

  const groups = new Map<SearchRecordType, SearchHit[]>()
  for (const hit of hits) {
    groups.set(hit.type, [...(groups.get(hit.type) ?? []), hit])
  }
  // Map keeps insertion order: the type of the best result comes first
  return [...groups].map(([type, group]) => ({
    heading: TYPES[type]?.plural,
    hits: group,
  }))
}

/**
 * The inside of the dialog. Radix mounts it each time the dialog opens, so
 * every opening starts with an empty box and a fresh "recently opened".
 */
function SearchPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const [recent] = useState(readRecent)
  const {
    text,
    setText,
    results,
    indexStatus,
    semanticStatus,
    selectedId,
    select,
    markTouched,
  } = useSearch()

  const openEntry = (entry: Entry) => {
    remember(entry)
    onClose()
    router.push(entry.url)
    scrollToHeadingWhenReady(entry.url)
  }

  const hasQuery = text.trim() !== ""
  // Until the first answer for this text arrives, keep the previous list:
  // an empty flash on every keystroke would be worse than a 5 ms old list
  const hits = hasQuery ? (results?.hits ?? []) : []
  const groups = useMemo(() => groupHits(hits), [hits])
  const waiting = hasQuery && results === null
  const nothingFound = hasQuery && results !== null && hits.length === 0

  const announcement = !hasQuery
    ? ""
    : waiting
      ? "Searching"
      : hits.length === 0
        ? `No results for ${text.trim()}`
        : `${hits.length} ${hits.length === 1 ? "result" : "results"}`

  return (
    <Command
      label="Search"
      shouldFilter={false}
      loop
      value={selectedId ?? ""}
      onValueChange={(value) => select(value || null)}
      onKeyDown={(event) => {
        if (
          event.key.startsWith("Arrow") ||
          event.key === "Home" ||
          event.key === "End"
        ) {
          markTouched()
        }
      }}
      className="min-h-0 flex-1 rounded-none"
    >
      <CommandInput
        value={text}
        onValueChange={setText}
        placeholder="Search pages, tools and stations…"
        autoFocus
      >
        <button
          type="button"
          onClick={onClose}
          className="h-11 shrink-0 cursor-pointer px-1 text-sm text-muted-foreground sm:hidden"
        >
          Cancel
        </button>
        <kbd className="hidden shrink-0 rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground sm:inline">
          Esc
        </kbd>
      </CommandInput>

      {/* ph-mask, ph-no-capture: what is searched for is not recorded */}
      <p role="status" aria-live="polite" className="ph-mask sr-only">
        {announcement}
      </p>

      <CommandList
        onPointerMove={markTouched}
        className="min-h-0 flex-1 sm:max-h-[60vh]"
      >
        {!hasQuery && (
          <>
            <CommandGroup heading="Interactive tools">
              {tools.map((entry) => (
                <EntryItem key={entry.id} entry={entry} onOpen={openEntry} />
              ))}
            </CommandGroup>
            {recent.length > 0 && (
              <CommandGroup heading="Recently opened">
                {recent.map((entry) => (
                  <EntryItem key={entry.id} entry={entry} onOpen={openEntry} />
                ))}
              </CommandGroup>
            )}
          </>
        )}

        {groups.map((group, index) =>
          group.hits.length === 0 ? null : (
            <CommandGroup key={group.heading ?? index} heading={group.heading}>
              {group.hits.map((hit) => (
                <EntryItem key={hit.id} entry={hit} onOpen={openEntry} />
              ))}
            </CommandGroup>
          )
        )}

        {waiting && indexStatus !== "failed" && (
          <p className="px-4 py-6 text-sm text-muted-foreground">Searching…</p>
        )}

        {hasQuery && indexStatus === "failed" && (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            Search could not be loaded. Check your connection and try again.
          </p>
        )}

        {nothingFound && (
          <div className="space-y-3 px-4 py-6 text-sm">
            <p className="ph-mask">
              No results for{" "}
              <span className="font-medium">“{text.trim()}”</span>.
            </p>
            {results?.suggestion && (
              <p>
                Did you mean{" "}
                <button
                  type="button"
                  className="ph-no-capture cursor-pointer font-medium underline underline-offset-2"
                  onClick={() => setText(results.suggestion ?? "")}
                >
                  {results.suggestion}
                </button>
                ?
              </p>
            )}
            <p className="text-muted-foreground">
              You may find it in{" "}
              <Link
                href="/docs/aboutthemodel/data_access"
                className="underline underline-offset-2"
                onClick={onClose}
              >
                Data Access
              </Link>{" "}
              or{" "}
              <Link
                href="/docs/aboutthemodel/how_it_works"
                className="underline underline-offset-2"
                onClick={onClose}
              >
                About the model
              </Link>
              .
            </p>
          </div>
        )}
      </CommandList>

      <div className="flex shrink-0 items-center gap-4 border-t px-4 py-2 text-xs text-muted-foreground">
        <span className="hidden sm:inline">
          <kbd className="font-sans">↑↓</kbd> to choose
        </span>
        <span className="hidden sm:inline">
          <kbd className="font-sans">↵</kbd> to open
        </span>
        {/* Says nothing when smart search is off: keyword search is whole */}
        {semanticStatus === "loading" && (
          <span className="ml-auto">Smart search loading…</span>
        )}
        {semanticStatus === "ready" && (
          <span className="ml-auto">Smart search ready</span>
        )}
      </div>
    </Command>
  )
}

export default function SearchDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What had focus before the dialog opened. */
  returnFocusTo: RefObject<Element | null>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Radix returns focus to a DialogTrigger; this dialog is also opened
        // from the keyboard, with focus anywhere, so put it back ourselves
        onCloseAutoFocus={(event) => {
          const previous = returnFocusTo.current
          if (previous instanceof HTMLElement && previous.isConnected) {
            event.preventDefault()
            previous.focus()
          }
        }}
        className="top-0 left-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:top-[12%] sm:left-1/2 sm:h-auto sm:max-h-[76vh] sm:max-w-xl sm:-translate-x-1/2 sm:rounded-lg sm:border"
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">
          Search every page, tool and station on this site. Use the up and down
          arrow keys to choose a result and Enter to open it.
        </DialogDescription>
        <SearchPanel onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
