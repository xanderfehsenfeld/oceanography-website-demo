import type { Viewport } from "next"

import { toMetadata } from "@/lib/search/metadata"
import { Measure } from "@/components/settings/measure"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import AskExplorer from "./AskExplorer"
import { searchMeta } from "./search-meta"

// Tab title and SEO come from the same object the search index reads
export const metadata = toMetadata(searchMeta, "/interactive/ask")

// On Android the keyboard makes the page smaller, instead of covering the
// question that is being typed
export const viewport: Viewport = { interactiveWidget: "resizes-content" }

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
          water column), real samples taken by ships from 2013 to 2023, and how
          far the model is from measurements. A water clicked on the map, or by
          its name in an answer, is what &ldquo;here&rdquo; means, until you ask
          about somewhere else. Islands and towns stand for the waters around
          them. The name of a water clicked on the map is added to a question
          you are writing.
        </p>
        <p>
          The map follows the answer. Point at or click an underlined phrase to
          see what it says: a map of the forecast, a river plume, drifters on
          their way or where samples were taken. Where an answer says how many
          drifters ended up in a place, that place shows only those. Asked how
          the model works, it shows the lines of the model&rsquo;s own grid,
          only in the waters you have clicked if there are any, with its layers
          of depth where they are cut from the rest of the sea. The curve under
          the map is the tide there, and dragging along it moves through time.
          River mouths are placed by hand and named where fresh water is the
          subject. A buoy that an answer names is on the map while you point at
          its name, with what it measures. After that a dot stays until your
          next question; click the name or the dot to keep the values in view.
        </p>
        <p>
          Asked what lies below the surface, it can show a cross-section of the
          forecast: the water from the side, on the map and as a chart under it.
          The line is one of a few that we placed along or across each large
          water. Drag its ends to move it. Depths on the map are drawn larger
          than life, and the numbers beside them are the true ones.
        </p>
        <p>
          The green patches are river plumes in the forecast now: surface water
          at least 2 psu fresher than the water around it and joined to a
          river&apos;s mouth. Each is put down to the nearest river by water.
          That is an estimate, as the model does not mark each river&apos;s
          water. The bays and straits are OpenStreetMap&apos;s. The divisions of
          the open sea are ours, at <Measure of={200} unit="m" /> deep and by
          coast.
        </p>
        <p>
          Anthropic&apos;s Claude, or Google&apos;s Gemini for simple questions
          and when Claude is not available, chooses what to look up and words
          the answer; &ldquo;Data used&rdquo; under it says what it looked up.
          Background, such as which rivers feed a bay, comes from what it knows
          in general, and it says so. How the model works something out comes
          from notes that Claude made by reading LiveOcean&apos;s code;
          &ldquo;In the code&rdquo; links to the lines they rest on. It can be
          wrong. Anthropic, Google or both may read and keep what you type, so
          leave out anything personal. Not for navigation, spill response or
          rescue.
        </p>
      </AskExplorer>
    </ExplorerPage>
  )
}
