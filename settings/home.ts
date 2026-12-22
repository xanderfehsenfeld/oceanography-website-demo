import { Documents } from "@/settings/documents"
import type { IconType } from "react-icons"
import {
  LuActivity,
  LuBookOpen,
  LuCalendarRange,
  LuCompass,
  LuDatabase,
  LuDroplet,
  LuDroplets,
  LuFilm,
  LuFlaskConical,
  LuImages,
  LuInfo,
  LuLayers,
  LuLayers2,
  LuLibrary,
  LuLocateFixed,
  LuMapPinned,
  LuMoon,
  LuMousePointerClick,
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

import { PageRoutes } from "@/lib/pageroutes"

/**
 * What the home page links to. The words are the site's own: each link is
 * named as the menu names its page, each section as the menu's section. The
 * pictures and clips come from `pnpm run home:media` (scripts/home-media/),
 * by the names given here.
 */
export interface HomeLink {
  href: string
  title: string
  icon: IconType
}

export interface ToolLink extends HomeLink {
  /** public/home/{light,dark}/<media>.{webp,mp4} */
  media: string
  /** A picture only: nothing on that page moves by itself */
  still?: true
}

export interface MovieLink extends HomeLink {
  /** public/home/movies/<media>.{webp,mp4} */
  media: string
}

export interface HomeSection<Link extends HomeLink = HomeLink> {
  id: string
  title: string
  icon: IconType
  links: Link[]
}

/** The menu's name for a page */
function pageTitle(href: string) {
  const page = PageRoutes.find((route) => route.href === href)
  if (!page) throw new Error(`The menu has no page ${href}`)
  return page.title
}

/** A section of the menu, with these of its pages in the menu's order */
function section<Link extends HomeLink>(
  href: string,
  icon: IconType,
  links: Omit<Link, "title">[]
): HomeSection<Link> {
  const entry = Documents.find((doc) => "href" in doc && doc.href === href)
  if (!entry || !("title" in entry))
    throw new Error(`The menu has no section ${href}`)
  const order = (link: { href: string }) =>
    PageRoutes.findIndex((route) => route.href === link.href)
  return {
    id: href.split("/").pop()!,
    title: entry.title,
    icon,
    links: links
      .map((link) => ({ ...link, title: pageTitle(link.href) }) as Link)
      .sort((a, b) => order(a) - order(b)),
  }
}

export const TOOLS = section<ToolLink>("/interactive", LuMousePointerClick, [
  {
    href: "/interactive/ocean/forecast",
    media: "forecast",
    icon: LuWaves,
  },
  {
    href: "/interactive/ocean/currents",
    media: "currents",
    icon: LuWind,
  },
  {
    href: "/interactive/drifters/pugetsound",
    media: "drifters-pugetsound",
    icon: LuLocateFixed,
  },
  {
    href: "/interactive/drifters/pugetsoundpathways",
    media: "drifters-pathways",
    icon: LuRoute,
  },
  {
    href: "/interactive/drifters/willapaandgrays",
    media: "drifters-willapa",
    icon: LuLocateFixed,
  },
  {
    href: "/interactive/drifters/custom",
    media: "drifters-custom",
    icon: LuCompass,
  },
  {
    href: "/interactive/ocean/hypoxia",
    media: "hypoxia",
    icon: LuActivity,
  },
  {
    href: "/interactive/ocean/heatwaves",
    media: "heatwaves",
    icon: LuThermometerSun,
  },
  {
    href: "/interactive/ocean/surface",
    media: "surface",
    icon: LuCalendarRange,
  },
  {
    href: "/interactive/ocean/bloom",
    media: "bloom",
    icon: LuSprout,
  },
  {
    href: "/interactive/ocean/sections",
    media: "sections",
    icon: LuLayers2,
  },
  {
    href: "/interactive/observationsviewer",
    media: "observations",
    icon: LuTestTubeDiagonal,
  },
  {
    href: "/interactive/stations",
    media: "stations",
    icon: LuMapPinned,
    still: true,
  },
])

export const MOVIE_SECTIONS = [
  section<MovieLink>("/docs/forecastmovies", LuFilm, [
    {
      href: "/docs/forecastmovies/p5_Phab_full_salt_top",
      media: "p5_Phab_full_salt_top",
      icon: LuDroplets,
    },
    {
      href: "/docs/forecastmovies/p5_full_oxygen_bot",
      media: "p5_full_oxygen_bot",
      icon: LuActivity,
    },
    {
      href: "/docs/forecastmovies/p5_nshelf_oxygen_bot",
      media: "p5_nshelf_oxygen_bot",
      icon: LuActivity,
    },
    {
      href: "/docs/forecastmovies/p5_PS_temp_top",
      media: "p5_PS_temp_top",
      icon: LuThermometer,
    },
    {
      href: "/docs/forecastmovies/p5_PS_speed_top",
      media: "p5_PS_speed_top",
      icon: LuWind,
    },
  ]),
  section<MovieLink>("/docs/highresolutionsubmodels", LuLayers, [
    {
      href: "/docs/highresolutionsubmodels/p5_oly_temp_top",
      media: "p5_oly_temp_top",
      icon: LuThermometer,
    },
    {
      href: "/docs/highresolutionsubmodels/p5_oly_salt_top",
      media: "p5_oly_salt_top",
      icon: LuDroplets,
    },
    {
      href: "/docs/highresolutionsubmodels/p5_willapa_temp_top",
      media: "p5_willapa_temp_top",
      icon: LuThermometer,
    },
    {
      href: "/docs/highresolutionsubmodels/p5_willapa_salt_top",
      media: "p5_willapa_salt_top",
      icon: LuDroplets,
    },
    {
      href: "/docs/highresolutionsubmodels/p5_willapa_speed_top",
      media: "p5_willapa_speed_top",
      icon: LuWind,
    },
    {
      href: "/docs/highresolutionsubmodels/p5_willapa_ARAG_top",
      media: "p5_willapa_ARAG_top",
      icon: LuShell,
    },
    {
      href: "/docs/highresolutionsubmodels/p5_willapa_ARAG_bot",
      media: "p5_willapa_ARAG_bot",
      icon: LuShell,
    },
  ]),
]

export const READING = (
  [
    {
      section: "/docs/background",
      icon: LuBookOpen,
      links: [
        { href: "/docs/background/tides_background", icon: LuMoon },
        { href: "/docs/background/long_term_trends", icon: LuTrendingUp },
        { href: "/docs/background/exchange_flow", icon: LuRepeat2 },
      ],
    },
    {
      section: "/docs/aboutthemodel",
      icon: LuInfo,
      links: [
        { href: "/docs/aboutthemodel/how_it_works", icon: LuWaves },
        { href: "/docs/aboutthemodel/how_we_test_it", icon: LuFlaskConical },
        { href: "/docs/aboutthemodel/data_access", icon: LuDatabase },
        { href: "/docs/aboutthemodel/references", icon: LuLibrary },
      ],
    },
    {
      section: "/docs/gallery",
      icon: LuImages,
      links: [
        { href: "/docs/gallery/salinity_year", icon: LuDroplet },
        { href: "/docs/gallery/oxygen_year", icon: LuActivity },
        { href: "/docs/gallery/phytoplankton_year", icon: LuSprout },
      ],
    },
  ] as const
).map(({ section: href, icon, links }) => section(href, icon, [...links]))

export const NANOOS_URL =
  "http://nvs.nanoos.org/Explorer?action=overlay:liveocean_temp"
