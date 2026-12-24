import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Ask the Data",
  description:
    "Ask anything about the sea from Oregon to Vancouver Island: where the water goes, river plumes, tides, temperature, oxygen, now or since 2013.",
  keywords: [
    "ask a question",
    "chat",
    "assistant",
    "AI",
    "Gemini",
    "river plume",
    "fresh water",
    "salinity",
    "Columbia River plume",
    "Fraser River plume",
    "drifters",
    "tide",
    "temperature",
    "oxygen",
    "acidity",
    "forecast",
    "hindcast",
    "Puget Sound",
    "Salish Sea",
    "Washington coast",
    "Oregon coast",
  ],
  body: "Ask about any water the LiveOcean model covers. The assistant can look up the latest three-day forecast (temperature, salinity, oxygen, plankton, nitrate, acidity and tide), simulated drifters in Puget Sound, Willapa Bay and Grays Harbor, the record since 2013 (surface water, bottom oxygen, currents, marine heatwaves, spring blooms, the water column) and how far the model is from measurements. A water clicked on the map is what “here” means. The green patches are river plumes in the forecast now: surface water at least 2 psu fresher than the water around it and joined to a river's mouth. Each is put down to the nearest river by water. That is an estimate, as the model does not mark each river's water. The bays and straits are OpenStreetMap's. The divisions of the open sea are ours, at 200 m deep and by coast. Google's Gemini chooses what to look up and words the answer; “Data used” under it says what it looked up. Background, such as which rivers feed a bay, comes from what it knows in general, and it says so. It can be wrong. Google may read and keep what you type, so leave out anything personal. Not for navigation, spill response or rescue.",
}
