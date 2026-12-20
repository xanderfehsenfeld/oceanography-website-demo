import { decodeTable } from "./encoding"
import { fetchSurfaceFramesManifest, surfaceFrameMonthUrl } from "./fetchers"
import { expandFrame, loadFrameMonth, monthOfDay } from "./surface-frames"
import type {
  FramesWorkerRequest,
  FramesWorkerResponse,
} from "./surface-frames-worker"
import type { FrameMonth, SurfaceFramesManifest } from "./types"

// Unzipping a month and undoing its deltas takes tens of milliseconds:
// enough to drop frames in the middle of playback, so it runs in a worker
// where there is one (not in tests or very old browsers).
let worker: Worker | null | undefined
let nextId = 1
const waiting = new Map<
  number,
  {
    resolve: (bytes: Uint8Array) => void
    reject: (error: Error) => void
    retry: () => Promise<Uint8Array>
  }
>()

function startWorker(): Worker | null {
  if (typeof Worker === "undefined") return null
  try {
    const w = new Worker(
      new URL("./surface-frames-worker.ts", import.meta.url),
      { type: "module" }
    )
    w.onmessage = (event: MessageEvent<FramesWorkerResponse>) => {
      const entry = waiting.get(event.data.id)
      if (!entry) return
      waiting.delete(event.data.id)
      if ("error" in event.data) entry.reject(new Error(event.data.error))
      else entry.resolve(event.data.bytes)
    }
    w.onerror = () => {
      // The worker itself is broken: finish what was asked on this thread
      worker = null
      for (const [id, entry] of waiting) {
        waiting.delete(id)
        entry.retry().then(entry.resolve, entry.reject)
      }
    }
    return w
  } catch {
    return null
  }
}

export function loadFrameMonthOffThread(
  url: string,
  cells: number,
  delta: boolean
): Promise<Uint8Array> {
  if (worker === undefined) worker = startWorker()
  // A root-relative URL would resolve against the worker script's location
  const absolute =
    typeof location === "undefined" ? url : new URL(url, location.href).href
  const w = worker
  if (!w) return loadFrameMonth(absolute, cells, delta)
  return new Promise((resolve, reject) => {
    const id = nextId++
    waiting.set(id, {
      resolve,
      reject,
      retry: () => loadFrameMonth(absolute, cells, delta),
    })
    w.postMessage({
      id,
      url: absolute,
      cells,
      delta,
    } satisfies FramesWorkerRequest)
  })
}

type LoadMonth = (variable: string, month: FrameMonth) => Promise<Uint8Array>

/** Months kept decoded (4.8 MB each): the one playing and those ahead. */
const MAX_MONTHS = 8
/** Days kept as full-grid fields (2.5 MB each). */
const MAX_FRAMES = 6

/**
 * The playback frames, a day at a time. `frame` answers at once from what
 * is in memory, so an animation loop can ask on every frame and hold while
 * a month is still on its way.
 */
export class SurfaceFrames {
  private months = new Map<string, Uint8Array>()
  private loading = new Set<string>()
  private failed = new Set<string>()
  private frames = new Map<string, Float32Array>()
  private tables = new Map<string, Float32Array>()
  private load: LoadMonth

  constructor(
    readonly manifest: SurfaceFramesManifest,
    load?: LoadMonth
  ) {
    const cells = manifest.shape[0] * manifest.shape[1]
    this.load =
      load ??
      ((variable, month) =>
        loadFrameMonthOffThread(
          surfaceFrameMonthUrl(manifest, variable, month.id),
          cells,
          manifest.delta
        ))
  }

  /** The month file a day is in, if that month has been published. */
  private monthFor(variable: string, day: number): FrameMonth | null {
    const month = monthOfDay(this.manifest.months, day)
    if (!month || this.failed.has(`${variable}/${month.id}`)) return null
    return this.manifest.variables[variable]?.months.includes(month.id)
      ? month
      : null
  }

  /** Whether a day can come from these files at all. */
  has(variable: string, day: number): boolean {
    return this.monthFor(variable, day) !== null
  }

  private request(variable: string, month: FrameMonth): Uint8Array | null {
    const key = `${variable}/${month.id}`
    const bytes = this.months.get(key)
    if (bytes) {
      // re-insert as most recent
      this.months.delete(key)
      this.months.set(key, bytes)
      return bytes
    }
    if (!this.loading.has(key)) {
      this.loading.add(key)
      this.load(variable, month)
        .then(
          (loaded) => {
            this.months.set(key, loaded)
            while (this.months.size > MAX_MONTHS) {
              this.months.delete(this.months.keys().next().value as string)
            }
          },
          // Not there after all: the caller reads whole days instead
          () => this.failed.add(key)
        )
        .finally(() => this.loading.delete(key))
    }
    return null
  }

  /**
   * One day on the full grid: the field (the same array every time, while
   * it stays in use), null while its month is loading (this starts the
   * download), or undefined when there is no file with that day.
   */
  frame(variable: string, day: number): Float32Array | null | undefined {
    const month = this.monthFor(variable, day)
    if (!month) return undefined
    const key = `${variable}/${day}`
    const held = this.frames.get(key)
    if (held) {
      this.frames.delete(key)
      this.frames.set(key, held)
      return held
    }
    const bytes = this.request(variable, month)
    if (!bytes) return null
    const { shape, fullShape } = this.manifest
    const cells = shape[0] * shape[1]
    let table = this.tables.get(variable)
    if (!table) {
      table = decodeTable(this.manifest.variables[variable].encoding)
      this.tables.set(variable, table)
    }
    const offset = (day - month.day) * cells
    const field = expandFrame(
      bytes.subarray(offset, offset + cells),
      shape,
      fullShape,
      table
    )
    this.frames.set(key, field)
    while (this.frames.size > MAX_FRAMES) {
      this.frames.delete(this.frames.keys().next().value as string)
    }
    return field
  }

  /** Start downloading the months that hold days `from`..`to`. */
  prefetch(variable: string, from: number, to: number) {
    const last = this.manifest.dayCount - 1
    for (let day = Math.max(0, from); day <= Math.min(last, to); ) {
      const month = monthOfDay(this.manifest.months, day)
      if (!month) break
      if (this.monthFor(variable, day)) this.request(variable, month)
      day = month.day + month.days
    }
  }
}

let shared: Promise<SurfaceFrames | null> | undefined

/**
 * The published playback frames, or null when there are none (the
 * pipeline step has not run for this data).
 */
export function loadSurfaceFrames(): Promise<SurfaceFrames | null> {
  shared ??= fetchSurfaceFramesManifest().then(
    (manifest) => (manifest ? new SurfaceFrames(manifest) : null),
    () => {
      shared = undefined // a network error: let a later call try again
      return null
    }
  )
  return shared
}
