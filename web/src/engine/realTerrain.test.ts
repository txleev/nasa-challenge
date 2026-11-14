import { Texture, Vector3 } from 'three'
import { getLocation } from '../data/locations'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'
import { chooseTextureSize, FallbackTerrainProvider, RealTerrainProvider } from './realTerrain'
import { SitePack, SitePackError, type SiteMeta } from './sitePack'
import { ProceduralTerrainProvider, type TerrainProvider } from './terrain'

const JEZERO = getLocation('jezero')!
const lonSpan = JEZERO.spanDeg / Math.cos((JEZERO.lat * Math.PI) / 180)
const EXAGGERATION = 2

function packFor(loc = JEZERO, overrides: Partial<SiteMeta> = {}) {
  const size = 8
  const meta: SiteMeta = {
    id: loc.id,
    region: { lat0: loc.lat, lon0: loc.lon, latSpanDeg: loc.spanDeg, lonSpanDeg: loc.spanDeg / Math.cos((loc.lat * Math.PI) / 180) },
    heightSize: size,
    imageSize: 4096,
    heightMinM: -2700,
    heightMaxM: -1500,
    exaggeration: EXAGGERATION,
    sources: { elevation: 'e', imagery: 'i', tint: 't' },
    attribution: [],
    ...overrides,
  }
  // A slope from west to east plus a bump, so heights differ from vertex to vertex.
  const heights = new Uint16Array(size * size).map((_, k) => 6000 + (k % size) * 4000 + Math.floor(k / size) * 700)
  return new SitePack(meta, heights)
}

const loadTexture = async () => new Texture()
const provider = (pack = packFor(), opts: { segments?: number; maxTextureSize?: number } = {}) =>
  new RealTerrainProvider({
    segments: 8,
    ...opts,
    load: async (id) => {
      if (id.includes('-ring')) throw new SitePackError('no ring in this test')
      return pack
    },
    loadTexture,
  })

describe('chooseTextureSize', () => {
  it('halves until it fits', () => {
    expect(chooseTextureSize(4096, 2048)).toBe(2048)
    expect(chooseTextureSize(4096, 16384)).toBe(4096)
    expect(chooseTextureSize(4096, 1000)).toBe(512)
  })
})

describe('RealTerrainProvider', () => {
  it('builds (segments + 1) squared vertices and keeps the curvature of the planet', async () => {
    const pack = packFor()
    const { geometry } = await provider(pack).getPatch(JEZERO)
    const pos = geometry.getAttribute('position')
    expect(pos.count).toBe(81)
    expect(geometry.getAttribute('normal').count).toBe(81)
    expect(geometry.index!.count).toBe(8 * 8 * 6)
    for (let j = 0; j <= 8; j++) {
      for (let i = 0; i <= 8; i++) {
        const lat = JEZERO.lat + (-1 + (2 * j) / 8) * (JEZERO.spanDeg / 2)
        const lon = JEZERO.lon + (-1 + (2 * i) / 8) * (lonSpan / 2)
        const h = pack.heightAtMetres(lat, lon)!
        const expected = MARS_RADIUS + (EXAGGERATION * h) / (MARS_RADIUS_KM * 1000)
        const v = new Vector3().fromBufferAttribute(pos, j * 9 + i)
        expect(v.length()).toBeCloseTo(expected, 7)
        expect(v.clone().normalize()).toBeCloseToVec(latLonToVector3(lat, lon, 1), 7)
      }
    }
  })

  it('puts the centre vertex over the location', async () => {
    const { geometry, centerHeight } = await provider().getPatch(JEZERO)
    const centre = new Vector3().fromBufferAttribute(geometry.getAttribute('position'), 4 * 9 + 4)
    expect(centre.clone().normalize()).toBeCloseToVec(latLonToVector3(JEZERO.lat, JEZERO.lon, 1), 6)
    expect(centre.length() - MARS_RADIUS).toBeCloseTo(centerHeight, 6) // positions are 32-bit floats
  })

  it('heightAt matches the pack at the centre (exaggerated, in world units) and is null outside', async () => {
    const pack = packFor()
    const patch = await provider(pack).getPatch(JEZERO)
    const metres = pack.heightAtMetres(JEZERO.lat, JEZERO.lon)!
    expect(patch.heightAt(JEZERO.lat, JEZERO.lon)).toBeCloseTo((EXAGGERATION * metres) / (MARS_RADIUS_KM * 1000), 12)
    expect(patch.heightAt(JEZERO.lat + JEZERO.spanDeg, JEZERO.lon)).toBeNull()
    expect(patch.heightAt(JEZERO.lat, JEZERO.lon + lonSpan)).toBeNull()
  })

  it('reports the imagery ground size, a 12% edge fade and both textures', async () => {
    const patch = await provider().getPatch(JEZERO)
    expect(patch.metersPerPixel).toBeCloseTo((JEZERO.regionKm * 1000) / 4096, 9)
    expect(patch.edgeFade).toBe(0.12)
    expect(patch.textures?.image).toBeInstanceOf(Texture)
    expect(patch.textures?.tint).toBeInstanceOf(Texture)
  })

  it('asks for a smaller image when the GPU limit is lower, and reports the true ground size', async () => {
    const sizes: number[] = []
    const p = new RealTerrainProvider({
      segments: 8,
      maxTextureSize: 2048,
      load: async () => packFor(),
      loadTexture: async (_url, size) => {
        sizes.push(size)
        return new Texture()
      },
    })
    const patch = await p.getPatch(JEZERO)
    expect(sizes[0]).toBe(2048)
    expect(patch.metersPerPixel).toBeCloseTo((JEZERO.regionKm * 1000) / 2048, 9)
  })

  it('rejects a pack whose region is not the location', async () => {
    const wrong = packFor(JEZERO, { region: { lat0: 0, lon0: 0, latSpanDeg: 1, lonSpanDeg: 1 } })
    await expect(provider(wrong).getPatch(JEZERO)).rejects.toBeInstanceOf(SitePackError)
  })
})

describe('FallbackTerrainProvider', () => {
  const procedural = new ProceduralTerrainProvider({ segments: 8 })

  it('uses the fallback and warns once when the primary rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const primary = new RealTerrainProvider({ segments: 8, load: async () => Promise.reject(new SitePackError('404')), loadTexture })
    const patch = await new FallbackTerrainProvider(primary, procedural).getPatch(JEZERO)
    expect(patch.metersPerPixel).toBeNull()
    expect(patch.edgeFade).toBe(0.22)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('returns the primary patch, with no warning, when it resolves', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const patch = await new FallbackTerrainProvider(provider(), procedural).getPatch(JEZERO)
    expect(patch.metersPerPixel).not.toBeNull()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('falls back when the primary throws synchronously', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken: TerrainProvider = {
      getPatch: () => {
        throw new Error('boom')
      },
    }
    expect((await new FallbackTerrainProvider(broken, procedural).getPatch(JEZERO)).metersPerPixel).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('outer ring', () => {
  const RING = 4
  const ringPack = (overrides: Partial<SiteMeta> = {}) =>
    packFor(JEZERO, {
      id: 'jezero-ring',
      region: { lat0: JEZERO.lat, lon0: JEZERO.lon, latSpanDeg: JEZERO.spanDeg * RING, lonSpanDeg: lonSpan * RING },
      heightSize: 8,
      imageSize: 2048,
      exaggeration: 7, // ignored: the ring follows the site map so the two meet
      ...overrides,
    })
  const withRing = (ring: Promise<SitePack>) =>
    new RealTerrainProvider({
      segments: 8,
      ringSegments: 8,
      load: (id) => (id === 'jezero-ring' ? ring : id.includes('-ring') ? Promise.reject(new SitePackError('none')) : Promise.resolve(packFor())),
      loadTexture,
    })

  it('loads <id>-ring and builds it with the site map exaggeration', async () => {
    const rp = ringPack()
    const patch = await withRing(Promise.resolve(rp)).getPatch(JEZERO)
    expect(patch.rings).toHaveLength(1)
    const pos = patch.rings![0].geometry.getAttribute('position')
    expect(pos.count).toBe(81)
    // The corner is far outside the site map, so it is not sunk.
    const lat = JEZERO.lat - (JEZERO.spanDeg * RING) / 2
    const lon = JEZERO.lon - (lonSpan * RING) / 2
    const corner = new Vector3().fromBufferAttribute(pos, 0)
    expect(corner.length()).toBeCloseTo(MARS_RADIUS + (EXAGGERATION * rp.heightAtMetres(lat, lon)!) / (MARS_RADIUS_KM * 1000), 6)
  })

  it('sinks under the middle of the site map so the sharper map is always on top', async () => {
    const rp = ringPack()
    const patch = await withRing(Promise.resolve(rp)).getPatch(JEZERO)
    const centre = new Vector3().fromBufferAttribute(patch.rings![0].geometry.getAttribute('position'), 4 * 9 + 4)
    const unsunk = MARS_RADIUS + (EXAGGERATION * rp.heightAtMetres(JEZERO.lat, JEZERO.lon)!) / (MARS_RADIUS_KM * 1000)
    expect(centre.length()).toBeLessThan(unsunk - 1e-6)
  })

  it('is optional: a missing ring pack leaves the site map as it was', async () => {
    const patch = await withRing(Promise.reject(new SitePackError('404'))).getPatch(JEZERO)
    expect(patch.rings).toBeUndefined()
    expect(patch.textures).toBeDefined()
  })

  it('is dropped when it is not centred on the site', async () => {
    const off = ringPack({ region: { lat0: JEZERO.lat + 1, lon0: JEZERO.lon, latSpanDeg: JEZERO.spanDeg * RING, lonSpanDeg: lonSpan * RING } })
    const patch = await withRing(Promise.resolve(off)).getPatch(JEZERO)
    expect(patch.rings).toBeUndefined()
  })

  it('answers heightAt outside the site map from the ring', async () => {
    const rp = ringPack()
    const patch = await withRing(Promise.resolve(rp)).getPatch(JEZERO)
    const lat = JEZERO.lat + JEZERO.spanDeg * 1.5
    expect(patch.heightAt(lat, JEZERO.lon)).toBeCloseTo((EXAGGERATION * rp.heightAtMetres(lat, JEZERO.lon)!) / (MARS_RADIUS_KM * 1000), 9)
    expect(patch.heightAt(JEZERO.lat + JEZERO.spanDeg * 5, JEZERO.lon)).toBeNull()
  })

  it('gives every vertex its height in metres and a height range covering map and ring, for the elevation layer', async () => {
    const rp = ringPack({ heightMinM: -4000, heightMaxM: 500 })
    const patch = await withRing(Promise.resolve(rp)).getPatch(JEZERO)
    const h = patch.geometry.getAttribute('aHeight')
    expect(h.count).toBe(81)
    expect(h.getX(4 * 9 + 4)).toBeCloseTo(packFor().heightAtMetres(JEZERO.lat, JEZERO.lon)!, 1)
    expect(patch.rings![0].geometry.getAttribute('aHeight').count).toBe(81)
    const all = [patch.geometry, patch.rings![0].geometry].flatMap((g) => Array.from(g.getAttribute('aHeight').array as Float32Array))
    expect(patch.heightRange!.min).toBeLessThanOrEqual(Math.min(...all))
    expect(patch.heightRange!.max).toBeGreaterThanOrEqual(Math.max(...all))
  })
})

describe('site map over a ring', () => {
  const ring = packFor(JEZERO, {
    id: 'jezero-ring',
    region: { lat0: JEZERO.lat, lon0: JEZERO.lon, latSpanDeg: JEZERO.spanDeg * 4, lonSpanDeg: lonSpan * 4 },
  })
  const p = () =>
    new RealTerrainProvider({ segments: 8, ringSegments: 8, load: async (id) => {
      if (id === 'jezero-ring') return ring
      if (id.includes('-ring')) throw new SitePackError('none')
      return packFor()
    }, loadTexture })

  it('fades wider into the ring and tells navigation how far the ring reaches', async () => {
    const patch = await p().getPatch(JEZERO)
    expect(patch.edgeFade).toBeCloseTo(0.2, 9)
    expect(patch.outer).toEqual({ latSpanDeg: JEZERO.spanDeg * 4, edgeFade: 0.2 })
  })

  it('gives real heights in metres from the site map, then the ring', async () => {
    const patch = await p().getPatch(JEZERO)
    expect(patch.metresAt!(JEZERO.lat, JEZERO.lon)).toBeCloseTo(packFor().heightAtMetres(JEZERO.lat, JEZERO.lon)!, 6)
    const far = JEZERO.lat + JEZERO.spanDeg * 1.5
    expect(patch.metresAt!(far, JEZERO.lon)).toBeCloseTo(ring.heightAtMetres(far, JEZERO.lon)!, 6)
    expect(patch.worldPerMetre).toBeCloseTo(EXAGGERATION / (MARS_RADIUS_KM * 1000), 15)
  })

  it('keeps the narrower fade and no outer reach without a ring', async () => {
    const patch = await provider().getPatch(JEZERO)
    expect(patch.edgeFade).toBe(0.12)
    expect(patch.outer).toBeUndefined()
  })
})

describe('layers of rings', () => {
  const span = (k: number) => ({ lat0: JEZERO.lat, lon0: JEZERO.lon, latSpanDeg: JEZERO.spanDeg * k, lonSpanDeg: lonSpan * k })
  // Coarse rings whose heights are far above the site map: a fixed sink would leave them poking through it.
  const high = { heightMinM: 2000, heightMaxM: 6000 }
  const near = packFor(JEZERO, { id: 'jezero-ring', region: span(4), ...high })
  const far = packFor(JEZERO, { id: 'jezero-ring2', region: span(16), ...high })
  const p = (packs: Record<string, SitePack>) =>
    new RealTerrainProvider({
      segments: 8,
      ringSegments: 16,
      load: async (id) => {
        const pack = packs[id] ?? (id.includes('-ring') ? null : packFor())
        if (!pack) throw new SitePackError('none')
        return pack
      },
      loadTexture,
    })

  it('loads <id>-ring2 around <id>-ring, and pans and answers heights out to the widest', async () => {
    const patch = await p({ 'jezero-ring': near, 'jezero-ring2': far }).getPatch(JEZERO)
    expect(patch.rings).toHaveLength(2)
    expect(patch.outer).toEqual({ latSpanDeg: JEZERO.spanDeg * 16, edgeFade: 0.2 })
    const lat = JEZERO.lat + JEZERO.spanDeg * 4
    expect(patch.metresAt!(lat, JEZERO.lon)).toBeCloseTo(far.heightAtMetres(lat, JEZERO.lon)!, 6)
  })

  it('drops a second ring that is not wider than the first', async () => {
    const patch = await p({ 'jezero-ring': near, 'jezero-ring2': packFor(JEZERO, { id: 'jezero-ring2', region: span(3) }) }).getPatch(JEZERO)
    expect(patch.rings).toHaveLength(1)
  })

  /** Every ring vertex inside the inner layer's opaque part lies under that layer's surface. */
  const assertUnder = (inner: SitePack, geometry: import('three').BufferGeometry, worldPerMetre: number) => {
    const pos = geometry.getAttribute('position')
    const r = inner.meta.region
    let checked = 0
    for (let k = 0; k < pos.count; k++) {
      const v = new Vector3().fromBufferAttribute(pos, k)
      const lat = (Math.asin(v.y / v.length()) * 180) / Math.PI
      const lon = (Math.atan2(-v.z, v.x) * 180) / Math.PI
      const u = (lon - r.lon0) / r.lonSpanDeg + 0.5
      const w = (lat - r.lat0) / r.latSpanDeg + 0.5
      if (Math.min(u, 1 - u, w, 1 - w) <= 0.02) continue
      const innerRadius = MARS_RADIUS + inner.heightAtMetres(lat, lon)! * worldPerMetre
      expect(v.length()).toBeLessThan(innerRadius)
      checked++
    }
    expect(checked).toBeGreaterThan(0)
  }

  it('tells the scene how many of each ring\'s triangles still show while the layer inside is opaque', async () => {
    const patch = await p({ 'jezero-ring': near, 'jezero-ring2': far }).getPatch(JEZERO)
    for (const ring of patch.rings!) {
      expect(ring.openIndexCount).toBeGreaterThan(0)
      expect(ring.openIndexCount).toBeLessThan(ring.geometry.index!.count)
    }
  })

  it('builds every mesh with the builder it is given, each ring shaped by the layer inside it', async () => {
    const jobs: import('./gridBuild').GridJob[] = []
    const provider = new RealTerrainProvider({
      segments: 8,
      ringSegments: 16,
      load: async (id) => ({ 'jezero-ring': near, 'jezero-ring2': far })[id] ?? (id.includes('-ring') ? Promise.reject(new SitePackError('none')) : packFor()),
      loadTexture,
      build: async (job) => {
        jobs.push(job)
        return (await import('./gridBuild')).buildGridArrays(job)
      },
    })
    await provider.getPatch(JEZERO)
    expect(jobs.map((j) => [j.pack.meta.id, j.segments, j.inner?.pack.meta.id ?? null])).toEqual([
      ['jezero-ring', 16, 'jezero'],
      ['jezero-ring2', 16, 'jezero-ring'],
      ['jezero', 8, null],
    ])
  })

  it('keeps each ring under the layer inside it, however high its own coarse heights are', async () => {
    const patch = await p({ 'jezero-ring': near, 'jezero-ring2': far }).getPatch(JEZERO)
    assertUnder(packFor(), patch.rings![0].geometry, patch.worldPerMetre!)
    assertUnder(near, patch.rings![1].geometry, patch.worldPerMetre!)
  })
})
