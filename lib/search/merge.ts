import type { SearchHit } from "./engine"

/**
 * Brings refined (hybrid) results into a list the visitor is already looking
 * at, without moving what is under the cursor (requirement 3.4).
 *
 * `selectedId` is the result the visitor has moved to with the arrow keys or
 * the pointer, or null when they have not touched the list. Untouched, the
 * refined order simply replaces the old one. Otherwise everything down to and
 * including the selected result stays where it is, and the refined results
 * follow below it in their own order (which already puts exact title matches
 * first).
 */
export function mergeResults(
  current: SearchHit[],
  incoming: SearchHit[],
  selectedId: string | null,
  limit = Math.max(current.length, incoming.length)
): SearchHit[] {
  const selectedIndex = selectedId
    ? current.findIndex((hit) => hit.id === selectedId)
    : -1
  if (selectedIndex === -1) return incoming.slice(0, limit)

  const refined = new Map(incoming.map((hit) => [hit.id, hit]))
  // Kept in place, but with the refined copy's details where there is one
  const kept = current
    .slice(0, selectedIndex + 1)
    .map((hit) => refined.get(hit.id) ?? hit)
  const keptIds = new Set(kept.map((hit) => hit.id))

  return [...kept, ...incoming.filter((hit) => !keptIds.has(hit.id))].slice(
    0,
    limit
  )
}
