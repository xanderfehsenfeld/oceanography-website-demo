import type { IconType } from "react-icons"
import {
  LuActivity,
  LuCloudRain,
  LuSprout,
  LuThermometerSun,
} from "react-icons/lu"

import type { YEAR_RAMPS } from "@/components/home/ramps"

export interface YearChapterText {
  id: keyof typeof YEAR_RAMPS
  season: string
  title: string
  text: string
  /** What the colours are, with the ends of the scale */
  scale: { label: string; low: string; high: string }
  icon: IconType
  href: string
  linkText: string
  /** As in YEAR_CHAPTERS (scripts/home-media/recipes.ts); a test compares */
  dates: string[]
}

export const YEAR_TEXT: YearChapterText[] = [
  {
    id: "salinity",
    season: "Winter",
    title: "Rivers push out to sea",
    text: "Rain-fed rivers spread a thin, fresh layer over the salt water. The pale band along the coast is river water on its way out: the Columbia’s from the south, the Fraser’s and its neighbors’ through the strait.",
    scale: { label: "Surface salinity", low: "20", high: "34 psu" },
    icon: LuCloudRain,
    href: "/interactive/ocean/surface",
    linkText: "See any day's salinity",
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
    season: "Spring",
    title: "The water turns green",
    text: "As the days lengthen, phytoplankton multiply. They feed nearly everything else that lives here, so when the bloom starts matters all the way up to salmon and whales.",
    scale: { label: "Phytoplankton", low: "0", high: "15 mmol N/m³" },
    icon: LuSprout,
    href: "/interactive/ocean/bloom",
    linkText: "See when each year's bloom began",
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
    season: "Summer",
    title: "Warm offshore, cold at the beach",
    text: "The open ocean warms while north winds draw cold water up from below beside the coast. Watch the band next to the shore turn pale in July. Shallow bays do the opposite: they heat up first.",
    scale: { label: "Surface temperature", low: "6", high: "20 °C" },
    icon: LuThermometerSun,
    href: "/interactive/ocean/heatwaves",
    linkText: "Compare with a normal summer",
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
    season: "Late summer to fall",
    title: "The sea floor runs short of oxygen",
    text: "What bloomed in spring sinks and decays, and that uses up oxygen. The deep floor offshore, hatched here, is low all year. Watch the shelf beside the coast: it runs low by late summer, then autumn storms stir air back in.",
    scale: { label: "Oxygen at the sea floor", low: "0", high: "10 mg/L" },
    icon: LuActivity,
    href: "/interactive/ocean/hypoxia",
    linkText: "Track low oxygen since 2014",
    dates: ["2021-07", "2021-08", "2021-09", "2021-10", "2021-11"],
  },
]
