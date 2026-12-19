import { buildTile, meshBuffers, TileJob, TileMesh } from "./terrain-pipeline"

/**
 * The terrain worker: one long-lived thread that turns elevation tiles into
 * meshes (see terrain-pipeline.ts), so the map's own thread only uploads the
 * finished buffers. Started by terrain-client.ts.
 */

export type WorkerRequest =
  | { type: "load"; id: number; job: TileJob }
  | { type: "abort"; id: number }

export type WorkerResponse =
  | { type: "done"; id: number; mesh: TileMesh }
  | { type: "error"; id: number; message: string; aborted: boolean }

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void
}

const running = new Map<number, AbortController>()

scope.onmessage = ({ data }) => {
  if (data.type === "abort") {
    running.get(data.id)?.abort()
    return
  }
  const { id, job } = data
  const controller = new AbortController()
  running.set(id, controller)
  buildTile(job, controller.signal)
    .then(
      (mesh) =>
        scope.postMessage({ type: "done", id, mesh }, meshBuffers(mesh)),
      (error: unknown) =>
        scope.postMessage({
          type: "error",
          id,
          message: error instanceof Error ? error.message : String(error),
          aborted: controller.signal.aborted,
        })
    )
    .finally(() => running.delete(id))
}
