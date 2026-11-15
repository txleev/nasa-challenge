import { MARS_RADIUS_KM } from './constants'
import type { GroundPoint, LatLon } from './mapTools'

/**
 * Route planning over real terrain. Each leg between two waypoints is the quickest path on a height grid around them
 * (A* on travel time, 8 neighbours), where any step steeper than the travel mode allows is impassable; the grid path
 * is then straightened wherever a straight line is just as quick and still passable. Pure maths, unit-tested.
 *
 * Speeds and limits are estimates for a prototype, stated in TRAVEL_MODES; nothing here is a mission planning tool.
 */

const DEG = Math.PI / 180
const METRES_PER_DEG = DEG * MARS_RADIUS_KM * 1000
/** Grid cells along the longer side of a leg's search box. */
const GRID_CELLS = 220
/** The search box reaches this far beyond the two waypoints (as a share of their separation), so detours fit. */
const BOX_MARGIN = 0.6

export type TravelMode = 'foot' | 'rover' | 'perseverance'

export interface TravelModeSpec {
  label: string
  /** Speed on a slope `s` (rise over run, positive uphill), km/h. */
  speedKmh(s: number): number
  topSpeedKmh: number
  maxSlopeDeg: number
  /** Moving time in one sol, used to turn hours into sols. */
  hoursPerSol: number
  /** What the numbers assume, shown beside the result. */
  assumption: string
}

const slopeDeg = (s: number) => Math.atan(Math.abs(s)) / DEG

export const TRAVEL_MODES: Record<TravelMode, TravelModeSpec> = {
  foot: {
    label: 'Astronaut on foot',
    // Tobler's hiking function (fastest on a gentle descent), slowed to 60% for a pressure suit.
    speedKmh: (s) => 3.6 * Math.exp(-3.5 * Math.abs(s + 0.05)),
    topSpeedKmh: 3.6,
    maxSlopeDeg: 30,
    hoursPerSol: 8,
    assumption: "Hiking speed (Tobler's rule) slowed to 60% for a suit; slopes up to 30°; 8 hours on the move per sol.",
  },
  rover: {
    label: 'Crewed rover',
    speedKmh: (s) => 12 * (1 - 0.7 * Math.min(1, slopeDeg(s) / 20)),
    topSpeedKmh: 12,
    maxSlopeDeg: 25,
    hoursPerSol: 10,
    assumption: '12 km/h on the flat, slower on slopes; slopes up to 25°; 10 hours of driving per sol.',
  },
  perseverance: {
    label: 'Perseverance-style rover',
    speedKmh: (s) => 0.12 * (1 - 0.5 * Math.min(1, slopeDeg(s) / 30)),
    topSpeedKmh: 0.12,
    maxSlopeDeg: 30,
    hoursPerSol: 4,
    assumption: 'About 120 m an hour, as autonomous driving goes; slopes up to 30°; 4 hours of driving per sol.',
  },
}

export interface RouteLeg {
  /** Points along the leg with their real heights, close enough together to follow the relief. */
  points: GroundPoint[]
  metres: number
  ascent: number
  descent: number
  seconds: number
  maxSlopeDeg: number
  /** No passable route was found: the leg is a straight line and its numbers ignore the slope limit. */
  blocked: boolean
}

export interface RoutePlan {
  legs: RouteLeg[]
  metres: number
  ascent: number
  descent: number
  seconds: number
  maxSlopeDeg: number
  blocked: boolean
}

type MetresAt = (lat: number, lon: number) => number | null

export function planRoute(waypoints: LatLon[], metresAt: MetresAt, mode: TravelMode): RoutePlan {
  const legs: RouteLeg[] = []
  for (let i = 1; i < waypoints.length; i++) legs.push(planLeg(waypoints[i - 1], waypoints[i], metresAt, TRAVEL_MODES[mode]))
  return combineLegs(legs)
}

/** One leg on its own, for callers that keep legs they already planned. */
export function planSingleLeg(a: LatLon, b: LatLon, metresAt: MetresAt, mode: TravelMode): RouteLeg {
  return planLeg(a, b, metresAt, TRAVEL_MODES[mode])
}

/** Totals over legs. */
export function combineLegs(legs: RouteLeg[]): RoutePlan {
  return {
    legs,
    metres: sum(legs, 'metres'),
    ascent: sum(legs, 'ascent'),
    descent: sum(legs, 'descent'),
    seconds: sum(legs, 'seconds'),
    maxSlopeDeg: legs.reduce((m, l) => Math.max(m, l.maxSlopeDeg), 0),
    blocked: legs.some((l) => l.blocked),
  }
}

const sum = (legs: RouteLeg[], key: 'metres' | 'ascent' | 'descent' | 'seconds') => legs.reduce((s, l) => s + l[key], 0)

/** "45 min", "3 h 20 min", or with a sol count once the moving time passes one sol of travel. */
export function formatDuration(seconds: number, hoursPerSol: number): string {
  const minutesTotal = Math.max(1, Math.round(seconds / 60))
  if (minutesTotal < 60) return `${minutesTotal} min`
  const hours = Math.floor(minutesTotal / 60)
  const minutes = minutesTotal % 60
  const time = hours < 10 && minutes > 0 ? `${hours} h ${minutes} min` : `${Math.round(minutesTotal / 60)} h`
  if (seconds / 3600 < hoursPerSol) return time
  const sols = Math.ceil(seconds / 3600 / hoursPerSol)
  return `${time} (about ${sols} sols)`
}

// ---- one leg ------------------------------------------------------------------------------------------------------

interface Grid {
  lat0: number
  lon0: number
  dLat: number
  dLon: number
  cols: number
  rows: number
  metres: Float32Array
}

function buildGrid(a: LatLon, b: LatLon, metresAt: MetresAt): Grid {
  const midLat = (a.lat + b.lat) / 2
  const midLon = (a.lon + b.lon) / 2
  const cosLat = Math.max(0.05, Math.cos(midLat * DEG))
  // Square in ground distance: half the separation, widened by the margin on every side.
  const sepDeg = Math.max(Math.abs(b.lat - a.lat), Math.abs(b.lon - a.lon) * cosLat, 1e-4)
  const halfLat = (sepDeg / 2) * (1 + 2 * BOX_MARGIN)
  const halfLon = halfLat / cosLat
  const cols = GRID_CELLS
  const rows = GRID_CELLS
  const grid: Grid = {
    lat0: midLat - halfLat,
    lon0: midLon - halfLon,
    dLat: (2 * halfLat) / (rows - 1),
    dLon: (2 * halfLon) / (cols - 1),
    cols,
    rows,
    metres: new Float32Array(cols * rows),
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const h = metresAt(grid.lat0 + r * grid.dLat, grid.lon0 + c * grid.dLon)
      grid.metres[r * cols + c] = h === null || !Number.isFinite(h) ? Number.NaN : h
    }
  }
  return grid
}

/** Time in seconds to go between two points of known height, or Infinity if too steep. */
function stepSeconds(dNorthM: number, dEastM: number, dh: number, mode: TravelModeSpec): number {
  const flat = Math.hypot(dNorthM, dEastM)
  if (flat === 0) return 0
  const s = dh / flat
  if (slopeDeg(s) > mode.maxSlopeDeg) return Infinity
  return (Math.hypot(flat, dh) / 1000 / mode.speedKmh(s)) * 3600
}

const NEIGHBOURS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
] as const

/** A* over the grid on travel time. Returns the cell indices from start to goal, or null. */
function searchGrid(grid: Grid, start: number, goal: number, mode: TravelModeSpec): number[] | null {
  const { cols, rows, metres } = grid
  const n = cols * rows
  const best = new Float64Array(n).fill(Infinity)
  const from = new Int32Array(n).fill(-1)
  const closed = new Uint8Array(n)
  const heap = new MinHeap()
  const mPerLat = grid.dLat * METRES_PER_DEG
  const goalR = Math.floor(goal / cols)
  const goalC = goal % cols
  const cosAt = (r: number) => Math.max(0.05, Math.cos((grid.lat0 + r * grid.dLat) * DEG))
  const heuristic = (i: number) => {
    const r = Math.floor(i / cols)
    const c = i % cols
    const metresAway = Math.hypot((goalR - r) * mPerLat, (goalC - c) * grid.dLon * METRES_PER_DEG * cosAt(r))
    return (metresAway / 1000 / mode.topSpeedKmh) * 3600
  }
  best[start] = 0
  heap.push(heuristic(start), start)
  while (heap.size > 0) {
    const i = heap.pop()
    if (closed[i]) continue
    if (i === goal) break
    closed[i] = 1
    const r = Math.floor(i / cols)
    const c = i % cols
    const mPerLon = grid.dLon * METRES_PER_DEG * cosAt(r)
    for (const [dr, dc] of NEIGHBOURS) {
      const nr = r + dr
      const nc = c + dc
      if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue
      const j = nr * cols + nc
      if (closed[j] || Number.isNaN(metres[j])) continue
      const t = stepSeconds(dr * mPerLat, dc * mPerLon, metres[j] - metres[i], mode)
      if (!Number.isFinite(t)) continue
      const g = best[i] + t
      if (g < best[j]) {
        best[j] = g
        from[j] = i
        heap.push(g + heuristic(j), j)
      }
    }
  }
  if (!Number.isFinite(best[goal])) return null
  const path: number[] = []
  for (let i = goal; i !== -1; i = from[i]) path.push(i)
  return path.reverse()
}

/** Points every `stepDeg` along a straight line, with heights; null if any height is unknown. */
function sampleLine(a: LatLon, b: LatLon, stepDeg: number, metresAt: MetresAt): GroundPoint[] | null {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(b.lat - a.lat), Math.abs(b.lon - a.lon)) / stepDeg))
  const out: GroundPoint[] = []
  for (let k = 0; k <= n; k++) {
    const lat = a.lat + ((b.lat - a.lat) * k) / n
    const lon = a.lon + ((b.lon - a.lon) * k) / n
    const h = metresAt(lat, lon)
    if (h === null || !Number.isFinite(h)) return null
    out.push({ lat, lon, metres: h })
  }
  return out
}

function measure(points: GroundPoint[], mode: TravelModeSpec, ignoreLimit = false) {
  let metres = 0
  let ascent = 0
  let descent = 0
  let seconds = 0
  let maxSlope = 0
  for (let k = 1; k < points.length; k++) {
    const p = points[k - 1]
    const q = points[k]
    const dN = (q.lat - p.lat) * METRES_PER_DEG
    const dE = (q.lon - p.lon) * METRES_PER_DEG * Math.cos(((p.lat + q.lat) / 2) * DEG)
    const flat = Math.hypot(dN, dE)
    const dh = q.metres - p.metres
    metres += Math.hypot(flat, dh)
    if (dh > 0) ascent += dh
    else descent -= dh
    if (flat > 0) {
      const s = dh / flat
      maxSlope = Math.max(maxSlope, slopeDeg(s))
      const t = stepSeconds(dN, dE, dh, mode)
      seconds += Number.isFinite(t) || !ignoreLimit ? t : (Math.hypot(flat, dh) / 1000 / mode.speedKmh(s)) * 3600
    }
  }
  return { metres, ascent, descent, seconds, maxSlopeDeg: maxSlope }
}

function planLeg(a: LatLon, b: LatLon, metresAt: MetresAt, mode: TravelModeSpec): RouteLeg {
  const grid = buildGrid(a, b, metresAt)
  const cell = (p: LatLon) => {
    const r = Math.round((p.lat - grid.lat0) / grid.dLat)
    const c = Math.round((p.lon - grid.lon0) / grid.dLon)
    return r * grid.cols + c
  }
  const start = cell(a)
  const goal = cell(b)
  const path = Number.isNaN(grid.metres[start]) || Number.isNaN(grid.metres[goal]) ? null : searchGrid(grid, start, goal, mode)
  const stepDeg = Math.min(grid.dLat, grid.dLon) / 2

  if (!path) {
    const ends = [a, b].map((p) => ({ ...p, metres: metresAt(p.lat, p.lon) ?? 0 }))
    const line = sampleLine(a, b, stepDeg, (lat, lon) => metresAt(lat, lon) ?? 0)!
    return { points: ends, ...measure(line, mode, true), blocked: true }
  }

  // Grid cells as positions, with the exact waypoints at the ends.
  const corners: LatLon[] = path.map((i) => ({ lat: grid.lat0 + Math.floor(i / grid.cols) * grid.dLat, lon: grid.lon0 + (i % grid.cols) * grid.dLon }))
  corners[0] = a
  corners[corners.length - 1] = b

  // Straighten: from each kept corner, reach as far along the grid path as a straight, passable, no slower line goes.
  const dense: GroundPoint[] = []
  let i = 0
  while (i < corners.length - 1) {
    let j = i + 1
    let bestLine = sampleLine(corners[i], corners[j], stepDeg, metresAt)
    while (j + 1 < corners.length) {
      const candidate = sampleLine(corners[i], corners[j + 1], stepDeg, metresAt)
      if (!candidate) break
      const straight = measure(candidate, mode)
      if (!Number.isFinite(straight.seconds)) break
      const along = sampleChain(corners, i, j + 1, stepDeg, metresAt)
      if (!along || straight.seconds > measure(along, mode).seconds * 1.02) break
      j++
      bestLine = candidate
    }
    const segment = bestLine ?? [{ ...corners[i], metres: metresAt(corners[i].lat, corners[i].lon) ?? 0 }]
    dense.push(...(dense.length > 0 ? segment.slice(1) : segment))
    i = j
  }
  return { points: dense, ...measure(dense, mode), blocked: false }
}

/** The grid path from corner i to corner j, sampled densely. */
function sampleChain(corners: LatLon[], i: number, j: number, stepDeg: number, metresAt: MetresAt): GroundPoint[] | null {
  const out: GroundPoint[] = []
  for (let k = i; k < j; k++) {
    const part = sampleLine(corners[k], corners[k + 1], stepDeg, metresAt)
    if (!part) return null
    out.push(...(out.length > 0 ? part.slice(1) : part))
  }
  return out
}

/** A binary min-heap of (priority, index). */
class MinHeap {
  private readonly keys: number[] = []
  private readonly values: number[] = []

  get size(): number {
    return this.keys.length
  }

  push(key: number, value: number): void {
    const { keys, values } = this
    let i = keys.length
    keys.push(key)
    values.push(value)
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (keys[parent] <= key) break
      keys[i] = keys[parent]
      values[i] = values[parent]
      i = parent
    }
    keys[i] = key
    values[i] = value
  }

  pop(): number {
    const { keys, values } = this
    const top = values[0]
    const lastKey = keys.pop()!
    const lastValue = values.pop()!
    if (keys.length > 0) {
      let i = 0
      const n = keys.length
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        let mk = lastKey
        if (l < n && keys[l] < mk) {
          m = l
          mk = keys[l]
        }
        if (r < n && keys[r] < mk) m = r
        if (m === i) break
        keys[i] = keys[m]
        values[i] = values[m]
        i = m
      }
      keys[i] = lastKey
      values[i] = lastValue
    }
    return top
  }
}
