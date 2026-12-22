/**
 * Runs `work` when the browser has nothing else to do (or after `timeout`
 * ms at the latest), so it never holds up a frame. Returns a function that
 * cancels it.
 */
export function whenIdle(work: () => void, timeout = 150): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(work, { timeout })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(work, 0)
  return () => window.clearTimeout(id)
}

/** A promise of the browser's next idle moment: `await` it to stop hogging a frame */
export const idle = (timeout?: number) =>
  new Promise<void>((resolve) => {
    whenIdle(resolve, timeout)
  })
