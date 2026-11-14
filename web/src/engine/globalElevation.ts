import { decodeGrid, SitePackError } from './sitePack'

/**
 * A coarse elevation map of the whole planet (0.25 degrees, about 15 km per pixel) for the orbit view's readout.
 * Baked by tools/bake_global_elevation.py: `public/mars-elevation.json` and `public/mars-elevation.bin.gz`
 * (rows from 90 N southward, columns from 180 W eastward, quantised like a site pack).
 */
export interface GlobalElevationMeta {
  width: number
  height: number
  heightMinM: number
  heightMaxM: number
  encoding?: 'delta'
}

export class GlobalElevation {
  readonly meta: GlobalElevationMeta
  private readonly grid: Uint16Array

  constructor(meta: GlobalElevationMeta, grid: Uint16Array) {
    this.meta = meta
    this.grid = grid
  }

  /** Height above the datum in metres, bilinear between pixel centres; wraps in longitude, holds the polar rows. */
  metresAt(latDeg: number, lonDeg: number): number {
    const { width, height, heightMinM, heightMaxM } = this.meta
    const x = ((((lonDeg + 180) / 360) * width - 0.5) % width + width) % width
    const y = Math.min(height - 1, Math.max(0, ((90 - latDeg) / 180) * height - 0.5))
    const x0 = Math.floor(x)
    const x1 = (x0 + 1) % width
    const y0 = Math.floor(y)
    const y1 = Math.min(height - 1, y0 + 1)
    const fx = x - x0
    const fy = y - y0
    const at = (cx: number, cy: number) => this.grid[cy * width + cx]
    const q = (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
    return heightMinM + (q / 65535) * (heightMaxM - heightMinM)
  }

  /** Every pixel in kilometres above the datum, in the grid's order (north row first, from 180 W). */
  kilometres(): Float32Array {
    const { heightMinM, heightMaxM } = this.meta
    const out = new Float32Array(this.grid.length)
    const step = (heightMaxM - heightMinM) / 65535 / 1000
    for (let i = 0; i < this.grid.length; i++) out[i] = heightMinM / 1000 + this.grid[i] * step
    return out
  }

  static async load(fetchImpl: typeof fetch = fetch): Promise<GlobalElevation> {
    const base = typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL : '/'
    const metaResponse = await fetchImpl(`${base}mars-elevation.json`)
    if (!metaResponse.ok) throw new SitePackError(`mars-elevation.json returned HTTP ${metaResponse.status}`)
    const meta = (await metaResponse.json()) as GlobalElevationMeta
    if (!(meta.width > 1 && meta.height > 1)) throw new SitePackError('mars-elevation.json has no grid size')
    const gridResponse = await fetchImpl(`${base}mars-elevation.bin.gz`)
    if (!gridResponse.ok) throw new SitePackError(`mars-elevation.bin.gz returned HTTP ${gridResponse.status}`)
    const bytes = new Uint8Array(await gridResponse.arrayBuffer())
    return new GlobalElevation(meta, await decodeGrid(bytes, meta.width, meta.height, meta.encoding))
  }
}
