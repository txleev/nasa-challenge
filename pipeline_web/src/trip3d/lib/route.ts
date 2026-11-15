import { doseRateUsvPerHour } from './radiation'
import { gridAt, siteElevation, siteSkyView, siteSlope, type Site } from './terrain'

/**
 * Least-cost walking route between two points on the real terrain.
 *
 * Cost per km follows backend/pipeline/costmap.py: 1 + 2·(slope / soft limit)², and ground
 * steeper than the no-go slope is blocked. (The backend also adds a roughness term; the site
 * pack has no roughness layer, so it is left out here.) A* on an 8-connected lattice laid over
 * the two points, sampled from the finest DEM available at each spot.
 */
export interface XY {
  x: number
  y: number
}

/** Suited walking pace on flat, easy ground — a planning assumption, slowed by the cost model. */
export const BASE_PACE_KMH = 2

export interface ProfileSample {
  /** km along the route */
  d: number
  /** elevation, m */
  h: number
  /** terrain slope, degrees */
  s: number
}

export interface RouteMetrics {
  distanceKm: number
  surfaceKm: number
  climbM: number
  descentM: number
  startElevM: number
  endElevM: number
  maxSlope: number
  meanSlope: number
  /** Share of the distance over the soft walking limit. */
  overSoftShare: number
  oneWayHours: number
  roundTripHours: number
  /** Round-trip GCR dose, µSv (sky-view shielding along the route). */
  roundTripDoseUsv: number
  evaMaxHours: number
  /** Hours left at the destination within one EVA, negative if the round trip alone is too long. */
  spareHours: number
  latticeM: number
  sources: string[]
  profile: ProfileSample[]
}

export type RouteResult = { ok: true; points: XY[]; metrics: RouteMetrics } | { ok: false; reason: string }

const MAX_NODES = 320_000

export function planRoute(site: Site, a: XY, b: XY, paceKmh = BASE_PACE_KMH): RouteResult {
  const { maxWalkSlopeDeg: soft, noGoSlopeDeg: nogo, evaMaxHours } = site.meta.suit
  const cost = (s: number) => (s > nogo || !Number.isFinite(s) ? Infinity : 1 + 2 * (s / soft) ** 2)

  // Lattice over both points plus a margin, inside the data.
  const w = site.wide
  const dist = Math.hypot(b.x - a.x, b.y - a.y)
  if (dist < 0.01) return { ok: false, reason: 'Start and destination are the same spot.' }
  const margin = Math.max(0.6, dist * 0.3)
  const x0 = Math.max(w.x0, Math.min(a.x, b.x) - margin)
  const y0 = Math.max(w.y0, Math.min(a.y, b.y) - margin)
  const x1 = Math.min(w.x0 + w.width, Math.max(a.x, b.x) + margin)
  const y1 = Math.min(w.y0 + w.height, Math.max(a.y, b.y) + margin)
  const finest = Math.min(gridAt(site, a.x, a.y).cell, gridAt(site, b.x, b.y).cell)
  const cell = Math.max(finest, Math.sqrt(((x1 - x0) * (y1 - y0)) / MAX_NODES))
  const nx = Math.floor((x1 - x0) / cell) + 1
  const ny = Math.floor((y1 - y0) / cell) + 1
  const n = nx * ny

  const c = new Float32Array(n)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) c[j * nx + i] = cost(siteSlope(site, x0 + i * cell, y0 + j * cell))

  const nodeOf = (p: XY) => {
    const i0 = Math.round((p.x - x0) / cell)
    const j0 = Math.round((p.y - y0) / cell)
    // nearest passable node within ~10 cells
    for (let r = 0; r <= 10; r++) {
      let best = -1
      let bestD = Infinity
      for (let j = j0 - r; j <= j0 + r; j++) {
        for (let i = i0 - r; i <= i0 + r; i++) {
          if (i < 0 || j < 0 || i >= nx || j >= ny || Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r) continue
          const k = j * nx + i
          const d = (i - i0) ** 2 + (j - j0) ** 2
          if (Number.isFinite(c[k]) && d < bestD) {
            best = k
            bestD = d
          }
        }
      }
      if (best >= 0) return best
    }
    return -1
  }
  const s0 = nodeOf(a)
  const s1 = nodeOf(b)
  if (s0 < 0) return { ok: false, reason: 'The start point is on ground steeper than the no-go limit.' }
  if (s1 < 0) return { ok: false, reason: 'The destination is on ground steeper than the no-go limit.' }

  // A* (heuristic: straight-line distance × the minimum cost of 1 — admissible)
  const g = new Float64Array(n).fill(Infinity)
  const from = new Int32Array(n).fill(-1)
  const closed = new Uint8Array(n)
  const heap = new MinHeap(n)
  const ti = s1 % nx
  const tj = (s1 / nx) | 0
  const h = (k: number) => Math.hypot((k % nx) - ti, ((k / nx) | 0) - tj) * cell
  g[s0] = 0
  heap.push(s0, h(s0))
  const DI = [1, -1, 0, 0, 1, 1, -1, -1]
  const DJ = [0, 0, 1, -1, 1, -1, 1, -1]
  while (heap.size) {
    const k = heap.pop()
    if (k === s1) break
    if (closed[k]) continue
    closed[k] = 1
    const i = k % nx
    const j = (k / nx) | 0
    for (let d = 0; d < 8; d++) {
      const ii = i + DI[d]
      const jj = j + DJ[d]
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue
      const q = jj * nx + ii
      if (closed[q] || !Number.isFinite(c[q])) continue
      const ng = g[k] + (d < 4 ? cell : cell * Math.SQRT2) * (c[k] + c[q]) * 0.5
      if (ng < g[q]) {
        g[q] = ng
        from[q] = k
        heap.push(q, ng + h(q))
      }
    }
  }
  if (!Number.isFinite(g[s1])) return { ok: false, reason: 'No walkable route: every way through crosses slopes over the no-go limit.' }

  let pts: XY[] = []
  for (let k = s1; k >= 0; k = from[k]) pts.push({ x: x0 + (k % nx) * cell, y: y0 + ((k / nx) | 0) * cell })
  pts.reverse()
  pts[0] = { ...a }
  pts[pts.length - 1] = { ...b }
  pts = chaikin(pts, 2)

  return { ok: true, points: pts, metrics: measure(site, pts, cost, cell, evaMaxHours, soft, paceKmh) }
}

/** Corner-cutting smoothing; endpoints are kept. */
function chaikin(p: XY[], iterations: number): XY[] {
  let out = p
  for (let it = 0; it < iterations; it++) {
    if (out.length < 3) return out
    const next: XY[] = [out[0]]
    for (let i = 0; i < out.length - 1; i++) {
      const A = out[i]
      const B = out[i + 1]
      next.push({ x: 0.75 * A.x + 0.25 * B.x, y: 0.75 * A.y + 0.25 * B.y }, { x: 0.25 * A.x + 0.75 * B.x, y: 0.25 * A.y + 0.75 * B.y })
    }
    next.push(out[out.length - 1])
    out = next
  }
  return out
}

/** Metrics along a given path (e.g. a real rover traverse or a straight leg); slopes over the no-go limit are not blocked, only counted. */
export function measurePath(site: Site, pts: XY[], paceKmh = BASE_PACE_KMH): RouteMetrics {
  const { maxWalkSlopeDeg: soft, evaMaxHours } = site.meta.suit
  return measure(site, pts, (s) => 1 + 2 * (Math.min(s, 60) / soft) ** 2, site.core.cell, evaMaxHours, soft, paceKmh)
}

function measure(site: Site, pts: XY[], cost: (s: number) => number, cell: number, evaMaxHours: number, soft: number, paceKmh = BASE_PACE_KMH): RouteMetrics {
  const step = Math.min(cell, 0.025)
  let d = 0
  let surface = 0
  let climb = 0
  let descent = 0
  let maxSlope = 0
  let slopeSum = 0
  let overSoft = 0
  let hours = 0
  let dose = 0
  const sources = new Set<string>()
  const raw: ProfileSample[] = []
  let prevH = siteElevation(site, pts[0].x, pts[0].y)
  raw.push({ d: 0, h: prevH, s: siteSlope(site, pts[0].x, pts[0].y) })
  for (let i = 0; i < pts.length - 1; i++) {
    const A = pts[i]
    const B = pts[i + 1]
    const len = Math.hypot(B.x - A.x, B.y - A.y)
    const parts = Math.max(1, Math.ceil(len / step))
    for (let k = 1; k <= parts; k++) {
      const t = k / parts
      const x = A.x + (B.x - A.x) * t
      const y = A.y + (B.y - A.y) * t
      const ds = len / parts
      const hgt = siteElevation(site, x, y)
      const s = siteSlope(site, x, y)
      const dh = hgt - prevH
      if (dh > 0) climb += dh
      else descent -= dh
      prevH = hgt
      d += ds
      surface += Math.hypot(ds, dh / 1000)
      maxSlope = Math.max(maxSlope, s)
      slopeSum += s * ds
      if (s > soft) overSoft += ds
      const segH = (ds * Math.min(cost(s), 50)) / paceKmh
      hours += segH
      dose += doseRateUsvPerHour(siteSkyView(site, x, y)) * segH
      sources.add(gridAt(site, x, y).source)
      raw.push({ d, h: hgt, s })
    }
  }
  const every = Math.max(1, Math.floor(raw.length / 240))
  const profile = raw.filter((_, i) => i % every === 0 || i === raw.length - 1)
  const roundTrip = hours * 2
  return {
    distanceKm: d,
    surfaceKm: surface,
    climbM: climb,
    descentM: descent,
    startElevM: raw[0].h,
    endElevM: raw[raw.length - 1].h,
    maxSlope,
    meanSlope: slopeSum / Math.max(d, 1e-9),
    overSoftShare: overSoft / Math.max(d, 1e-9),
    oneWayHours: hours,
    roundTripHours: roundTrip,
    roundTripDoseUsv: dose * 2,
    evaMaxHours,
    spareHours: evaMaxHours - roundTrip,
    latticeM: cell * 1000,
    sources: [...sources],
    profile,
  }
}

class MinHeap {
  private idx: Int32Array
  private key: Float64Array
  size = 0
  constructor(cap: number) {
    this.idx = new Int32Array(cap)
    this.key = new Float64Array(cap)
  }
  private grow() {
    const idx = new Int32Array(this.idx.length * 2)
    const key = new Float64Array(this.key.length * 2)
    idx.set(this.idx)
    key.set(this.key)
    this.idx = idx
    this.key = key
  }
  push(v: number, k: number) {
    if (this.size === this.idx.length) this.grow()
    let i = this.size++
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.key[p] <= k) break
      this.idx[i] = this.idx[p]
      this.key[i] = this.key[p]
      i = p
    }
    this.idx[i] = v
    this.key[i] = k
  }
  pop(): number {
    const top = this.idx[0]
    const v = this.idx[--this.size]
    const k = this.key[this.size]
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= this.size) break
      if (c + 1 < this.size && this.key[c + 1] < this.key[c]) c++
      if (this.key[c] >= k) break
      this.idx[i] = this.idx[c]
      this.key[i] = this.key[c]
      i = c
    }
    this.idx[i] = v
    this.key[i] = k
    return top
  }
}
