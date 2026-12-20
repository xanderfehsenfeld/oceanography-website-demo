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
  body: "About this visualization Phytoplankton are the microscopic drifting algae at the base of the marine food web. Through the winter there is too little light for them to grow much. In spring, longer days and calmer, more layered water let them multiply quickly: the spring bloom. When it starts matters to everything that eats them, from zooplankton to young salmon and herring. The map shows, for one year, the day the bloom started at each of the model's grid cells. Dark purple is early, yellow is late. Exploring the map The years play when the page opens. Pause, drag the strip at the bottom of the map or use the arrow buttons to choose a year. The line in the strip is the median start in Puget Sound. Point at the water to read the date there and how it compares with the usual one. Under the colour bar, switch to Versus usual to see each place compared with its own median start over all the years: purple is earlier than usual, orange is later. Grey, hatched water is where no start was found; it is never drawn as a date. What counts as the start There is no single agreed definition of a bloom's start. This page uses the most common one in the research literature, a threshold on each place's own typical level (after Siegel and others, 2002): the 7-day average of surface phytoplankton has to rise more than 5% above that place's median for the year and stay there for two weeks, between 1 January and 31 July. Click the water to pin a point and see its daily series for the year with the threshold and the start drawn on it. The date marks the water reaching its typical growing-season level, not the first day anything grew. On the shelf and offshore the dates can move by a month or more with small changes to the rule, so treat them with caution. Is the bloom getting earlier? A table gives, for each region, the median start in the year on the map and the straight-line trend through the twelve years, in days per decade with its uncertainty. The line in the strip at the bottom of the map is Puget Sound's median start, year by year. Twelve years is a short record, and in this model run none of the regions has a trend that can be told apart from no trend at all. About the data The dates are computed from the daily, tidally averaged surface phytoplankton of the LiveOcean hindcast run cas7_t0_x4b: the nitrogen held in phytoplankton, in mmol N per cubic metre, in the model's top layer. It is modelled phytoplankton, not observed chlorophyll, and its bloom timing has not been compared with observations for this page.",
}
