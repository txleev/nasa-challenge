import { BufferAttribute, BufferGeometry } from 'three'
import { MARS_RADIUS } from './constants'
import { SitePack, type SiteMeta } from './sitePack'

/**
 * Building a terrain mesh from a site pack. Pure and free of the DOM, so it runs in a worker (gridWorker.ts) and the
 * half-second of arithmetic per site does not freeze the flight in.
 */

/** A pack as plain data, so it can be posted to a worker. */
export interface PackData {
  meta: SiteMeta
  heights: Uint16Array
}

export interface GridJob {
  pack: PackData
  segments: number
  /** World units per metre of height (the site's exaggeration over the planet radius). */
  worldPerMetre: number
  /** For a ring: the layer inside it and that layer's edge fade. The ring is shaped to stay under it. */
  inner?: { pack: PackData; fade: number }
}

export interface GridArrays {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  /** Real height in metres per vertex, for the elevation layer. */
  heights: Float32Array
  indices: Uint32Array
  /**
   * The first `openIndexCount` indices are the triangles that can show. The rest lie under the opaque middle of the
   * layer inside, so they can be skipped while that layer is fully opaque. All of them for a layer with nothing inside.
   */
  openIndexCount: number
}

/**
 * How far a ring sits under the layer inside it, as a fraction of that layer's width (world units), where the inner
 * layer is opaque. Inside its fade band the ring eases from its own heights to this.
 */
const RING_SINK = 0.01
const DEG = Math.PI / 180

/**
 * A (segments + 1)^2 grid over the pack's region. Vertices sit on the sphere at their latitude and longitude (as
 * `latLonToVector3`), raised by the exaggerated height; a ring is instead shaped to stay under the layer inside it.
 */
export function buildGridArrays(job: GridJob): GridArrays {
  const { segments, worldPerMetre } = job
  const pack = new SitePack(job.pack.meta, job.pack.heights)
  const { region } = pack.meta
  const inner = job.inner ? { pack: new SitePack(job.inner.pack.meta, job.inner.pack.heights), fade: job.inner.fade } : null
  const shape = inner ? underInner(inner.pack, inner.fade, worldPerMetre, region.latSpanDeg / segments) : null

  const n = segments + 1
  const positions = new Float32Array(n * n * 3)
  const uvs = new Float32Array(n * n * 2)
  const heights = new Float32Array(n * n)
  // Edge distance of each vertex in the inner layer's map (negative outside it), to find the hidden triangles.
  const innerEdge = new Float32Array(n * n).fill(-1)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / segments // west to east
      const v = j / segments // south to north
      const lat = region.lat0 + (v - 0.5) * region.latSpanDeg
      const lon = region.lon0 + (u - 0.5) * region.lonSpanDeg
      const metres = pack.heightAtUv(u, 1 - v)
      const radius = MARS_RADIUS + (shape ? shape(lat, lon, metres) : metres * worldPerMetre)
      const phi = lat * DEG
      const lambda = lon * DEG
      const k = j * n + i
      positions[k * 3] = radius * Math.cos(phi) * Math.cos(lambda)
      positions[k * 3 + 1] = radius * Math.sin(phi)
      positions[k * 3 + 2] = -radius * Math.cos(phi) * Math.sin(lambda)
      uvs[k * 2] = u
      uvs[k * 2 + 1] = v
      heights[k] = metres
      if (inner) innerEdge[k] = edgeIn(inner.pack.meta, lat, lon)
    }
  }

  // Open cells first, hidden ones after, so a draw range can leave the hidden ones out.
  const indices = new Uint32Array(segments * segments * 6)
  const hidden: number[] = []
  let w = 0
  const fade = inner?.fade ?? Infinity
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i
      const b = a + 1
      const c = a + n
      const d = c + 1
      if (Math.min(innerEdge[a], innerEdge[b], innerEdge[c], innerEdge[d]) >= fade) {
        hidden.push(a, b, c, b, d, c)
      } else {
        indices.set([a, b, c, b, d, c], w) // counter-clockwise seen from above, as in the procedural patch
        w += 6
      }
    }
  }
  const openIndexCount = w
  indices.set(hidden, w)

  return { positions, normals: vertexNormals(positions, indices), uvs, heights, indices, openIndexCount }
}

/** Distance from the nearest edge of a map, as a fraction of its width (0 at the edge, 0.5 at the centre, negative outside). */
function edgeIn(meta: SiteMeta, lat: number, lon: number): number {
  const s = meta.region
  const u = (lon - s.lon0) / s.lonSpanDeg + 0.5
  const v = (lat - s.lat0) / s.latSpanDeg + 0.5
  return Math.min(u, 1 - u, v, 1 - v)
}

/**
 * World height above the sphere for a ring vertex. Outside the inner layer it is the ring's own height. Inside, it
 * eases (over the outer quarter of the inner layer's fade band, where that layer is still nearly transparent) to just
 * under the lowest inner ground within a ring cell, so the coarse ring never pokes through the sharper map.
 */
function underInner(inner: SitePack, innerFade: number, worldPerMetre: number, cellDeg: number) {
  const s = inner.meta.region
  const sinkDepth = RING_SINK * s.latSpanDeg * DEG * MARS_RADIUS
  const reach = innerFade / 4
  return (lat: number, lon: number, metres: number): number => {
    const own = metres * worldPerMetre
    const edge = edgeIn(inner.meta, lat, lon)
    if (edge <= 0) return own
    let lowest = Infinity
    const lonCell = cellDeg / Math.max(0.05, Math.cos(lat * DEG))
    for (const dy of [-1, 0, 1]) {
      for (const dx of [-1, 0, 1]) {
        const h = inner.heightAtMetres(lat + dy * cellDeg, lon + dx * lonCell)
        if (h !== null) lowest = Math.min(lowest, h)
      }
    }
    if (lowest === Infinity) return own
    // Deeper once the inner layer is opaque, so nothing of the ring can show through it.
    const target = Math.min(own, lowest * worldPerMetre) - sinkDepth * (1 + 2 * Math.min(1, Math.max(0, (edge - innerFade) / innerFade)))
    const t = Math.min(1, edge / reach)
    const w = t * t * (3 - 2 * t)
    return own + (target - own) * w
  }
}

/** Area-weighted smooth normals, the same as three.js `computeVertexNormals`. */
function vertexNormals(p: Float32Array, indices: Uint32Array): Float32Array {
  const out = new Float32Array(p.length)
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3
    const b = indices[t + 1] * 3
    const c = indices[t + 2] * 3
    // (C - B) x (A - B)
    const cbx = p[c] - p[b], cby = p[c + 1] - p[b + 1], cbz = p[c + 2] - p[b + 2]
    const abx = p[a] - p[b], aby = p[a + 1] - p[b + 1], abz = p[a + 2] - p[b + 2]
    const nx = cby * abz - cbz * aby
    const ny = cbz * abx - cbx * abz
    const nz = cbx * aby - cby * abx
    for (const k of [a, b, c]) {
      out[k] += nx
      out[k + 1] += ny
      out[k + 2] += nz
    }
  }
  for (let k = 0; k < out.length; k += 3) {
    const len = Math.hypot(out[k], out[k + 1], out[k + 2]) || 1
    out[k] /= len
    out[k + 1] /= len
    out[k + 2] /= len
  }
  return out
}

export function geometryFromArrays(arrays: GridArrays): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(arrays.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(arrays.normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(arrays.uvs, 2))
  geometry.setAttribute('aHeight', new BufferAttribute(arrays.heights, 1))
  geometry.setIndex(new BufferAttribute(arrays.indices, 1))
  return geometry
}

/** Builds a grid; in the browser on a worker, elsewhere (tests, no Worker) on this thread. */
export type GridBuilder = (job: GridJob) => Promise<GridArrays>

export const buildOnThisThread: GridBuilder = async (job) => buildGridArrays(job)

/** One shared worker for every grid. Falls back to this thread if the worker cannot start or fails. */
export function workerGridBuilder(): GridBuilder {
  if (typeof Worker === 'undefined') return buildOnThisThread
  let worker: Worker | null = null
  let broken = false
  let next = 0
  const pending = new Map<number, { resolve: (a: GridArrays) => void; job: GridJob }>()
  const failAll = (error: unknown) => {
    console.info('Building terrain on the main thread; the worker failed:', error)
    broken = true
    worker?.terminate()
    worker = null
    for (const { resolve, job } of pending.values()) resolve(buildGridArrays(job))
    pending.clear()
  }
  return (job) => {
    if (broken) return buildOnThisThread(job)
    if (!worker) {
      try {
        worker = new Worker(new URL('./gridWorker.ts', import.meta.url), { type: 'module' })
      } catch (error) {
        failAll(error)
        return buildOnThisThread(job)
      }
      worker.onmessage = (e: MessageEvent<{ id: number; arrays?: GridArrays; error?: string }>) => {
        const entry = pending.get(e.data.id)
        if (!entry) return
        pending.delete(e.data.id)
        entry.resolve(e.data.arrays ?? buildGridArrays(entry.job))
      }
      worker.onerror = (e) => failAll(e.message)
    }
    const id = next++
    return new Promise((resolve) => {
      pending.set(id, { resolve, job })
      worker!.postMessage({ id, job }) // heights are copied, not transferred: the packs keep theirs for height lookups
    })
  }
}
