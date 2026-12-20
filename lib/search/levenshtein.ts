/**
 * Edit distance between two words, counting two swapped neighbouring letters
 * ("hypoxai") as one edit, the commonest slip on a keyboard. Gives up once
 * the distance passes `max` and returns `max + 1`.
 *
 * Used for snippet marking, spelling suggestions and swapped letters;
 * ordinary typo matching is Orama's.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > max) return max + 1

  let beforePrevious: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)

  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + cost
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, beforePrevious[j - 2] + 1)
      }
      current.push(value)
      if (value < best) best = value
    }
    if (best > max) return max + 1
    beforePrevious = previous
    previous = current
  }

  return Math.min(previous[b.length], max + 1)
}

/**
 * How many edits a word may be from the query word and still match
 * (requirement 2.1): one, or two for words of eight letters or more. Words
 * of one or two letters must match as typed, or everything would.
 */
export function toleranceFor(word: string): number {
  if (word.length <= 2) return 0
  return word.length >= 8 ? 2 : 1
}
