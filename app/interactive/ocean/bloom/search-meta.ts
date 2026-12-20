import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Spring Bloom Timing",
  description:
    "See when the spring phytoplankton bloom starts in the LiveOcean model, place by place and year by year from 2013 to 2024, and whether it is getting earlier.",
  keywords: [
    "spring bloom",
    "bloom timing",
    "bloom start",
    "phytoplankton",
    "algae",
    "phenology",
    "chlorophyll",
    "trend",
    "earlier",
    "Puget Sound",
    "Hood Canal",
    "Strait of Georgia",
    "shelf",
    "upwelling",
    "hindcast",
    "map",
  ],
  body: "About this visualization Phytoplankton are the microscopic drifting algae at the base of the marine food web. Through the winter there is too little light for them to grow much. In spring, longer days and calmer, more layered water let them multiply quickly: the spring bloom. When it starts matters to everything that eats them, from zooplankton to young salmon and herring. The map shows, for one year, the day the bloom started at each of the model's grid cells. Dark purple is early, yellow is late. Exploring the map Choose a year with the strip below the map, the arrow buttons, or by clicking the chart; press play to run through the years. Hover over the water to read the date. Switch to Versus usual to see each place compared with its own median start over all the years: purple is earlier than usual, orange is later. Grey, hatched water is where no start was found; it is never drawn as a date. What counts as the start There is no single agreed definition of a bloom's start. This page uses the most common one in the research literature, a threshold on each place's own typical level (after Siegel and others, 2002): the 7-day average of surface phytoplankton has to rise more than 5% above that place's median for the year and stay there for two weeks, between 1 January and 31 July. Click the water to pin a point and see its daily series for the year with the threshold and the start drawn on it. The date marks the water reaching its typical growing-season level, not the first day anything grew. On the shelf and offshore the dates can move by a month or more with small changes to the rule, so treat them with caution. Is the bloom getting earlier? The chart shows the start date in one region for each year: the median of the region's grid cells and the middle half of them, with a straight-line trend and its uncertainty in days per decade. Twelve years is a short record, and in this model run none of the regions has a trend that can be told apart from no trend at all. About the data The dates are computed from the daily, tidally averaged surface phytoplankton of the LiveOcean hindcast run cas7_t0_x4b: the nitrogen held in phytoplankton, in mmol N per cubic metre, in the model's top layer. It is modelled phytoplankton, not observed chlorophyll, and its bloom timing has not been compared with observations for this page.",
}
