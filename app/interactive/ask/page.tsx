import { toMetadata } from "@/lib/search/metadata"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import AskExplorer from "./AskExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ask")

export default function Ask() {
  return (
    <ExplorerPage paths={["ask"]} meta={searchMeta}>
      <AskExplorer>
        <h3>Ask the Data</h3>
        <p>
          Ask about any water the LiveOcean model covers. The assistant can look
          up the latest three-day forecast (temperature, salinity, oxygen,
          plankton, nitrate, acidity and tide), simulated drifters in Puget
          Sound, Willapa Bay and Grays Harbor, the record since 2013 (surface
          water, bottom oxygen, currents, marine heatwaves, spring blooms, the
          water column) and how far the model is from measurements. A water
          clicked on the map is what &ldquo;here&rdquo; means.
        </p>
        <p>
          The green patches are river plumes in the forecast now: surface water
          at least 2 psu fresher than the water around it and joined to a
          river&apos;s mouth. Each is put down to the nearest river by water.
          That is an estimate, as the model does not mark each river&apos;s
          water. The bays and straits are OpenStreetMap&apos;s. The divisions of
          the open sea are ours, at 200 m deep and by coast.
        </p>
        <p>
          Google&apos;s Gemini chooses what to look up and words the answer;
          &ldquo;Data used&rdquo; under it says what it looked up. Background,
          such as which rivers feed a bay, comes from what it knows in general,
          and it says so. It can be wrong. Google may read and keep what you
          type, so leave out anything personal. Not for navigation, spill
          response or rescue.
        </p>
      </AskExplorer>
    </ExplorerPage>
  )
}
