import type { Page } from "playwright"

import type { ForecastManifest } from "@/lib/ocean/forecast"

/**
 * What the home page's pictures and clips show. Each is taken from the site
 * itself by `pnpm run home:media` (see build.ts), so a change to a tool is
 * brought to the home page by running that again.
 */

export type Theme = "light" | "dark"
export const THEMES: Theme[] = ["light", "dark"]

/** Where the camera is, in the site's (Leaflet) zoom scale */
export interface Camera {
  lat: number
  lng: number
  zoom: number
}

export interface ToolClip {
  /** File name, and the card's `media` in settings/home.ts */
  id: string
  path: string
  /** The page's own query parameters */
  query?: Record<string, string>
  camera?: Camera
  /** Seen from straight above instead of tilted, where the page tilts */
  flat?: boolean
  /** Shown instead of the map: the element that is the picture */
  element?: string
  /** The window it is filmed in: what is on the map is larger in a small one */
  window?: { width: number; height: number }
  /** How wide the clip is, px; the picture is half as wide again */
  width?: number
  /** Kept in the picture with the map: what lies on it, by its selector */
  keep?: string
  /** Its folder in public/home/<theme>/ */
  folder?: string
  /** Seconds to let the data and the terrain load before filming */
  settle?: number
  /** Seconds filmed */
  seconds?: number
  /** Which second of the clip is the still picture */
  poster?: number
  /** Runs once the page has settled, before filming */
  prepare?: (page: Page) => Promise<void>
  /** Runs while filming. It can say when two rounds of what plays began, UTC
   * ms: the clip is then from the one to the other, and loops exactly */
  during?: (page: Page) => Promise<[from: number, to: number] | void>
}

const SALISH: Camera = { lat: 48.1, lng: -123.1, zoom: 9 }
// No further west: the model's grid ends at 127.2 W
const COAST: Camera = { lat: 47.5, lng: -124.3, zoom: 8.4 }

/** The water's name and level, on the raised sea */
const LEVEL_TAG = "span.map-surface[aria-hidden]"

export const TOOL_CLIPS: ToolClip[] = [
  {
    // The tide of a water that was asked about: the sea stands as high as the
    // tide, from one low water to the next. Needs the data service.
    id: "ask",
    path: "/interactive/ask",
    window: { width: 960, height: 600 },
    width: 960,
    keep: LEVEL_TAG,
    settle: 10,
    prepare: askForTide,
    during: onceRound,
    // High water, soon after the start
    poster: 1.4,
  },
  {
    // Surface salinity playing hour by hour: the plumes and the tide
    id: "forecast",
    path: "/interactive/ocean/forecast",
    camera: { lat: 47.9, lng: -123.4, zoom: 8.3 },
    settle: 12,
  },
  {
    id: "drifters-pugetsound",
    path: "/interactive/drifters/pugetsound",
    camera: { lat: 48.05, lng: -122.8, zoom: 9.6 },
    // Not as they are released, in rows
    poster: 4.5,
  },
  {
    id: "drifters-pathways",
    path: "/interactive/drifters/pugetsoundpathways",
    camera: { lat: 48.1, lng: -122.8, zoom: 9.9 },
    settle: 30,
    poster: 1.6,
    // The pathways are drawn where the pointer rests
    during: async (page) => {
      for (const [x, y] of [
        [610, 330],
        [900, 560],
        [560, 200],
      ]) {
        await page.mouse.move(x, y, { steps: 4 })
        await page.waitForTimeout(1700)
      }
    },
  },
  {
    id: "drifters-willapa",
    path: "/interactive/drifters/willapaandgrays",
    camera: { lat: 46.55, lng: -124.2, zoom: 9.9 },
  },
  {
    id: "drifters-custom",
    path: "/interactive/drifters/custom",
    camera: { lat: 46.45, lng: -124.15, zoom: 10.1 },
  },
  {
    id: "currents",
    path: "/interactive/ocean/currents",
    camera: { lat: 47.7, lng: -124.6, zoom: 8.4 },
  },
  {
    id: "surface",
    path: "/interactive/ocean/surface",
    camera: COAST,
    // Spring, when the most changes from day to day
    prepare: async (page) => {
      await showVariable(page, "Phyto")
      await showDate(page, "2021-04-08")
      await page.waitForTimeout(6000)
      await play(page)
    },
  },
  {
    id: "hypoxia",
    path: "/interactive/ocean/hypoxia",
    query: { t: "2021-05" },
    camera: COAST,
    prepare: play,
    poster: 2,
  },
  {
    id: "observations",
    path: "/interactive/observationsviewer",
    camera: { lat: 47.95, lng: -122.75, zoom: 9.7 },
  },
  {
    id: "stations",
    path: "/interactive/stations",
    camera: SALISH,
    seconds: 1,
  },
]

// The controls are looked for with `includeHidden`: while the page is filmed
// everything but the map is hidden (see ONLY_THE_MAP in build.ts)

/** Chooses a variable in the Daily Ocean Surface Explorer's legend */
export async function showVariable(page: Page, name: string) {
  await page
    .getByRole("radio", { name, exact: true, includeHidden: true })
    .dispatchEvent("click")
}

/** Sets the Surface Explorer's date, as typing it does */
export async function showDate(page: Page, date: string) {
  await page.locator('input[type="date"]').evaluate((input, value) => {
    const { set } = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!
    set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }, date)
}

/** Presses the page's play button, for a link that names a time */
async function play(page: Page) {
  const button = page
    .getByRole("button", { name: /^play/i, includeHidden: true })
    .first()
  if (await button.count()) await button.dispatchEvent("click")
}

const TIDE_WATER = { name: "Admiralty Inlet", id: "r13317022" }
/** From a low water to the one a day later */
const TIDE_HOURS = 25
const FORECASTS =
  "https://storage.googleapis.com/oceanography-gis-ocean-data/ocean/forecast"

/** The lowest water of the latest forecast that has a whole day after it */
async function lowestWater() {
  const get = async (file: string) =>
    (await fetch(`${FORECASTS}/${file}`)).json()
  // Never a cached one: the page has the newest, which may be a minute old
  const { start, tides } = (await get(
    (await get(`latest.json?v=${Date.now()}`)).manifest
  )) as ForecastManifest
  const levels = tides!.find(({ id }) => id === "seattle")!.values
  const those = levels.slice(0, levels.length - TIDE_HOURS)
  const hour = those.indexOf(Math.min(...those))
  return Date.parse(start) + hour * 3_600_000
}

/**
 * Asks for the tide of a water. The assistant is not asked: the answer is
 * always this one, so the picture is too. The tide in it is the forecast's.
 */
async function askForTide(page: Page) {
  const from = await lowestWater()
  const scene = {
    id: 1,
    layer: "tide",
    water: TIDE_WATER.name,
    waters: [TIDE_WATER.id],
    from: new Date(from).toISOString(),
    to: new Date(from + TIDE_HOURS * 3_600_000).toISOString(),
  }
  await page.route("**/api/ask", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          contentType: "application/x-ndjson",
          body: [{ scene }, { text: "The [tide](#1)." }, { done: true }]
            .map((event) => JSON.stringify(event) + "\n")
            .join(""),
        })
      : route.continue()
  )
  // Next to nothing beside the map, or the camera keeps clear of it. Not
  // nothing: it waits until the answers have a width
  await page.addStyleTag({
    content: `#map > [data-land-avoid] { width: 1px !important; height: 0 !important;
      min-width: 0 !important; overflow: hidden !important }`,
  })
  // The name alone picks the water too, which outlines it
  await page
    .locator("#map textarea")
    .first()
    .evaluate((box, name) => {
      const { set } = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!
      set!.call(box, name)
      box.dispatchEvent(new Event("input", { bubbles: true }))
    }, TIDE_WATER.name)
  await page.waitForTimeout(500)
  await page.locator('#map button[aria-label="Ask"]').dispatchEvent("click")
  // The flight there, and all of the hours fetched
  await page.waitForTimeout(15_000)
}

/**
 * From one low water to the next, by what the map says. Not by the clock: how
 * long the page rests at the end of the hours is not always the same.
 */
async function onceRound(page: Page): Promise<[number, number]> {
  const says = async (pattern: string) => {
    const at = await page.waitForFunction(
      ([selector, pattern]) =>
        new RegExp(pattern).test(
          document.querySelector(selector)?.textContent ?? ""
        ) && Date.now(),
      [`#map ${LEVEL_TAG}`, pattern] as const
    )
    return Number(await at.jsonValue())
  }
  const lowWater = async () => {
    await says("falling")
    return says("−.*rising")
  }
  return [await lowWater(), await lowWater()]
}

/** A forecast movie's map, from its page, in the tall shape of its card */
const movie = (section: string, id: string): ToolClip => ({
  id,
  path: `/docs/${section}/${id}`,
  folder: "movies",
  window: { width: 480, height: 600 },
  width: 400,
  settle: 14,
})

export const MOVIE_CLIPS: ToolClip[] = [
  ...[
    "p5_Phab_full_salt_top",
    "p5_full_oxygen_bot",
    "p5_nshelf_oxygen_bot",
    "p5_PS_temp_top",
    "p5_PS_speed_top",
  ].map((id) => movie("forecastmovies", id)),
  ...[
    "p5_willapa_ARAG_top",
    "p5_willapa_ARAG_bot",
    "p5_willapa_temp_top",
    "p5_willapa_salt_top",
    "p5_willapa_speed_top",
    "p5_oly_temp_top",
    "p5_oly_salt_top",
  ].map((id) => movie("highresolutionsubmodels", id)),
]

/** The map under the home page's own drifters. */
export const HERO = {
  camera: { lat: 47.8, lng: -123.4, zoom: 9.5 } satisfies Camera,
  pitch: 45,
  width: 1920,
  height: 1080,
}
