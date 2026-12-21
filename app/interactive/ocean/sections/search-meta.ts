import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Cross-sections: Water Column",
  heading: "Cross-sections: A Slice Through the Water",
  description:
    "Cut the water along a line and look at it from the side: temperature, salinity and oxygen from the surface to the sea floor, month by month from 2014 to 2024 in the LiveOcean model, along Puget Sound, Hood Canal and the Washington shelf.",
  keywords: [
    "cross-section",
    "transect",
    "water column",
    "depth profile",
    "thalweg",
    "stratification",
    "estuarine exchange flow",
    "two-layer flow",
    "temperature",
    "salinity",
    "dissolved oxygen",
    "Strait of Juan de Fuca",
    "Admiralty Inlet",
    "Main Basin",
    "South Sound",
    "Hood Canal",
    "Washington shelf",
    "sill",
    "hindcast",
  ],
  body: "About this visualization A map shows the sea from above. This page shows it from the side. The picture under the map is a slice through the water along the orange line: distance along the line runs left to right, depth runs downward, and the brown shape is the sea floor. The ocean end of each line is on the left. The colours are the monthly average temperature, salinity or dissolved oxygen in the model. Exploring the section Choose a line from the list on the map, or click one of the lines. The months play when the page opens: pause with the button at the bottom of the map, step with the arrows beside it, or drag the strip, whose line is the average over the whole section. Hover over the section to read the value, the depth and the distance along the line; a marker on the map shows where that is. It works the other way too: move along the orange line on the map and the matching column lights up in the section. In the row above the section, choose temperature, salinity or oxygen. Average shows the same calendar month averaged over all eleven years, and Difference shows how the chosen month departed from that average (red is more than usual, blue is less). On the shelf line, where a shallow shelf sits next to very deep water, the depth axis is stretched to give the top of the water column more room. The address of the page records what you are looking at, so you can share the link. Deep water in, surface water out With Flow toward the ocean ticked, water that is moving toward the ocean, averaged over the month, is outlined and crossed with thin diagonal lines; water without them is moving the other way, or barely moving (less than 1 cm/s). In the Strait of Juan de Fuca and Puget Sound the pattern is usually two layers: fresher water flowing out on top, saltier ocean water flowing in underneath. This is the estuarine exchange flow , and it carries many times more water than all the rivers combined. Look at salinity along the first line: it rises with depth everywhere, and from the South Sound toward the ocean. Watch how the layers squeeze over the shallow sill at Admiralty Inlet, where strong tides mix them, and spread out again in the deep Main Basin off Seattle. Things to look for In Hood Canal , choose oxygen and a late-summer month. Deep water toward the head of the canal, around Hoodsport and Lynch Cove, is slow to be replaced and loses its oxygen through the summer, while the water near the surface stays rich in it. On the shelf , compare January with July or August. In summer, winds from the north push surface water offshore, and cold, salty, low-oxygen water from the continental slope is drawn up onto the shelf along the bottom; in winter the shelf is filled with fresher, well-mixed water, and the Columbia River’s plume shows as a thin fresh layer at the surface. Try Difference with temperature in early 2015 to see how deep the warm “Blob” reached. About the data These are the monthly averages of the LiveOcean hindcast run cas7_t0_x4b , available for download on the Data Access page, read at the model grid cell nearest each point, about every kilometre along the line. The first two lines follow the deepest water of the model’s own sea floor. The model divides the water at every point into 30 layers that follow the sea floor, thin near the surface and thicker below, so the layers are a few centimetres thick in shallow water and tens of metres thick in the deep ocean. The section is drawn from those layers as they are, shading smoothly between the centres of neighbouring layers and stations. Oxygen is converted from the model’s mmol/m³ to mg/L (1 mmol of O₂ is 32 mg). Read the picture with care. In this model run, bottom oxygen is sometimes biased low, particularly inside the Salish Sea, so the deep water here is likely lower in oxygen than the real ocean; the seasonal and year-to-year changes are the useful part. The flow is the monthly average of the current at the line itself, measured along the line’s direction and smoothed over about 5 km. Tides, which are far stronger, average out of it, and it says nothing about water to either side of the line, so it shows the direction of the exchange flow but not how much water it carries. On the shelf line the flow shown is toward or away from the coast; the stronger currents there run along the coast, across the line.",
}
