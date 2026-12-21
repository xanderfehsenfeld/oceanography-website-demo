import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Observation Viewer",
  heading: "Observations Viewer",
  description:
    "This interactive tool plots observational bottle data throughout the Pacific Northwest coastal waters and the Salish Sea.",
  keywords: [
    "observations",
    "bottle data",
    "casts",
    "measurements",
    "field data",
    "depth profiles",
    "dissolved oxygen",
    "nitrate",
    "dissolved inorganic carbon",
    "total alkalinity",
    "Department of Ecology",
    "cruises",
    "model validation",
    "model bias",
  ],
  body: "This interactive tool plots observational bottle data throughout the Pacific Northwest coastal waters and the Salish Sea. Each dot on the map is a cast. Draw an area on the map to choose casts, and play or drag through the months from 2013 to 2023. Charts show the observations against depth (m), one line per cast: temperature (deg C), salinity (g/kg), dissolved oxygen, nitrate, dissolved inorganic carbon and total alkalinity. This data comes from a variety of agencies: WA Department of Ecology, UW Washington Ocean Acidification Center cruises, NOAA West Coast Ocean Acidification cruise, Fisheries and Oceans Canada, etc. Compare with model: each observation against the LiveOcean model's value at the same place, depth and time, with bias and RMS error. The data can be downloaded as CSV.",
}
