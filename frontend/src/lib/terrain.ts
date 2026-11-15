import { clamp } from './math'
import type { GridSpec, LevelKey, SiteMeta } from './sitepack'

/**
 * Real elevation grids from the site pack, nested coarse → fine:
 * wide (HRSC–MOLA 200 m), region (CTX DTM, 50 m), core (HiRISE DTM, 20 m).
 * Slope and sky-view are derived here.
 * Coordinates: x = km east, y = km south of the frame's north-west corner.
 */
export interface Grid {
  key: LevelKey
  x0: number
  y0: number
  nx: number
  ny: number
  cell: number
  width: number
  height: number
  /** Elevation, metres (MOLA areoid). */
  elev: Float32Array
  /** Slope, degrees. */
  slope: Float32Array
  /** Sky-view factor 0..1 — fraction of the sky not hidden by terrain. */
  skyView: Float32Array
  minH: number
  maxH: number
  meanH: number
  source: string
}

export interface Site {
  meta: SiteMeta
  outer: Grid
  wide: Grid
  region: Grid
  core: Grid
  /** Coarse → fine. */
  levels: Grid[]
  baseH: number
  svMin: number
  svMax: number
}

export function sampleGrid(g: Grid, arr: Float32Array, x: number, y: number): number {
  const gx = clamp((x - g.x0) / g.cell, 0, g.nx - 1.001)
  const gy = clamp((y - g.y0) / g.cell, 0, g.ny - 1.001)
  const i = Math.floor(gx)
  const j = Math.floor(gy)
  const fx = gx - i
  const fy = gy - j
  const k = j * g.nx + i
  return arr[k] * (1 - fx) * (1 - fy) + arr[k + 1] * fx * (1 - fy) + arr[k + g.nx] * (1 - fx) * fy + arr[k + g.nx + 1] * fx * fy
}

export const inside = (g: Grid, x: number, y: number) => x >= g.x0 && y >= g.y0 && x <= g.x0 + g.width && y <= g.y0 + g.height

/** The most detailed grid covering a point. */
export const gridAt = (s: Site, x: number, y: number) =>
  inside(s.core, x, y) ? s.core : inside(s.region, x, y) ? s.region : inside(s.wide, x, y) ? s.wide : s.outer
export const siteElevation = (s: Site, x: number, y: number) => sampleGrid(gridAt(s, x, y), gridAt(s, x, y).elev, x, y)
export const siteSlope = (s: Site, x: number, y: number) => sampleGrid(gridAt(s, x, y), gridAt(s, x, y).slope, x, y)
export const siteSkyView = (s: Site, x: number, y: number) => sampleGrid(gridAt(s, x, y), gridAt(s, x, y).skyView, x, y)

/** Build a grid with slope and sky-view; `horizon` supplies terrain beyond the grid's edge. */
export function deriveGrid(key: LevelKey, spec: GridSpec, elev: Float32Array, horizon?: Grid): Grid {
  const { nx, ny, cell } = spec
  let minH = Infinity
  let maxH = -Infinity
  let sum = 0
  for (const v of elev) {
    minH = Math.min(minH, v)
    maxH = Math.max(maxH, v)
    sum += v
  }
  const g: Grid = {
    key,
    x0: spec.x0,
    y0: spec.y0,
    nx,
    ny,
    cell,
    width: (nx - 1) * cell,
    height: (ny - 1) * cell,
    elev,
    slope: new Float32Array(nx * ny),
    skyView: new Float32Array(nx * ny),
    minH,
    maxH,
    meanH: sum / elev.length,
    source: spec.source,
  }

  const m = cell * 1000
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const hx = (elev[j * nx + Math.min(nx - 1, i + 1)] - elev[j * nx + Math.max(0, i - 1)]) / ((Math.min(nx - 1, i + 1) - Math.max(0, i - 1)) * m)
      const hy = (elev[Math.min(ny - 1, j + 1) * nx + i] - elev[Math.max(0, j - 1) * nx + i]) / ((Math.min(ny - 1, j + 1) - Math.max(0, j - 1)) * m)
      g.slope[j * nx + i] = (Math.atan(Math.hypot(hx, hy)) * 180) / Math.PI
    }
  }

  // Sky-view factor: 8 azimuths, horizon searched out to ~6 km, averaged cos² of the horizon angle.
  const dirs = 8
  const steps: number[] = []
  for (let d = cell; d < 6.5; d *= 1.4) steps.push(d)
  // Large grids: compute every 2nd node and copy to the neighbours (sky-view varies smoothly).
  const st = nx * ny > 600_000 ? 2 : 1
  for (let j = 0; j < ny; j += st) {
    for (let i = 0; i < nx; i += st) {
      const x = g.x0 + i * cell
      const y = g.y0 + j * cell
      const h0 = elev[j * nx + i]
      let acc = 0
      for (let a = 0; a < dirs; a++) {
        const ang = (a / dirs) * Math.PI * 2
        const ux = Math.cos(ang)
        const uy = Math.sin(ang)
        let best = 0
        for (const d of steps) {
          const sx = x + ux * d
          const sy = y + uy * d
          const src = inside(g, sx, sy) ? g : horizon && inside(horizon, sx, sy) ? horizon : null
          if (!src) break
          best = Math.max(best, (sampleGrid(src, src.elev, sx, sy) - h0) / (d * 1000))
        }
        const c = Math.cos(Math.atan(best))
        acc += c * c
      }
      g.skyView[j * nx + i] = acc / dirs
    }
  }
  if (st > 1)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) if (j % st || i % st) g.skyView[j * nx + i] = g.skyView[(j - (j % st)) * nx + (i - (i % st))]
  return g
}
