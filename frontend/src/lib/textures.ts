import type { Grid } from './terrain'

/** RGBA image, one pixel per grid cell; row 0 is the north edge. */
export interface Raster {
  w: number
  h: number
  data: Uint8ClampedArray
}

export interface SlopeClass {
  key: 'easy' | 'moderate' | 'steep' | 'nogo'
  label: string
  range: string
  color: [number, number, number]
  alpha: number
  max: number
}

/** Classes follow the suit model in backend/pipeline/config.yaml (soft limit / no-go slope). */
export function slopeClasses(soft: number, nogo: number): SlopeClass[] {
  return [
    { key: 'easy', label: 'Easy', range: `under ${soft / 2}°`, color: [70, 190, 120], alpha: 0.12, max: soft / 2 },
    { key: 'moderate', label: 'Harder', range: `${soft / 2}–${soft}°`, color: [240, 200, 60], alpha: 0.34, max: soft },
    { key: 'steep', label: 'Over walking limit', range: `${soft}–${nogo}°`, color: [240, 130, 40], alpha: 0.5, max: nogo },
    { key: 'nogo', label: 'No-go', range: `over ${nogo}°`, color: [225, 50, 45], alpha: 0.62, max: Infinity },
  ]
}

export const classify = (classes: SlopeClass[], deg: number) => classes.find((c) => deg < c.max) ?? classes[classes.length - 1]

export function buildWalkOverlay(g: Grid, classes: SlopeClass[]): Raster {
  const data = new Uint8ClampedArray(g.nx * g.ny * 4)
  for (let k = 0; k < g.nx * g.ny; k++) {
    const c = classify(classes, g.slope[k])
    data.set([...c.color, 255 * c.alpha], k * 4)
  }
  return { w: g.nx, h: g.ny, data }
}

/** Radiation: relative exposure from the sky-view factor (sheltered teal → exposed violet). */
export function buildRadiationOverlay(g: Grid, svRange: [number, number]): Raster {
  const data = new Uint8ClampedArray(g.nx * g.ny * 4)
  const range = Math.max(1e-6, svRange[1] - svRange[0])
  const lo = [62, 170, 180]
  const mid = [120, 110, 200]
  const hi = [170, 60, 190]
  for (let k = 0; k < g.nx * g.ny; k++) {
    const e = Math.pow((g.skyView[k] - svRange[0]) / range, 3)
    const [a, c, f] = e < 0.5 ? [lo, mid, e * 2] : [mid, hi, (e - 0.5) * 2]
    data.set([a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f, a[2] + (c[2] - a[2]) * f, 255 * (0.28 + 0.27 * (1 - e))], k * 4)
  }
  return { w: g.nx, h: g.ny, data }
}
