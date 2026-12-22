import type { Page } from "playwright"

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
  /** The window it is filmed in, for a picture that is not a map */
  window?: { width: number; height: number }
  /** Seconds to let the data and the terrain load before filming */
  settle?: number
  /** Seconds filmed */
  seconds?: number
  /** Which second of the clip is the still picture */
  poster?: number
  /** Runs once the page has settled, before filming */
  prepare?: (page: Page) => Promise<void>
  /** Runs while filming */
  during?: (page: Page) => Promise<void>
}

const SALISH: Camera = { lat: 48.1, lng: -123.1, zoom: 9 }
// No further west: the model's grid ends at 127.2 W
const COAST: Camera = { lat: 47.5, lng: -124.3, zoom: 8.4 }

export const TOOL_CLIPS: ToolClip[] = [
  {
    id: "drifters-pugetsound",
    path: "/interactive/drifters/pugetsound",
    camera: { lat: 48.05, lng: -122.8, zoom: 9.6 },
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
    id: "heatwaves",
    path: "/interactive/ocean/heatwaves",
    query: { t: "2014-09" },
    camera: COAST,
    prepare: play,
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
    id: "bloom",
    path: "/interactive/ocean/bloom",
    camera: COAST,
  },
  {
    id: "sections",
    path: "/interactive/ocean/sections",
    element: '[data-testid="section-plot"]',
    window: { width: 432, height: 270 },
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

/**
 * The forecast's own movies (public/videos), cropped to the map. `crop` is
 * ffmpeg's: width:height:x:y in the movie's pixels.
 */
export interface MovieClip {
  id: string
  file: string
  crop: string
}

/** The map in the tall movies, without its axis labels */
const TALL = "500:625:76:300"

export const MOVIE_CLIPS: MovieClip[] = [
  {
    id: "p5_Phab_full_salt_top",
    file: "Phab_full_salt_top",
    crop: "500:625:50:300",
  },
  { id: "p5_full_oxygen_bot", file: "P1_full_oxygen_bot", crop: TALL },
  { id: "p5_nshelf_oxygen_bot", file: "P1_nshelf_oxygen_bot", crop: TALL },
  { id: "p5_PS_temp_top", file: "P1_PS_temp_top", crop: TALL },
  { id: "p5_PS_speed_top", file: "P1_PS_speed_top", crop: TALL },
  { id: "p5_willapa_ARAG_top", file: "P1_wgh_ARAG_top", crop: TALL },
  { id: "p5_willapa_ARAG_bot", file: "P1_wgh_ARAG_bot", crop: TALL },
  { id: "p5_willapa_temp_top", file: "P1_wgh_temp_top", crop: TALL },
  { id: "p5_willapa_salt_top", file: "P1_wgh_salt_top", crop: TALL },
  { id: "p5_willapa_speed_top", file: "P1_wgh_speed_top", crop: TALL },
  {
    id: "p5_oly_temp_top",
    file: "P1_Psouth_temp_top",
    crop: "496:620:330:290",
  },
  {
    id: "p5_oly_salt_top",
    file: "P1_Psouth_salt_top",
    crop: "496:620:330:290",
  },
]

/** The map under the home page's own drifters. */
export const HERO = {
  camera: { lat: 47.8, lng: -123.4, zoom: 9.5 } satisfies Camera,
  pitch: 45,
  width: 1920,
  height: 1080,
}

/** One stretch of the scroll-driven year: frames of one variable. */
export interface YearChapter {
  id: string
  path: string
  /** The Surface Explorer's button for the variable */
  variable?: string
  /** One frame each; between them the home page blends */
  dates: string[]
}

export const YEAR_CAMERA: Camera = { lat: 47.3, lng: -124.3, zoom: 8.7 }

export const YEAR_CHAPTERS: YearChapter[] = [
  {
    id: "salinity",
    path: "/interactive/ocean/surface",
    variable: "Salt",
    dates: [
      "2021-01-03",
      "2021-01-13",
      "2021-01-23",
      "2021-02-02",
      "2021-02-12",
      "2021-02-22",
    ],
  },
  {
    id: "phytoplankton",
    path: "/interactive/ocean/surface",
    variable: "Phyto",
    dates: [
      "2021-03-08",
      "2021-03-20",
      "2021-04-01",
      "2021-04-13",
      "2021-04-25",
      "2021-05-07",
      "2021-05-19",
    ],
  },
  {
    id: "temperature",
    path: "/interactive/ocean/surface",
    variable: "Temp",
    dates: [
      "2021-06-05",
      "2021-06-15",
      "2021-06-25",
      "2021-07-05",
      "2021-07-15",
      "2021-07-25",
    ],
  },
  {
    id: "oxygen",
    path: "/interactive/ocean/hypoxia",
    dates: ["2021-07", "2021-08", "2021-09", "2021-10", "2021-11"],
  },
]
