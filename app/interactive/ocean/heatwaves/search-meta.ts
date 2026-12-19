import type { PageSearchMeta } from "@/lib/search/types"

export const searchMeta: PageSearchMeta = {
  title: "Marine Heatwaves: SST Anomalies",
  heading: "Marine Heatwaves: Sea Surface Temperature Anomalies",
  description:
    "Explore eleven years of monthly sea surface temperature from the LiveOcean model, 2014–2024, compared with what is normal for each month, including the “Blob” marine heatwave of 2014–2016.",
  keywords: [
    "marine heatwave",
    "the Blob",
    "sea surface temperature",
    "SST",
    "anomaly",
    "climatology",
    "warm water",
    "unusually warm ocean",
    "hindcast",
    "download CSV",
    "map",
  ],
  body: "A temperature anomaly is the difference between the temperature in one month and the usual temperature for that month. Here, “usual” is the average of all eleven years of the same month (all eleven Januaries, for example), a monthly climatology. Red areas were warmer than usual and blue areas cooler. The map opens on February 2015, when the Blob had spread a band of water more than 2 °C warmer than normal across the coastal ocean. Exploring the map: use the slider, the arrow buttons or the play button below the map to move through the months. Hover over the water to read the temperature at that spot, what is normal for that month, and the anomaly; the marker on the colour bar shows where that value falls. Switch between Anomaly and Temperature to see the departures from normal or the actual temperatures. You can pan and zoom the map as usual. Investigating places and times: click the water to drop a numbered pin (up to three), and drag a pin to move it. The chart compares the pins with the average over an area you choose: the whole map, the open ocean, the shelf, the Columbia River plume, the Strait of Juan de Fuca, Puget Sound or the Strait of Georgia. The areas are simple boxes, outlined on the map, so they are approximate. Click the chart to jump to a month, or use the arrow keys after clicking it. Use Download CSV to take the numbers into a spreadsheet. The grid of coloured squares shows every month at once, one row per year, for the area or for a pin. Long runs of red show a heatwave that lasted for months; a column of the same colour in every row would show a season that is always unusual. Questions to explore: When did the Blob reach the coast, and when did it reach Puget Sound? Are the inland waters of the Salish Sea as affected as the open ocean? Do the shelf and the Columbia River plume follow the open ocean, or are they driven by something else, such as summer upwelling or river flow? Were there other warm or cold spells after 2016? About the data: these are monthly averages of the surface layer from the LiveOcean hindcast run cas7_t0_x4b, available for download on the Data Access page. They were reduced for the web by stepping temperatures in 0.04 °C (anomalies) and 0.11 °C (normals), and cropped to the area this map can show. Model output has biases; see the Data Access page for known issues.",
}
