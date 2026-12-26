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
    "Claude",
    "Gemini",
    "river plume",
    "fresh water",
    "salinity",
    "Columbia River plume",
    "Fraser River plume",
    "drifters",
    "tide",
    "samples",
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
  body: "Ask about any water the LiveOcean model covers. The assistant can look up the latest three-day forecast (temperature, salinity, oxygen, plankton, nitrate, acidity and tide), simulated drifters in Puget Sound, Willapa Bay and Grays Harbor, the record since 2013 (surface water, bottom oxygen, currents, marine heatwaves, spring blooms, the water column), real samples taken by ships from 2013 to 2023, and how far the model is from measurements. A water clicked on the map is what “here” means, and its name is added to a question you are writing. The map follows the answer. Point at or click an underlined phrase to see what it says: a map of the forecast, a river plume, drifters on their way or where samples were taken. The curve under the map is the tide there, and dragging along it moves through time. River mouths are placed by hand and named where fresh water is the subject. The green patches are river plumes in the forecast now: surface water at least 2 psu fresher than the water around it and joined to a river's mouth. Each is put down to the nearest river by water. That is an estimate, as the model does not mark each river's water. The bays and straits are OpenStreetMap's. The divisions of the open sea are ours, at 200 m deep and by coast. Anthropic's Claude, or Google's Gemini when Claude is not available, chooses what to look up and words the answer; “Data used” under it says what it looked up. Background, such as which rivers feed a bay, comes from what it knows in general, and it says so. It can be wrong. Anthropic or Google may read and keep what you type, so leave out anything personal. Not for navigation, spill response or rescue.",
}
