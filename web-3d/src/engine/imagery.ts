import type { TileGrid } from './tiles'

/** A map of the whole planet, served as tiles. Longitude runs east from -180 and latitude south from +90. */
export interface ImageryProvider extends TileGrid {
  tileUrl(z: number, x: number, y: number): string
  /** Credit line for the source of the pictures. */
  readonly attribution: string
}

/** One image that covers the globe, shipped with the app. */
export class StaticImageryProvider implements ImageryProvider {
  readonly maxZoom = 0
  readonly tileSize: number
  readonly attribution: string
  private readonly url: string

  constructor(opts: { url: string; tileSize: number; attribution: string }) {
    this.url = opts.url
    this.tileSize = opts.tileSize
    this.attribution = opts.attribution
  }

  columns(_z?: number): number {
    return 1
  }

  rows(_z?: number): number {
    return 1
  }

  tileUrl(_z?: number, _x?: number, _y?: number): string {
    return this.url
  }
}

/** Web Map Tile Service tiles, with `{z}`, `{x}` and `{y}` in the template. Each zoom doubles the previous grid. */
export class WmtsImageryProvider implements ImageryProvider {
  readonly maxZoom: number
  readonly tileSize: number
  readonly attribution: string
  private readonly template: string
  private readonly z0Columns: number
  private readonly z0Rows: number

  constructor(opts: {
    template: string
    maxZoom: number
    tileSize: number
    z0Columns: number
    z0Rows: number
    attribution: string
  }) {
    this.template = opts.template
    this.maxZoom = opts.maxZoom
    this.tileSize = opts.tileSize
    this.z0Columns = opts.z0Columns
    this.z0Rows = opts.z0Rows
    this.attribution = opts.attribution
  }

  columns(z: number): number {
    return this.z0Columns * 2 ** z
  }

  rows(z: number): number {
    return this.z0Rows * 2 ** z
  }

  tileUrl(z: number, x: number, y: number): string {
    return this.template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
  }
}

/**
 * The picture of the globe. A baked 8192 x 4096 image from NASA Trek (Viking colour mosaic, zoom 4),
 * made by tools/bake_global_image.py. `null` would leave the procedural globe on its own.
 */
export const DEFAULT_IMAGERY: ImageryProvider | null = new StaticImageryProvider({
  url: `${import.meta.env.BASE_URL}mars-8k.jpg`,
  tileSize: 8192,
  attribution: 'Viking MDIM 2.1 colour mosaic, NASA / USGS, via NASA Trek',
})
