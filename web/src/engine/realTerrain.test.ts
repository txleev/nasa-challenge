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
  new RealTerrainProvider({ segments: 8, ...opts, load: async () => pack, loadTexture })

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
