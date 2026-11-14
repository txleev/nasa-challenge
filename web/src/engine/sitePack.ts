/**
 * A site pack is the baked data for one surface map (see tools/bake_site.py):
 * `public/sites/<id>/meta.json`, `height.bin.gz`, `image.webp`, `tint.webp`.
 * Rows run north to south and columns west to east. A height node sits at the centre of its pixel, so node (row, col)
 * is at lat = latMax - (row + 0.5) * latSpan / size, lon = lonMin + (col + 0.5) * lonSpan / size.
 */

export class SitePackError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SitePackError'
  }
}

export interface SiteMeta {
  id: string
  /** Centre and size of the map, in degrees. `lonSpanDeg = latSpanDeg / cos(lat0)`, so the map is square on the ground. */
  region: { lat0: number; lon0: number; latSpanDeg: number; lonSpanDeg: number }
  heightSize: number
  imageSize: number
  heightMinM: number
  heightMaxM: number
  /** Vertical exaggeration applied when the surface is built. */
  exaggeration: number
  /** `delta` when each row of the height grid is stored as differences from the previous column. */
  encoding?: 'delta'
  /** Where each layer came from, as actually read by the bake. */
  sources: { elevation: string; imagery: string; tint: string }
  attribution: string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const positiveInt = (v: unknown): v is number => finite(v) && Number.isInteger(v) && v > 0

/** Validates a parsed `meta.json`. Throws `SitePackError` naming the first problem. */
export function parseMeta(json: unknown): SiteMeta {
  if (!isRecord(json)) throw new SitePackError('meta.json is not an object')
  const { id, region, heightSize, imageSize, heightMinM, heightMaxM, exaggeration, encoding, sources, attribution } = json
  if (typeof id !== 'string' || id === '') throw new SitePackError('meta.id is missing')
  if (!isRecord(region)) throw new SitePackError('meta.region is missing')
  const { lat0, lon0, latSpanDeg, lonSpanDeg } = region
  if (!finite(lat0) || Math.abs(lat0) > 90) throw new SitePackError('meta.region.lat0 is not a latitude')
  if (!finite(lon0) || Math.abs(lon0) > 360) throw new SitePackError('meta.region.lon0 is not a longitude')
  if (!finite(latSpanDeg) || latSpanDeg <= 0) throw new SitePackError('meta.region.latSpanDeg must be positive')
  if (!finite(lonSpanDeg) || lonSpanDeg <= 0) throw new SitePackError('meta.region.lonSpanDeg must be positive')
  if (!positiveInt(heightSize) || heightSize < 2) throw new SitePackError('meta.heightSize must be an integer of at least 2')
  if (!positiveInt(imageSize)) throw new SitePackError('meta.imageSize must be a positive integer')
  if (!finite(heightMinM) || !finite(heightMaxM) || heightMaxM <= heightMinM) {
    throw new SitePackError('meta.heightMinM and heightMaxM must be numbers with heightMaxM above heightMinM')
  }
  if (!finite(exaggeration) || exaggeration <= 0) throw new SitePackError('meta.exaggeration must be positive')
  if (encoding !== undefined && encoding !== 'delta') throw new SitePackError(`meta.encoding "${String(encoding)}" is unknown`)
  if (!isRecord(sources) || ['elevation', 'imagery', 'tint'].some((k) => typeof sources[k] !== 'string')) {
    throw new SitePackError('meta.sources needs elevation, imagery and tint strings')
  }
  if (!Array.isArray(attribution) || attribution.some((a) => typeof a !== 'string')) {
    throw new SitePackError('meta.attribution must be a list of strings')
  }
  return {
    id,
    region: { lat0, lon0, latSpanDeg, lonSpanDeg },
    heightSize,
    imageSize,
    heightMinM,
    heightMaxM,
    exaggeration,
    ...(encoding === 'delta' ? { encoding } : {}),
    sources: sources as SiteMeta['sources'],
    attribution: attribution as string[],
  }
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const body = new Response(bytes as BodyInit).body
  if (!body) throw new Error('no body')
  return new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

const isGzip = (bytes: Uint8Array) => bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b

/**
 * Turns `height.bin.gz` into `size * size` uint16 values (little-endian on disk, host order here).
 * Some servers (Vite's among them) label a `.gz` file `Content-Encoding: gzip`, and the browser then inflates it
 * before this code sees it, so bytes without the gzip header are taken as already inflated.
 */
export async function decodeHeights(gz: Uint8Array, size: number, encoding?: 'delta'): Promise<Uint16Array> {
  return decodeGrid(gz, size, size, encoding)
}

/** Same as `decodeHeights` for a `width` x `height` grid (rows of `width` values). */
export async function decodeGrid(gz: Uint8Array, width: number, height: number, encoding?: 'delta'): Promise<Uint16Array> {
  const bytes = width * height * 2
  let raw = gz
  if (isGzip(gz)) {
    try {
      raw = await gunzip(gz)
    } catch (error) {
      // An inflated grid can start with the same two bytes by chance; if its length fits, it is one.
      if (gz.byteLength !== bytes) {
        throw new SitePackError(`height.bin.gz is not valid gzip: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  if (raw.byteLength !== bytes) {
    throw new SitePackError(`height.bin.gz holds ${raw.byteLength} bytes, expected ${bytes}`)
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const out = new Uint16Array(width * height)
  for (let row = 0; row < height; row++) {
    let previous = 0
    for (let col = 0; col < width; col++) {
      const stored = view.getUint16((row * width + col) * 2, true)
      const value = encoding === 'delta' && col > 0 ? (previous + stored) & 0xffff : stored
      out[row * width + col] = value
      previous = value
    }
  }
  return out
}

export class SitePack {
  readonly meta: SiteMeta
  private readonly heights: Uint16Array

  constructor(meta: SiteMeta, heights: Uint16Array) {
    this.meta = meta
    this.heights = heights
  }

  /** The pack as plain data (for a worker). The heights are the pack's own array, not a copy. */
  data(): { meta: SiteMeta; heights: Uint16Array } {
    return { meta: this.meta, heights: this.heights }
  }

  /** Height above the Mars datum in metres (not exaggerated), bilinear between nodes. `null` outside the region. */
  heightAtMetres(latDeg: number, lonDeg: number): number | null {
    const { region } = this.meta
    const u = (lonDeg - (region.lon0 - region.lonSpanDeg / 2)) / region.lonSpanDeg
    const v = (region.lat0 + region.latSpanDeg / 2 - latDeg) / region.latSpanDeg
    const slack = 1e-9 // the region's own corners, computed another way, may land a hair outside
    if (!(u >= -slack && u <= 1 + slack && v >= -slack && v <= 1 + slack)) return null
    return this.heightAtUv(u, v)
  }

  /** Same as `heightAtMetres` by fraction of the region: `u` from the west edge, `v` from the north edge. Clamped to 0..1. */
  heightAtUv(u: number, v: number): number {
    const { heightSize: n, heightMinM, heightMaxM } = this.meta
    // Nodes are pixel centres, so the continuous coordinate is shifted by half a pixel and clamped at the border.
    const x = Math.min(n - 1, Math.max(0, u * n - 0.5))
    const y = Math.min(n - 1, Math.max(0, v * n - 0.5))
    const x0 = Math.min(n - 2, Math.floor(x))
    const y0 = Math.min(n - 2, Math.floor(y))
    const fx = x - x0
    const fy = y - y0
    const h = this.heights
    const top = h[y0 * n + x0] * (1 - fx) + h[y0 * n + x0 + 1] * fx
    const bottom = h[(y0 + 1) * n + x0] * (1 - fx) + h[(y0 + 1) * n + x0 + 1] * fx
    const stored = top * (1 - fy) + bottom * fy
    return heightMinM + (stored / 65535) * (heightMaxM - heightMinM)
  }

  /** Fetches and validates `meta.json` and `height.bin.gz`. Every failure is a `SitePackError`. */
  static async load(id: string, fetchImpl: typeof fetch = fetch): Promise<SitePack> {
    const base = `${import.meta.env.BASE_URL}sites/${id}/`
    const get = async (name: string): Promise<Response> => {
      let response: Response
      try {
        response = await fetchImpl(base + name)
      } catch (error) {
        throw new SitePackError(`${base}${name} could not be fetched: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!response.ok) throw new SitePackError(`${base}${name} returned HTTP ${response.status}`)
      return response
    }
    let metaJson: unknown
    try {
      metaJson = await (await get('meta.json')).json()
    } catch (error) {
      if (error instanceof SitePackError) throw error
      throw new SitePackError(`${base}meta.json is not JSON`)
    }
    const meta = parseMeta(metaJson)
    const gz = new Uint8Array(await (await get('height.bin.gz')).arrayBuffer())
    return new SitePack(meta, await decodeHeights(gz, meta.heightSize, meta.encoding))
  }
}
