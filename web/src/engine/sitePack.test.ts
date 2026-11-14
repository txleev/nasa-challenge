import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { LOCATIONS } from '../data/locations'
import { SitePack, SitePackError, decodeHeights, parseMeta, type SiteMeta } from './sitePack'

// vitest runs from web/, where `npm test` is invoked.
const SITES_DIR = join(process.cwd(), 'public', 'sites')
const FILES = ['meta.json', 'height.bin.gz', 'image.webp', 'tint.webp']
const PACK_BUDGET_BYTES = 10 * 1024 * 1024

const gzipUint16 = (values: number[]) => new Uint8Array(gzipSync(Buffer.from(new Uint16Array(values).buffer)))

/** Heights 0, 1000, ... 15000 m on a 4x4 grid: height = 1000 * (4 * row + col), stored over -500..15500 m. */
const GRID = Array.from({ length: 16 }, (_, i) => Math.round(((i * 1000 + 500) / 16000) * 65535))
const META: SiteMeta = {
  id: 'test',
  region: { lat0: 10, lon0: 20, latSpanDeg: 4, lonSpanDeg: 4 },
  heightSize: 4,
  imageSize: 8,
  heightMinM: -500,
  heightMaxM: 15500,
  exaggeration: 1,
  sources: { elevation: 'e', imagery: 'i', tint: 't' },
  attribution: ['a'],
}

describe('parseMeta', () => {
  it('accepts a complete document', () => {
    expect(parseMeta(structuredClone(META)).region.lat0).toBe(10)
  })

  it('rejects a document without region', () => {
    const { region: _region, ...rest } = META
    expect(() => parseMeta(rest)).toThrow(SitePackError)
  })

  it('rejects inconsistent fields: heightMax not above heightMin, non-integer size, non-object', () => {
    expect(() => parseMeta({ ...META, heightMaxM: -500 })).toThrow(SitePackError)
    expect(() => parseMeta({ ...META, heightSize: 3.5 })).toThrow(SitePackError)
    expect(() => parseMeta({ ...META, region: { ...META.region, latSpanDeg: 0 } })).toThrow(SitePackError)
    expect(() => parseMeta('nope')).toThrow(SitePackError)
    expect(() => parseMeta(null)).toThrow(SitePackError)
  })
})

describe('decodeHeights', () => {
  it('round-trips a gzipped little-endian uint16 grid', async () => {
    const out = await decodeHeights(gzipUint16(GRID), 4)
    expect(Array.from(out)).toEqual(GRID)
  })

  it('throws SitePackError when the byte length is not size * size * 2', async () => {
    await expect(decodeHeights(new Uint8Array(gzipSync(Buffer.from([1, 2, 3]))), 4)).rejects.toBeInstanceOf(SitePackError)
  })

  it('throws SitePackError for bytes that are not gzip', async () => {
    await expect(decodeHeights(new Uint8Array([1, 2, 3, 4]), 4)).rejects.toBeInstanceOf(SitePackError)
  })

  it('accepts bytes a server or browser has already inflated (Content-Encoding: gzip on a .gz file)', async () => {
    const inflated = new Uint8Array(new Uint16Array(GRID).buffer)
    expect(Array.from(await decodeHeights(inflated, 4))).toEqual(GRID)
  })

  it('does not mistake an inflated grid that happens to start with the gzip magic bytes for gzip', async () => {
    const grid = [0x8b1f, ...GRID.slice(1)] // little-endian bytes 1f 8b
    const inflated = new Uint8Array(new Uint16Array(grid).buffer)
    expect(Array.from(await decodeHeights(inflated, 4))).toEqual(grid)
  })

  it('undoes horizontal delta encoding when asked', async () => {
    const delta = GRID.map((v, i) => (i % 4 === 0 ? v : (v - GRID[i - 1] + 65536) % 65536))
    const out = await decodeHeights(gzipUint16(delta), 4, 'delta')
    expect(Array.from(out)).toEqual(GRID)
  })
})

describe('SitePack.heightAtMetres', () => {
  const pack = new SitePack(META, new Uint16Array(GRID))
  const metres = (row: number, col: number) => 1000 * (4 * row + col)
  // Region lat 8..12, lon 18..22 over 4 cells: each cell is 1 degree and node (row, col) is at its centre.
  const at = (row: number, col: number) => [12 - (row + 0.5), 18 + (col + 0.5)] as const

  it('returns the stored height at a cell centre, within quantisation', () => {
    const [lat, lon] = at(1, 2)
    expect(pack.heightAtMetres(lat, lon)).toBeCloseTo(metres(1, 2), 0)
  })

  it('at the region centre equals the mean of the four middle nodes', () => {
    const mean = (metres(1, 1) + metres(1, 2) + metres(2, 1) + metres(2, 2)) / 4
    expect(pack.heightAtMetres(10, 20)).toBeCloseTo(mean, 0)
  })

  it('at a cell midpoint is the mean of its four corners', () => {
    const [lat, lon] = [12 - 1, 18 + 2] // between rows 0 and 1, columns 1 and 2
    const mean = (metres(0, 1) + metres(0, 2) + metres(1, 1) + metres(1, 2)) / 4
    expect(pack.heightAtMetres(lat, lon)).toBeCloseTo(mean, 0)
  })

  it('is flat-clamped between the outer node centres and the region edge', () => {
    expect(pack.heightAtMetres(12, 18)).toBeCloseTo(metres(0, 0), 0)
    expect(pack.heightAtMetres(8, 22)).toBeCloseTo(metres(3, 3), 0)
  })

  it('returns null outside the region', () => {
    expect(pack.heightAtMetres(12.01, 20)).toBeNull()
    expect(pack.heightAtMetres(10, 22.01)).toBeNull()
    expect(pack.heightAtMetres(7.99, 20)).toBeNull()
    expect(pack.heightAtMetres(10, 17.99)).toBeNull()
  })
})

describe('SitePack.load', () => {
  const reply = (body: BodyInit | null, status = 200) => new Response(body, { status })
  const fetchFor = (heights: Uint8Array, meta: unknown = META) =>
    (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('meta.json')) return reply(JSON.stringify(meta))
      if (url.endsWith('height.bin.gz')) return reply(heights as BodyInit)
      return reply(null, 404)
    }) as typeof fetch

  it('loads meta and heights', async () => {
    const pack = await SitePack.load('test', fetchFor(gzipUint16(GRID)))
    expect(pack.meta.id).toBe('test')
    expect(pack.heightAtMetres(10, 20)).not.toBeNull()
  })

  it('rejects with SitePackError for a 404', async () => {
    const notFound = (async () => reply(null, 404)) as typeof fetch
    await expect(SitePack.load('missing', notFound)).rejects.toBeInstanceOf(SitePackError)
  })

  it('rejects with SitePackError for a network failure', async () => {
    const down = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    await expect(SitePack.load('x', down)).rejects.toBeInstanceOf(SitePackError)
  })

  it('rejects with SitePackError for invalid gzip', async () => {
    await expect(SitePack.load('test', fetchFor(new Uint8Array([9, 9, 9, 9])))).rejects.toBeInstanceOf(SitePackError)
  })

  it('rejects with SitePackError when the meta document is not JSON', async () => {
    const bad = (async () => reply('<html>')) as typeof fetch
    await expect(SitePack.load('x', bad)).rejects.toBeInstanceOf(SitePackError)
  })
})

describe('baked packs (contract)', () => {
  const isPowerOfTwo = (n: number) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0

  for (const loc of LOCATIONS) {
    it(`${loc.id} has all four files, valid meta, power-of-two sizes and fits the budget`, () => {
      const dir = join(SITES_DIR, loc.id)
      for (const f of FILES) expect(existsSync(join(dir, f)), `${loc.id}/${f}`).toBe(true)
      const meta = parseMeta(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')))
      expect(meta.id).toBe(loc.id)
      expect(isPowerOfTwo(meta.heightSize)).toBe(true)
      expect(isPowerOfTwo(meta.imageSize)).toBe(true)
      const total = FILES.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0)
      expect(total).toBeLessThan(PACK_BUDGET_BYTES)
    })

    it(`${loc.id} region is centred on the location and as wide as its regionKm`, () => {
      const meta = parseMeta(JSON.parse(readFileSync(join(SITES_DIR, loc.id, 'meta.json'), 'utf8')))
      expect(meta.region.lat0).toBeCloseTo(loc.lat, 4)
      expect(meta.region.lon0).toBeCloseTo(loc.lon, 4)
      expect(meta.region.latSpanDeg).toBeCloseTo(loc.spanDeg, 4)
      expect(meta.region.lonSpanDeg).toBeCloseTo(loc.spanDeg / Math.cos((loc.lat * Math.PI) / 180), 4)
    })
  }
})
