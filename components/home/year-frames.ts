/**
 * The scroll-driven year: which pictures it is made of and where it is in
 * them. The dates are those of YEAR_CHAPTERS in scripts/home-media/recipes.ts.
 */
export interface Frame {
  src: string
  /** Days since 1970, UTC */
  day: number
}

/** The first and last date of a chapter, spread over its pictures */
export function chapterFrames(id: string, dates: string[]): Frame[] {
  return dates.map((date, i) => ({
    src: `/home/year/${id}-${i}.webp`,
    // A month stands for its middle
    day: Date.parse(date.length === 7 ? `${date}-15` : date) / 86_400_000,
  }))
}

/**
 * Where the reader is, in pictures: 0 is the first, 1.5 is halfway between
 * the second and the third. `boxes` are the chapters' places on the screen
 * and `middle` is the line they pass. Each chapter goes through its own
 * pictures; the fade to the next chapter's lies across the edge.
 */
export function framePosition(
  boxes: { top: number; height: number }[],
  counts: number[],
  middle: number
): number {
  const total = counts.reduce((a, b) => a + b, 0)
  let first = 0
  for (const [i, { top, height }] of boxes.entries()) {
    const isLast = i === boxes.length - 1
    if (middle < top + height || isLast) {
      const progress = Math.min(1, Math.max(0, (middle - top) / height))
      return Math.min(
        total - 1,
        Math.max(0, first + progress * counts[i] - 0.5)
      )
    }
    first += counts[i]
  }
  return 0
}

export function dayLabel(frames: Frame[], position: number): string {
  const i = Math.min(frames.length - 1, Math.floor(position))
  const next = frames[Math.min(frames.length - 1, i + 1)]
  const day = frames[i].day + (next.day - frames[i].day) * (position - i)
  return new Date(day * 86_400_000).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
  })
}
