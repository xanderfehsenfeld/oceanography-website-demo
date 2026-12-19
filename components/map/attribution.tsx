export const Attribution = () => (
  <div className="flex justify-end">
    <div className="bg-white/70 px-1.5 text-right text-[11px] leading-5 text-neutral-700 dark:bg-black/50 dark:text-neutral-300 [&_a]:text-[#0078a8] dark:[&_a]:text-sky-300">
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
      <a
        href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
        target="_blank"
      >
        Mapzen / AWS Terrain Tiles
      </a>
    </div>
  </div>
)
