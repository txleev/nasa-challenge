import { LinearFilter, LinearMipmapLinearFilter, Texture } from 'three'
import type { Location } from '../data/locations'
import { MARS_RADIUS_KM } from './constants'
import { geometryFromArrays, workerGridBuilder, type GridBuilder } from './gridBuild'
import { workerImageDecoder } from './imageDecode'
import { SitePack, SitePackError } from './sitePack'
import type { TerrainLayer, TerrainPatch, TerrainProvider } from './terrain'

/** Fraction of a real patch faded at each edge. Smaller than the procedural one: the data is worth showing. */
export const REAL_EDGE_FADE = 0.12
/** Fraction of the outer ring faded at its edge into the globe. */
export const RING_EDGE_FADE = 0.2
/** The most rings tried around a site: `<id>-ring`, `<id>-ring2`, ... each wider than the last. */
const MAX_RINGS = 3
/** Over a ring the site map fades over a wider band, so the change of sharpness is gradual. */
export const SITE_FADE_OVER_RING = 0.2
const TINT_SIZE = 256
/** Enough for the oblique views near the horizon; higher costs frame time on every textured pixel. */
const ANISOTROPY = 4

/** Halves `native` until it fits the GPU's largest texture. */
export function chooseTextureSize(native: number, maxTextureSize: number): number {
  let size = native
  while (size > maxTextureSize && size > 1) size = Math.floor(size / 2)
  return size
}

type LoadPack = (id: string) => Promise<SitePack>
type LoadTexture = (url: string, size: number) => Promise<Texture>

const decodeImage = workerImageDecoder()

/** Fetches and decodes an image (on a worker), shrunk to `size` square when larger, as a texture (not flipped, no colour conversion). */
const fetchTexture: LoadTexture = async (url, size) => {
  const texture = new Texture(await decodeImage(url, size))
  texture.flipY = false // ImageBitmap textures cannot flip, so the shader does (row 0 is the north edge)
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = ANISOTROPY
  texture.needsUpdate = true
  return texture
}

/**
 * Surface patches from baked site packs (tools/bake_site.py). Vertices sit on the sphere at their latitude and
 * longitude, displaced by the exaggerated height, so the curvature of the planet is kept.
 */
export class RealTerrainProvider implements TerrainProvider {
  private readonly segments: number
  private readonly ringSegments: number
  private readonly maxTextureSize: number
  private readonly loadPack: LoadPack
  private readonly loadTexture: LoadTexture
  private readonly build: GridBuilder
  private readonly packs = new Map<string, Promise<SitePack>>()

  constructor(
    opts: {
      segments?: number
      ringSegments?: number
      maxTextureSize?: number
      load?: LoadPack
      loadTexture?: LoadTexture
      build?: GridBuilder
    } = {},
  ) {
    this.segments = Math.max(2, Math.round(opts.segments ?? 512))
    this.ringSegments = Math.max(2, Math.round(opts.ringSegments ?? 512))
    this.maxTextureSize = opts.maxTextureSize ?? 4096
    this.loadPack = opts.load ?? ((id) => SitePack.load(id))
    this.loadTexture = opts.loadTexture ?? fetchTexture
    this.build = opts.build ?? workerGridBuilder()
  }

  private pack(id: string): Promise<SitePack> {
    let pending = this.packs.get(id)
    if (!pending) {
      pending = this.loadPack(id)
      this.packs.set(id, pending)
      pending.catch(() => this.packs.delete(id)) // a failed load may be retried on the next visit
    }
    return pending
  }

  async getPatch(loc: Location): Promise<TerrainPatch> {
    const pack = await this.pack(loc.id)
    const { meta } = pack
    const { region } = meta
    const lonSpanExpected = loc.spanDeg / Math.max(0.05, Math.cos((loc.lat * Math.PI) / 180))
    if (
      Math.abs(region.lat0 - loc.lat) > 1e-4 ||
      Math.abs(region.lon0 - loc.lon) > 1e-4 ||
      Math.abs(region.latSpanDeg / loc.spanDeg - 1) > 1e-3 ||
      Math.abs(region.lonSpanDeg / lonSpanExpected - 1) > 1e-3
    ) {
      throw new SitePackError(`the ${loc.id} pack does not cover the region the app expects`)
    }

    const imageSize = chooseTextureSize(meta.imageSize, this.maxTextureSize)
    const tintSize = chooseTextureSize(TINT_SIZE, this.maxTextureSize)
    const [image, tint, rings] = await Promise.all([
      this.loadTexture(`${packUrl(loc.id)}image.webp`, imageSize),
      this.loadTexture(`${packUrl(loc.id)}tint.webp`, tintSize),
      this.rings(loc, pack),
    ])

    const worldPerMetre = meta.exaggeration / (MARS_RADIUS_KM * 1000)
    const geometry = geometryFromArrays(await this.build({ pack: pack.data(), segments: this.segments, worldPerMetre }))
    const layers = [pack, ...rings.map((r) => r.pack)]
    const metresAt = (lat: number, lon: number) => {
      for (const layer of layers) {
        const metres = layer.heightAtMetres(lat, lon)
        if (metres !== null) return metres
      }
      return null
    }
    const heights = layers.flatMap((l) => [l.meta.heightMinM, l.meta.heightMaxM])
    const widest = rings.at(-1)

    return {
      geometry,
      centerHeight: (pack.heightAtMetres(region.lat0, region.lon0) ?? 0) * worldPerMetre,
      // Outside the site map the ring answers, so the camera keeps clear of the ground when it looks back from the edge.
      heightAt: (lat, lon) => {
        const metres = metresAt(lat, lon)
        return metres === null ? null : metres * worldPerMetre
      },
      metresAt,
      worldPerMetre,
      metersPerPixel: (loc.regionKm * 1000) / imageSize,
      textures: { image, tint },
      edgeFade: widest ? SITE_FADE_OVER_RING : REAL_EDGE_FADE,
      heightRange: { min: Math.min(...heights), max: Math.max(...heights) },
      ...(widest
        ? { rings: rings.map((r) => r.layer), outer: { latSpanDeg: widest.pack.meta.region.latSpanDeg, edgeFade: RING_EDGE_FADE } }
        : {}),
    }
  }

  /**
   * The coarser maps around the site (`<id>-ring`, `<id>-ring2`, ...), innermost first; empty when there are none. They
   * use the site map's exaggeration so all layers meet, and each one is shaped to stay under the layer inside it, so
   * the sharper map always draws on top. The first missing or unusable ring ends the list.
   */
  private async rings(loc: Location, site: SitePack): Promise<{ pack: SitePack; layer: TerrainLayer }[]> {
    const ids = Array.from({ length: MAX_RINGS }, (_, i) => (i === 0 ? `${loc.id}-ring` : `${loc.id}-ring${i + 1}`))
    const packs = ids.map((id) => this.pack(id)) // start every download at once
    for (const pending of packs) pending.catch(() => {}) // the ones past the first missing ring are never awaited
    const worldPerMetre = site.meta.exaggeration / (MARS_RADIUS_KM * 1000)
    const out: { pack: SitePack; layer: TerrainLayer }[] = []
    let inner = site
    let innerFade = SITE_FADE_OVER_RING
    for (const [i, id] of ids.entries()) {
      let pack: SitePack
      try {
        pack = await packs[i]
      } catch (error) {
        // Most sites have fewer rings than the most tried; only a missing first ring is worth a note.
        if (i === 0) console.info(`No outer ring for ${loc.id}; the globe shows beyond the site map:`, error)
        break
      }
      try {
        const r = pack.meta.region
        const s = inner.meta.region
        if (Math.abs(r.lat0 - s.lat0) > 1e-4 || Math.abs(r.lon0 - s.lon0) > 1e-4 || r.latSpanDeg <= s.latSpanDeg) {
          throw new SitePackError(`the ${id} pack is not centred on ${loc.id} or is not wider than the map inside it`)
        }
        const imageSize = chooseTextureSize(pack.meta.imageSize, this.maxTextureSize)
        const [image, tint] = await Promise.all([
          this.loadTexture(`${packUrl(id)}image.webp`, imageSize),
          this.loadTexture(`${packUrl(id)}tint.webp`, chooseTextureSize(TINT_SIZE, this.maxTextureSize)),
        ])
        const arrays = await this.build({
          pack: pack.data(),
          segments: this.ringSegments,
          worldPerMetre,
          inner: { pack: inner.data(), fade: innerFade },
        })
        const layer = { geometry: geometryFromArrays(arrays), textures: { image, tint }, edgeFade: RING_EDGE_FADE, openIndexCount: arrays.openIndexCount }
        out.push({ pack, layer })
        inner = pack
        innerFade = RING_EDGE_FADE
      } catch (error) {
        console.info(`Not using ${id}; ${loc.id} keeps ${i} ring(s):`, error)
        break
      }
    }
    return out
  }
}

const packUrl = (id: string) => `${import.meta.env.BASE_URL}sites/${id}/`

/** Tries the primary provider and, on any error, logs one warning and builds the patch from the fallback. */
export class FallbackTerrainProvider implements TerrainProvider {
  private readonly primary: TerrainProvider
  private readonly fallback: TerrainProvider

  constructor(primary: TerrainProvider, fallback: TerrainProvider) {
    this.primary = primary
    this.fallback = fallback
  }

  async getPatch(loc: Location): Promise<TerrainPatch> {
    try {
      return await this.primary.getPatch(loc)
    } catch (error) {
      console.warn(`Real terrain for ${loc.id} is unavailable, using the procedural surface:`, error)
      return this.fallback.getPatch(loc)
    }
  }
}
