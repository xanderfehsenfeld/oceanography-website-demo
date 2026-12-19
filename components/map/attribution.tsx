import { ELEVATION_SOURCE } from "./deck/terrain"

export const Attribution = () => (
  <div className="flex justify-end">
    <div className="map-surface rounded-tl px-1.5 text-right text-[11px] leading-5 [&_a]:underline [&_a]:underline-offset-2">
      <a href="https://deck.gl" target="_blank">
        deck.gl
      </a>{" "}
      &copy;{" "}
      <a href="https://openmaptiles.org/" target="_blank">
        OpenMapTiles
      </a>{" "}
      &copy;{" "}
      <a href="https://www.openstreetmap.org/copyright" target="_blank">
        OpenStreetMap
      </a>{" "}
      contributors · Terrain:{" "}
      <a href={ELEVATION_SOURCE.attribution.href} target="_blank">
        {ELEVATION_SOURCE.attribution.label}
      </a>
    </div>
  </div>
)
