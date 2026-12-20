import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Daily Ocean Surface Explorer",
  description:
    "Browse every day from 2013 to 2024 of surface temperature, salinity, oxygen, phytoplankton and nitrate from the LiveOcean model, at the model's full resolution.",
  keywords: [
    "surface temperature",
    "salinity",
    "dissolved oxygen",
    "phytoplankton",
    "nitrate",
    "upwelling",
    "spring bloom",
    "Columbia River plume",
    "Fraser River",
    "hindcast",
    "daily maps",
    "time series",
    "download CSV",
    "map",
  ],
  body: "Each map is one day of the LiveOcean hindcast at the sea surface, with the tides averaged out. It covers the coastal ocean from Oregon to Vancouver Island and the inland waters of the Salish Sea. Choose a variable with the buttons under the colour bar. Temperature shows summer upwelling, when northerly winds bring cold, deep water up along the coast, and the warm surface water of the Blob in 2014–2016. Salinity shows fresh water from rivers: the Columbia River plume swinging north in winter and south in summer, and the Fraser River in the Strait of Georgia. Oxygen is high where phytoplankton are photosynthesizing and low where upwelled or deep water reaches the surface. Phytoplankton shows the spring bloom and summer blooms in upwelled water. Its colours use a logarithmic scale because blooms are many times denser than background levels. Nitrate is a nutrient phytoplankton use up; it is high in upwelled water and in winter, and low during blooms. Exploring the map: the days play when the page opens, blending from one to the next. Pause, then drag the strip at the bottom of the map, step a day at a time with the arrow buttons, or type a date to jump to another year. Point at the water to read the value at that spot. The colours are set for the whole region; zoom in and press Fit colours to view to stretch them over the range of values you can see, which brings out detail in places like Puget Sound. Investigating places and times: click the water to drop up to three numbered pins (drag them to move). A chart then shows the daily values at each pin beside the Puget Sound average, for three months, the year, or all twelve years around the date on the map. Click the chart to jump the map to that day, and use Download CSV to take the numbers into a spreadsheet. Questions to explore: When does the spring bloom start in Puget Sound, and does it start at the same time every year? How far south does the Columbia River plume reach in summer? How quickly does the coast cool when upwelling winds start? Is low oxygen at the surface connected to upwelling or to rivers? About the data: the maps are read directly from the daily surface files of the hindcast run cas7_t0_x4b listed on the Data Access page: each day is fetched from that file on its own (about 1 MB), so loading a new day can take a moment. The pin and area charts come from a summary prepared in advance. Model output has biases, for example nitrate that is generally too high inside the Salish Sea; see the Data Access page for details.",
}
