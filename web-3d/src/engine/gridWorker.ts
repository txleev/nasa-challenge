/// <reference lib="webworker" />
import { buildGridArrays, type GridJob } from './gridBuild'

/** Builds terrain grids off the main thread (see `workerGridBuilder`). The result's buffers are transferred back. */
self.onmessage = (e: MessageEvent<{ id: number; job: GridJob }>) => {
  const { id, job } = e.data
  try {
    const arrays = buildGridArrays(job)
    const buffers = [arrays.positions, arrays.normals, arrays.uvs, arrays.heights, arrays.indices].map((a) => a.buffer as ArrayBuffer)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, arrays }, buffers)
  } catch (error) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
