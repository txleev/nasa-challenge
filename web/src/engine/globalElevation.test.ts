import { gzipSync } from 'node:zlib'
import { GlobalElevation } from './globalElevation'

// 4 x 2 cells: pixel centres at lon -135, -45, 45, 135 and lat 45, -45.
const meta = { width: 4, height: 2, heightMinM: 0, heightMaxM: 65535 }
const values = [0, 100, 200, 300, 1000, 1100, 1200, 1300]
const make = () => new GlobalElevation(meta, Uint16Array.from(values))

describe('GlobalElevation', () => {
  it('gives the value at a pixel centre', () => {
    expect(make().metresAt(45, -135)).toBeCloseTo(0, 6)
    expect(make().metresAt(-45, 135)).toBeCloseTo(1300, 6)
  })

  it('interpolates between pixel centres', () => {
    expect(make().metresAt(45, -90)).toBeCloseTo(50, 6)
    expect(make().metresAt(0, -135)).toBeCloseTo(500, 6)
  })

  it('wraps across the 180 degree meridian', () => {
    expect(make().metresAt(45, 180)).toBeCloseTo(150, 6) // halfway between 135 (300) and -135 (0)
    expect(make().metresAt(45, -180)).toBeCloseTo(150, 6)
  })

  it('holds the edge rows toward the poles', () => {
    expect(make().metresAt(89, -135)).toBeCloseTo(0, 6)
    expect(make().metresAt(-89, 135)).toBeCloseTo(1300, 6)
  })

  it('loads a delta-encoded gzip grid with its meta', async () => {
    const deltas = values.map((v, i) => (i % 4 === 0 ? v : v - values[i - 1]))
    const bytes = gzipSync(Buffer.from(Uint16Array.from(deltas).buffer))
    const fetchImpl = (async (url: string) =>
      url.endsWith('.json')
        ? new Response(JSON.stringify({ ...meta, encoding: 'delta' }))
        : new Response(bytes)) as unknown as typeof fetch
    const g = await GlobalElevation.load(fetchImpl)
    expect(g.metresAt(-45, 135)).toBeCloseTo(1300, 6)
  })
})
