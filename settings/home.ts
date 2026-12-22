import type { IconType } from "react-icons"
import {
  LuActivity,
  LuBookOpen,
  LuCalendarRange,
  LuChartNoAxesCombined,
  LuCompass,
  LuDatabase,
  LuDroplet,
  LuDroplets,
  LuFilm,
  LuFlaskConical,
  LuImages,
  LuInfo,
  LuLayers2,
  LuLibrary,
  LuLocateFixed,
  LuMapPinned,
  LuMoon,
  LuRepeat2,
  LuRoute,
  LuShell,
  LuSprout,
  LuTestTubeDiagonal,
  LuThermometer,
  LuThermometerSun,
  LuTrendingUp,
  LuWaves,
  LuWind,
} from "react-icons/lu"

/**
 * What the home page links to. The pictures and clips come from
 * `pnpm run home:media` (scripts/home-media/), by the names given here.
 */
export interface HomeLink {
  href: string
  title: string
  blurb?: string
  icon: IconType
}

export interface ToolLink extends HomeLink {
  blurb: string
  /** public/home/{light,dark}/<media>.{webp,mp4} */
  media: string
  /** A picture only: nothing on that page moves by itself */
  still?: true
}

export interface ToolGroup {
  id: string
  title: string
  blurb: string
  icon: IconType
  tools: ToolLink[]
}

export const TOOL_GROUPS: ToolGroup[] = [
  {
    id: "movement",
    title: "Where the water goes",
    blurb:
      "Follow simulated drifters through the latest three-day forecast, or the average flow of any month since 2014.",
    icon: LuWind,
    tools: [
      {
        href: "/interactive/ocean/currents",
        title: "Surface currents",
        blurb: "The average flow, month by month from 2014 to 2024.",
        icon: LuWind,
        media: "currents",
      },
      {
        href: "/interactive/drifters/pugetsound",
        title: "Puget Sound drifters",
        blurb: "Three days adrift in the latest forecast.",
        icon: LuLocateFixed,
        media: "drifters-pugetsound",
      },
      {
        href: "/interactive/drifters/pugetsoundpathways",
        title: "Drifter pathways",
        blurb: "Point at the water to see where it goes next.",
        icon: LuRoute,
        media: "drifters-pathways",
      },
      {
        href: "/interactive/drifters/willapaandgrays",
        title: "Willapa & Grays drifters",
        blurb: "In and out of the bays on six tides.",
        icon: LuLocateFixed,
        media: "drifters-willapa",
      },
      {
        href: "/interactive/drifters/custom",
        title: "Willapa Bay, 2025 release",
        blurb: "Six groups of drifters let go in and near the bay.",
        icon: LuCompass,
        media: "drifters-custom",
      },
    ],
  },
  {
    id: "properties",
    title: "What the water is like",
    blurb:
      "A decade of modeled temperature, salt, oxygen and plankton, from the surface to the sea floor.",
    icon: LuThermometer,
    tools: [
      {
        href: "/interactive/ocean/hypoxia",
        title: "Hypoxia tracker",
        blurb: "Where the water at the sea floor runs low on oxygen.",
        icon: LuActivity,
        media: "hypoxia",
      },
      {
        href: "/interactive/ocean/heatwaves",
        title: "Marine heatwaves",
        blurb: "Warmer or cooler than usual, 2014 to 2024.",
        icon: LuThermometerSun,
        media: "heatwaves",
      },
      {
        href: "/interactive/ocean/surface",
        title: "Daily ocean surface",
        blurb: "Any day from 2013 to 2024, five variables.",
        icon: LuCalendarRange,
        media: "surface",
      },
      {
        href: "/interactive/ocean/bloom",
        title: "Spring bloom timing",
        blurb: "The day each year when plankton take off.",
        icon: LuSprout,
        media: "bloom",
      },
      {
        href: "/interactive/ocean/sections",
        title: "Cross-sections",
        blurb: "The water seen from the side, down to the floor.",
        icon: LuLayers2,
        media: "sections",
      },
    ],
  },
  {
    id: "checks",
    title: "How the model compares",
    blurb: "Put the model next to what ships and buoys measured.",
    icon: LuChartNoAxesCombined,
    tools: [
      {
        href: "/interactive/observationsviewer",
        title: "Observation viewer",
        blurb: "Bottle samples from 2013 on, with the model's values.",
        icon: LuTestTubeDiagonal,
        media: "observations",
      },
      {
        href: "/interactive/stations",
        title: "Stations",
        blurb: "A year of monthly casts against the model, place by place.",
        icon: LuMapPinned,
        media: "stations",
        still: true,
      },
    ],
  },
]

export interface MovieLink extends HomeLink {
  region: string
  /** public/home/movies/<media>.{webp,mp4} */
  media: string
}

const movie = (
  section: "forecastmovies" | "highresolutionsubmodels",
  media: string,
  region: string,
  title: string,
  icon: IconType
): MovieLink => ({
  href: `/docs/${section}/${media}`,
  media,
  region,
  title,
  icon,
})

const REGION = "Full region"
const SHELF = "Washington shelf"
const PUGET = "Puget Sound"
const SOUTH = "South Puget Sound"
const WILLAPA = "Willapa & Grays"

export const MOVIES: MovieLink[] = [
  movie(
    "forecastmovies",
    "p5_Phab_full_salt_top",
    REGION,
    "Surface salinity and drifters",
    LuDroplets
  ),
  movie(
    "forecastmovies",
    "p5_full_oxygen_bot",
    REGION,
    "Bottom oxygen",
    LuActivity
  ),
  movie(
    "forecastmovies",
    "p5_nshelf_oxygen_bot",
    SHELF,
    "Bottom oxygen, 5 days",
    LuActivity
  ),
  movie(
    "forecastmovies",
    "p5_PS_temp_top",
    PUGET,
    "Surface temperature",
    LuThermometer
  ),
  movie("forecastmovies", "p5_PS_speed_top", PUGET, "Surface currents", LuWind),
  movie(
    "highresolutionsubmodels",
    "p5_oly_temp_top",
    SOUTH,
    "Surface temperature",
    LuThermometer
  ),
  movie(
    "highresolutionsubmodels",
    "p5_oly_salt_top",
    SOUTH,
    "Surface salinity",
    LuDroplets
  ),
  movie(
    "highresolutionsubmodels",
    "p5_willapa_temp_top",
    WILLAPA,
    "Surface temperature",
    LuThermometer
  ),
  movie(
    "highresolutionsubmodels",
    "p5_willapa_salt_top",
    WILLAPA,
    "Surface salinity",
    LuDroplets
  ),
  movie(
    "highresolutionsubmodels",
    "p5_willapa_speed_top",
    WILLAPA,
    "Surface currents",
    LuWind
  ),
  movie(
    "highresolutionsubmodels",
    "p5_willapa_ARAG_top",
    WILLAPA,
    "Surface acidification",
    LuShell
  ),
  movie(
    "highresolutionsubmodels",
    "p5_willapa_ARAG_bot",
    WILLAPA,
    "Bottom acidification",
    LuShell
  ),
]

export const MOVIES_ICON = LuFilm

export interface ReadingGroup {
  title: string
  icon: IconType
  links: HomeLink[]
}

export const READING: ReadingGroup[] = [
  {
    title: "Background",
    icon: LuBookOpen,
    links: [
      {
        href: "/docs/background/tides_background",
        title: "How tides work in Puget Sound",
        icon: LuMoon,
      },
      {
        href: "/docs/background/long_term_trends",
        title: "A century of change in Puget Sound",
        icon: LuTrendingUp,
      },
      {
        href: "/docs/background/exchange_flow",
        title: "The estuarine exchange flow",
        icon: LuRepeat2,
      },
    ],
  },
  {
    title: "About the model",
    icon: LuInfo,
    links: [
      {
        href: "/docs/aboutthemodel/how_it_works",
        title: "How the model works",
        icon: LuWaves,
      },
      {
        href: "/docs/aboutthemodel/how_we_test_it",
        title: "How we test the model",
        icon: LuFlaskConical,
      },
      {
        href: "/docs/aboutthemodel/data_access",
        title: "Data access",
        icon: LuDatabase,
      },
      {
        href: "/docs/aboutthemodel/references",
        title: "References",
        icon: LuLibrary,
      },
    ],
  },
  {
    title: "Gallery",
    icon: LuImages,
    links: [
      {
        href: "/docs/gallery/salinity_year",
        title: "A year of modeled salinity",
        icon: LuDroplet,
      },
      {
        href: "/docs/gallery/oxygen_year",
        title: "A year of modeled oxygen",
        icon: LuActivity,
      },
      {
        href: "/docs/gallery/phytoplankton_year",
        title: "A year of modeled phytoplankton",
        icon: LuSprout,
      },
    ],
  },
]

export const NANOOS_URL =
  "http://nvs.nanoos.org/Explorer?action=overlay:liveocean_temp"
