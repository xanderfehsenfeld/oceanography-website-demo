import Link from "next/link"
import { NANOOS_URL } from "@/settings/home"
import { LuArrowRight, LuArrowUpRight, LuFilm } from "react-icons/lu"

import { Button } from "@/components/ui/button"

import { Atlas } from "./atlas"
import { DrifterHero } from "./drifter-hero"
import { Movies } from "./movies"
import { YEAR_RAMPS } from "./ramps"
import { AboutProject, Reading } from "./reading"
import { StatusCard } from "./status-card"
import { ToolSections } from "./tools"
import { YearStory } from "./year-story"

const HEADLINE = "The Northwest’s ocean, three days ahead"
const INTRO =
  "LiveOcean is a computer model of the water from Oregon to Vancouver Island. Every day it forecasts currents, temperature, salinity, oxygen and harmful algal blooms."

const Content = ({ children }: { children: React.ReactNode }) => (
  <div className="mx-auto max-w-7xl space-y-16 px-5 py-12 sm:px-8 sm:py-16">
    {children}
  </div>
)

/** Opens on today's forecast, moving; then a card for every tool */
export function HomeToday() {
  return (
    <div data-full-width>
      <DrifterHero className="flex min-h-[max(38rem,calc(100svh-4rem))] flex-col justify-end md:justify-center">
        <div className="mx-auto w-full max-w-7xl px-5 pt-72 pb-8 sm:px-8 md:py-12">
          <h1 className="max-w-lg font-chart text-4xl leading-[1.08] text-balance sm:text-5xl lg:text-6xl">
            {HEADLINE}
          </h1>
          <p className="mt-4 max-w-md sm:text-lg">{INTRO}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/interactive/drifters/pugetsound">
                Follow the drifters
                <LuArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild size="lg" variant="map">
              <a href="#home-movies">
                <LuFilm aria-hidden />
                Forecast movies
              </a>
            </Button>
          </div>
          <StatusCard className="mt-8 max-w-md" />
        </div>
      </DrifterHero>
      <Content>
        <ToolSections />
        <Movies />
        <Reading />
        <AboutProject />
      </Content>
    </div>
  )
}

/** Opens on a year of the model that scrolling moves through */
export function HomeYear() {
  return (
    <div data-full-width>
      <YearStory
        ramps={YEAR_RAMPS}
        opening={
          <div className="max-w-xl">
            <h1 className="font-chart text-4xl leading-[1.08] text-balance sm:text-5xl lg:text-6xl">
              {HEADLINE}
            </h1>
            <p className="mt-4 max-w-lg text-white/90 sm:text-lg">{INTRO}</p>
            <StatusCard className="mt-8 max-w-md" />
            <p className="mt-6 max-w-md text-white/85">
              Scroll to move through 2021 as the model saw it, or{" "}
              <a href="#home-movement" className="underline underline-offset-4">
                go straight to the maps
              </a>
              .
            </p>
          </div>
        }
      />
      <Content>
        <ToolSections />
        <Movies />
        <Reading />
        <AboutProject />
      </Content>
    </div>
  )
}

/** Opens on the list of everything, beside one large preview */
export function HomeAtlas() {
  return (
    <div data-full-width>
      <Content>
        <header className="grid items-end gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div>
            <h1 className="font-chart text-4xl leading-[1.08] text-balance sm:text-5xl">
              {HEADLINE}
            </h1>
            <p className="mt-4 max-w-2xl sm:text-lg">{INTRO}</p>
            <p className="mt-3">
              <a
                href={NANOOS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
              >
                Today&apos;s forecast at NANOOS NVS
                <LuArrowUpRight aria-hidden className="size-4" />
              </a>
            </p>
          </div>
          <StatusCard />
        </header>
        <Atlas />
        <Reading />
        <AboutProject />
      </Content>
    </div>
  )
}

export const HOME_VARIANTS = {
  today: { name: "Today", Component: HomeToday },
  year: { name: "A year", Component: HomeYear },
  atlas: { name: "Atlas", Component: HomeAtlas },
}
export type HomeVariant = keyof typeof HOME_VARIANTS
