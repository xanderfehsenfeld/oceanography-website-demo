import {
  forEachRun,
  type RegionGrid,
  type WaterRegion,
} from "../../lib/places/regions"

/** The water a name is told apart by is at least this large, in cells… */
const LEAST_CELLS = 1500
/** …and this many times larger than the water it is next to */
const LARGER = 4

/**
 * The same regions, each with a name of its own: where several waters share
 * one, "Hale Passage near Carr Inlet" and "Hale Passage near Rosario Strait".
 */
export function withOwnNames(grid: RegionGrid): WaterRegion[] {
  const { regions } = grid
  const shared = new Map<string, number>()
  for (const { name } of regions) shared.set(name, (shared.get(name) ?? 0) + 1)
  const runs = regions.map((): [number, number, number][] => [])
  forEachRun(grid, (row, col, end, value) =>
    runs[value - 1].push([row, col, end])
  )
  const sizes = runs.map((own) => own.reduce((n, [, c, e]) => n + e - c, 0))
  const landmarks = regions.flatMap(({ name }, i) =>
    // A bracket would end the assistant's marks for the map
    shared.get(name) === 1 && sizes[i] >= LEAST_CELLS && !name.includes("(")
      ? [{ name, i }]
      : []
  )

  const taken = new Set<string>()
  const names = regions.map(({ name }) => name)
  // The largest has the first choice
  const order = regions
    .map((_, i) => i)
    .filter((i) => shared.get(names[i])! > 1)
    .sort((a, b) => sizes[b] - sizes[a])
  for (const i of order) {
    let [x, y] = [0, 0]
    for (const [row, col, end] of runs[i]) {
      x += ((col + end) / 2) * (end - col)
      y += row * (end - col)
    }
    x /= sizes[i]
    y /= sizes[i]
    const near = landmarks
      .filter((other) => sizes[other.i] >= LARGER * sizes[i])
      .map((other) => ({
        name: `${regions[i].name} near ${other.name}`,
        far: runs[other.i].reduce(
          (least, [row, col, end]) =>
            Math.min(
              least,
              Math.hypot(Math.max(col, Math.min(end, x)) - x, row - y)
            ),
          Infinity
        ),
      }))
      .sort((a, b) => a.far - b.far)
      .find(({ name }) => !taken.has(name))
    if (!near) throw new Error(`Nothing to tell ${regions[i].name} apart by`)
    taken.add(near.name)
    names[i] = near.name
  }
  return regions.map((region, i) => ({ ...region, name: names[i] }))
}
