import Link from "next/link"
import {
  FORECAST_TOOLS,
  HINDCAST_TOOLS,
  MOVIE_SECTIONS,
  TOOLS,
} from "@/settings/home"
import {
  LuArrowRight,
  LuFilm,
  LuMessageCircleQuestion,
} from "react-icons/lu"

import { Button } from "@/components/ui/button"

import { AskFeature } from "./ask-feature"
import { DrifterHero } from "./drifter-hero"
import { Movies } from "./movies"
import { AboutProject, Reading } from "./reading"
import { StatusCard } from "./status-card"
import { ToolSections } from "./tools"

const HEADLINE = "LiveOcean model output"
/** What this site is: a view of the model's output, not the model */
const INTRO =
  "This site shows the output of LiveOcean, a computer model of ocean water properties run by the UW Coastal Modeling Group: its 3-day forecasts and past runs, as maps, movies and interactive tools. Ask a question about the data, and an assistant looks it up."
const FORECAST = TOOLS.find(
  ({ href }) => href === "/interactive/ocean/forecast"
)!
const ASK = TOOLS.find(({ href }) => href === "/interactive/ask")!
const DRIFTERS = TOOLS.find(
  ({ href }) => href === "/interactive/drifters/pugetsound"
)!
/** Ask the Data is shown larger, above the others */
const OTHER_FORECASTS = {
  ...FORECAST_TOOLS,
  links: FORECAST_TOOLS.links.filter((tool) => tool !== ASK),
}

const Content = ({ children }: { children: React.ReactNode }) => (
  <div className="mx-auto max-w-7xl space-y-16 px-5 py-12 sm:px-8 sm:py-16">
    {children}
  </div>
)

/**
 * Opens on today's forecast, moving; then Ask the Data, a card for every
 * other forecast tool, the movies, and the tools for the past
 */
export function HomePage() {
  return (
    <div data-full-width>
      <DrifterHero>
        {/* Placed from the top, so that what opens in the status card
            goes on down, and nothing above it moves. The padding puts the
            words, closed, low on a phone and in the middle on a screen. */}
        <div className="mx-auto w-full max-w-7xl px-5 pt-[max(18rem,calc(100svh-4rem-31rem))] pb-8 sm:px-8 md:pt-[max(3rem,calc((100svh-4rem-37rem)/2))] md:pb-12">
          <h1 className="max-w-lg font-chart text-4xl leading-[1.08] text-balance sm:text-5xl lg:text-6xl">
            {HEADLINE}
          </h1>
          <p className="mt-4 max-w-md sm:text-lg">{INTRO}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href={FORECAST.href}>
                {FORECAST.title}
                <LuArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild size="lg" variant="map">
              <Link href={ASK.href}>
                <LuMessageCircleQuestion aria-hidden />
                {ASK.title}
              </Link>
            </Button>
            <Button asChild size="lg" variant="map">
              <Link href={DRIFTERS.href}>
                <DRIFTERS.icon aria-hidden />
                {DRIFTERS.title}
              </Link>
            </Button>
            <Button asChild size="lg" variant="map">
              <a href={`#home-${MOVIE_SECTIONS[0].id}`}>
                <LuFilm aria-hidden />
                {MOVIE_SECTIONS[0].title}
              </a>
            </Button>
          </div>
          <StatusCard className="mt-8 max-w-md" />
        </div>
      </DrifterHero>
      <Content>
        <ToolSections section={OTHER_FORECASTS}>
          <AskFeature tool={ASK} />
        </ToolSections>
        <Movies />
        {/* The past after the present: the hindcast and the measurements */}
        <ToolSections section={HINDCAST_TOOLS} />
        <Reading />
        <AboutProject />
      </Content>
    </div>
  )
}
