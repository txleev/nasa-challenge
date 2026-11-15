import { BufferAttribute, BufferGeometry } from 'three'
import { buildGridArrays, geometryFromArrays } from './gridBuild'
import type { SiteMeta } from './sitePack'

const meta = (latSpanDeg: number, overrides: Partial<SiteMeta> = {}): SiteMeta => ({
  id: 'x',
  region: { lat0: 18.4, lon0: 77.5, latSpanDeg, lonSpanDeg: latSpanDeg / Math.cos((18.4 * Math.PI) / 180) },
  heightSize: 8,
  imageSize: 1024,
  heightMinM: -3000,
  heightMaxM: 1000,
  exaggeration: 4,
  sources: { elevation: 'e', imagery: 'i', tint: 't' },
  attribution: [],
  ...overrides,
})
const heights = new Uint16Array(64).map((_, k) => 5000 + (k % 8) * 3000 + Math.floor(k / 8) * 1700 + ((k * 7919) % 2000))
const WPM = 4 / 3389500

describe('buildGridArrays', () => {
  it('gives the same smooth normals as three.js would', () => {
    const out = buildGridArrays({ pack: { meta: meta(0.5), heights }, segments: 6, worldPerMetre: WPM })
    const reference = new BufferGeometry()
    reference.setAttribute('position', new BufferAttribute(out.positions.slice(), 3))
    reference.setIndex(new BufferAttribute(out.indices.slice(), 1))
    reference.computeVertexNormals()
    const expected = reference.getAttribute('normal').array as Float32Array
    expect(out.normals).toHaveLength(expected.length)
    for (let k = 0; k < expected.length; k++) expect(out.normals[k]).toBeCloseTo(expected[k], 5)
  })

  it('can draw every triangle of a layer with nothing inside it', () => {
    const out = buildGridArrays({ pack: { meta: meta(0.5), heights }, segments: 6, worldPerMetre: WPM })
    expect(out.openIndexCount).toBe(out.indices.length)
  })

  it('puts the triangles hidden under the opaque middle of the layer inside last, and only those', () => {
    const inner = { meta: meta(0.5), heights }
    const fade = 0.2
    const out = buildGridArrays({ pack: { meta: meta(2), heights }, segments: 16, worldPerMetre: WPM, inner: { pack: inner, fade } })
    expect(out.indices).toHaveLength(16 * 16 * 6)
    expect(new Set(out.indices).size).toBe(17 * 17) // every vertex still used
    expect(out.openIndexCount).toBeLessThan(out.indices.length)
    expect(out.openIndexCount % 3).toBe(0)
    const r = inner.meta.region
    for (let t = out.openIndexCount; t < out.indices.length; t++) {
      const k = out.indices[t]
      const x = out.positions[k * 3]
      const y = out.positions[k * 3 + 1]
      const z = out.positions[k * 3 + 2]
      const lat = (Math.asin(y / Math.hypot(x, y, z)) * 180) / Math.PI
      const lon = (Math.atan2(-z, x) * 180) / Math.PI
      const u = (lon - r.lon0) / r.lonSpanDeg + 0.5
      const v = (lat - r.lat0) / r.latSpanDeg + 0.5
      expect(Math.min(u, 1 - u, v, 1 - v)).toBeGreaterThanOrEqual(fade)
    }
  })
})

describe('geometryFromArrays', () => {
  it('wraps the arrays as a geometry with position, normal, uv, aHeight and the index', () => {
    const out = buildGridArrays({ pack: { meta: meta(0.5), heights }, segments: 4, worldPerMetre: WPM })
    const g = geometryFromArrays(out)
    expect(g.getAttribute('position').count).toBe(25)
    expect(g.getAttribute('normal').count).toBe(25)
    expect(g.getAttribute('uv').count).toBe(25)
    expect(g.getAttribute('aHeight').count).toBe(25)
    expect(g.index!.count).toBe(4 * 4 * 6)
  })
})
