import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Hypoxia Tracker: Bottom Oxygen",
  heading: "Hypoxia Tracker: Oxygen at the Sea Floor",
  description:
    "See where and when the water at the sea floor runs low on oxygen in the LiveOcean model, month by month from 2014 to 2024, and how much of Hood Canal, Puget Sound, the Strait of Georgia and the Washington and Oregon shelf is affected.",
  keywords: [
    "hypoxia",
    "low oxygen",
    "dissolved oxygen",
    "bottom oxygen",
    "dead zone",
    "Hood Canal",
    "Puget Sound",
    "Strait of Georgia",
    "shelf",
    "upwelling",
    "oxygen minimum zone",
    "fish kill",
    "hindcast",
    "map",
  ],
  body: "Fish, crabs and other animals need oxygen dissolved in the water. When there is less than about 2 mg in each litre, the water is called hypoxic, and animals that cannot leave are stressed or die. Oxygen is lowest near the sea floor: the water there is out of contact with the air, and sinking dead plankton uses oxygen up as it decays. The map shows the monthly average oxygen in the model's deepest layer, the water just above the bottom. Exploring the map: the area below the chosen threshold is outlined and crossed with thin diagonal lines. Switch the threshold between 2 mg/L (hypoxic), 3 mg/L and 5 mg/L (a common water-quality standard). Drag the strip below the map, use the arrow buttons, or press play to move through the months. Hover over the water to read the oxygen there, the depth of the sea floor and the month. How much, where and when: the chart shows the area of sea floor below the threshold in one region, each month. Compare years draws every year over the same January-to-December axis, so you can see whether low oxygen arrived early, lasted late or spread wider in one year than in the others. Click the water to pin up to three points and chart the oxygen there. Things to look for: on the shelf, low oxygen is seasonal. In spring and summer, winds from the north push surface water offshore and deep water, naturally low in oxygen, wells up onto the shelf; it is lowest in late summer, and autumn storms end it. In Hood Canal, a long, deep fjord with a shallow sill and slow exchange with the rest of Puget Sound, the southern end is low in oxygen at the bottom by late summer in most years. Offshore the bottom water is low in oxygen all year: the ocean's natural oxygen minimum zone. About the data: monthly averages of the bottom layer of the LiveOcean hindcast run cas7_t0_x4b, in mg/L. In this model run, bottom oxygen is sometimes biased low, particularly inside the Salish Sea, so the low-oxygen areas here are likely larger than in the real ocean.",
}
