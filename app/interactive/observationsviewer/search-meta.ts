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
  ],
  body: "This interactive tool plots observational bottle data throughout the Pacific Northwest coastal waters and the Salish Sea. Directions: drag a rectangle on the map to select a region. Those cast locations will turn blue. Click on the Time Slider to select a specific month to highlight. You can either drag the slider to a month or use the left-right arrow keys. If there are casts in the region for that month they will turn red. Use the dropdown menu below the time slider to select the year. This data comes from a variety of agencies: WA Department of Ecology, UW Washington Ocean Acidification Center cruises, NOAA West Coast Ocean Acidification cruise, Fisheries and Oceans Canada, etc. The observations are plotted vs. depth (m) on the right. The properties are: CT = Potential Temperature (deg C), SA = Salinity (g/kg), Dissolved Oxygen, Nitrate, Dissolved Inorganic Carbon, and Total Alkalinity.",
}
