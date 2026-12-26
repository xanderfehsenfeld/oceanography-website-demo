import Link from "next/link"
import type { ToolLink } from "@/settings/home"
import { LuArrowRight } from "react-icons/lu"

import { searchMeta } from "@/app/interactive/ask/search-meta"

import { Clip } from "./clip"
import { toolMedia } from "./media"

/** What the picture answers: see `askForTide` in scripts/home-media/recipes.ts */
const SHOWN = "How high is the tide in Admiralty Inlet?"
/** Others, each about something else that the assistant can look up */
const MORE = [
  "Which river plumes are out there now?",
  "Where does the water in Elliott Bay go today?",
  "Which year had the warmest surface water in Puget Sound?",
]

/**
 * Ask the Data, larger than the other tools: a question, and the map that
 * answers it. The sea stands as high as the tide, and rises and falls with it
 * while the card is pointed at.
 */
export function AskFeature({
  tool: { href, title, icon: Icon, media },
}: {
  tool: ToolLink
}) {
  return (
    <Link
      href={href}
      data-clip-card
      data-testid="ask-feature"
      className="group mb-8 grid overflow-hidden rounded-lg border bg-card transition-shadow duration-300 outline-none hover:shadow-lg focus-visible:ring-[3px] focus-visible:ring-ring lg:grid-cols-[3fr_2fr]"
    >
      <div className="relative">
        <Clip
          {...toolMedia(media)}
          sizes="(min-width: 1280px) 730px, (min-width: 1024px) 60vw, 100vw"
          className="aspect-[8/5] h-full w-full"
        />
        <p className="map-surface absolute top-3 left-3 max-w-[calc(100%-1.5rem)] rounded-lg rounded-bl-none border px-3 py-2 text-sm font-medium sm:top-4 sm:left-4 sm:text-base">
          {SHOWN}
        </p>
      </div>
      <div className="flex flex-col justify-center gap-4 p-5 sm:p-8">
        <h3 className="flex items-center gap-3 font-chart text-2xl sm:text-3xl">
          <Icon aria-hidden className="size-6 shrink-0 text-home-accent" />
          {title}
        </h3>
        <p className="text-muted-foreground">{searchMeta.description}</p>
        <ul className="divide-y border-y text-sm">
          {MORE.map((question) => (
            <li key={question} className="py-2.5">
              “{question}”
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 font-semibold underline-offset-4 group-hover:underline">
          Ask a question
          <LuArrowRight aria-hidden className="size-4" />
        </p>
      </div>
    </Link>
  )
}
