import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Surface Currents: Monthly Mean Flow",
  heading: "Surface Currents: the Monthly Mean Flow",
  description:
    "Watch which way the surface water moves, on average, in each month from 2014 to 2024 in the LiveOcean model: out of the Strait of Juan de Fuca, along the Washington and Oregon shelf, and with the Columbia River’s plume.",
  keywords: [
    "currents",
    "surface currents",
    "flow",
    "circulation",
    "particles",
    "speed",
    "velocity",
    "knots",
    "residual circulation",
    "estuarine exchange flow",
    "Columbia River plume",
    "Davidson current",
    "California Current",
    "Strait of Juan de Fuca",
    "Puget Sound",
    "shelf",
    "tides averaged out",
    "hindcast",
    "map",
  ],
  body: "About this visualization Each moving line follows the water at the sea surface. Lines move faster where the current is faster, and their colour shows the speed. They are drawn only to show the pattern of the flow: a line crosses the screen far sooner than water would cross the map. These are monthly averages, not what a boat would feel. In the Salish Sea most of the current at any moment is the tide, which runs one way and then the other, often at more than a metre per second. Averaged over a month the tide nearly cancels. What is left, and what this map shows, is the slow steady part underneath: usually a few centimetres to a few tens of centimetres per second. For the tides themselves, see How Tides Work in Puget Sound . Exploring the map The months play when the page opens. Pause with the button at the bottom of the map, step with the arrows beside it, or drag the strip to choose a month; while playing, the flow changes smoothly from one month to the next, and the line on the strip is the mean surface speed over the whole map. Hover over the water to read the speed and the direction the water is moving towards. You can pan, zoom and tilt the map as usual, and the lines keep flowing while you do. In the card at the top of the map, Typical month shows the average of each calendar month over all eleven years instead of one particular month, and Colour the water by speed adds the speed as a coloured layer under the lines. If your device is set to reduce motion, the lines are replaced with fixed arrows and the months wait for you to press play. The address of the page records what you are looking at, so you can share the link. Things to look for The Strait of Juan de Fuca. At the surface the average flow is out to sea, at every time of year. Rivers make the surface water of the Salish Sea fresher and lighter than the ocean, and it flows out on top while saltier ocean water flows in underneath. This is the estuarine exchange flow ; the same pattern, weaker, runs through Admiralty Inlet and Puget Sound. The Cross-sections page shows the inflow below. The shelf. In summer, winds from the north drive the surface water over the shelf southward, in a band that is fastest some way offshore. In winter the winds turn to blow from the south, and the flow near the coast turns northward (the Davidson Current). Step from January to July to see it reverse. The Columbia River plume. The river’s fresh water leaves the mouth as a fast jet. In winter it turns north and hugs the Washington coast; in summer it is carried offshore and to the south-west. About the data The currents are the top layer of the LiveOcean hindcast run cas7_t0_x4b , monthly means available for download on the Data Access page. The top layer is thin and follows the sea surface: a small fraction of the depth, thicker over the deep ocean than in shallow water. The model’s eastward and northward velocities are averaged from the faces of each grid cell to its centre. The typical months are averages of the monthly velocities, so where the flow reverses from year to year they are weaker than any one year. The lines stop at the model’s coastline, which is blockier than the map’s; narrow channels and river mouths that the model does not resolve have no lines.",
}
