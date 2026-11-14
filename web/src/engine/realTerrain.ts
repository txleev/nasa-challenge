import { BufferAttribute, BufferGeometry, LinearFilter, LinearMipmapLinearFilter, Texture } from 'three'
import type { Location } from '../data/locations'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'
import { SitePack, SitePackError } from './sitePack'
import type { TerrainPatch, TerrainProvider } from './terrain'

/** Fraction of a real patch faded at each edge. Smaller than the procedural one: the data is worth showing. */
export const REAL_EDGE_FADE = 0.12
const TINT_SIZE = 256
const ANISOTROPY = 8

/** Halves `native` until it fits the GPU's largest texture. */
export function chooseTextureSize(native: number, maxTextureSize: number): number {
  let size = native
  while (size > maxTextureSize && size > 1) size = Math.floor(size / 2)
  return size
}

type LoadPack = (id: string) => Promise<SitePack>
type LoadTexture = (url: string, size: number) => Promise<Texture>

/** Fetches an image, shrinks it to `size` square when it is larger, and wraps it as a texture (not flipped, no colour conversion). */
const fetchTexture: LoadTexture = async (url, size) => {
  const response = await fetch(url)
  if (!response.ok) throw new SitePackError(`${url} returned HTTP ${response.status}`)
  const blob = await response.blob()
  let bitmap = await createImageBitmap(blob)
  if (bitmap.width > size) {
    const small = await createImageBitmap(bitmap, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' })
    bitmap.close()
    bitmap = small
  }
  const texture = new Texture(bitmap)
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
  private readonly maxTextureSize: number
  private readonly loadPack: LoadPack
  private readonly loadTexture: LoadTexture
  private readonly packs = new Map<string, Promise<SitePack>>()

  constructor(opts: { segments?: number; maxTextureSize?: number; load?: LoadPack; loadTexture?: LoadTexture } = {}) {
    this.segments = Math.max(2, Math.round(opts.segments ?? 512))
    this.maxTextureSize = opts.maxTextureSize ?? 4096
    this.loadPack = opts.load ?? ((id) => SitePack.load(id))
    this.loadTexture = opts.loadTexture ?? fetchTexture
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
    const base = `${import.meta.env.BASE_URL}sites/${loc.id}/`
    const [image, tint] = await Promise.all([
      this.loadTexture(`${base}image.webp`, imageSize),
      this.loadTexture(`${base}tint.webp`, tintSize),
    ])

    const { segments } = this
    const n = segments + 1
    const worldPerMetre = meta.exaggeration / (MARS_RADIUS_KM * 1000)
    const positions = new Float32Array(n * n * 3)
    const uvs = new Float32Array(n * n * 2)
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const u = i / segments // west to east
        const v = j / segments // south to north
        const lat = region.lat0 + (v - 0.5) * region.latSpanDeg
        const lon = region.lon0 + (u - 0.5) * region.lonSpanDeg
        const p = latLonToVector3(lat, lon, MARS_RADIUS + pack.heightAtUv(u, 1 - v) * worldPerMetre)
        const k = j * n + i
        positions.set([p.x, p.y, p.z], k * 3)
        uvs.set([u, v], k * 2)
      }
    }

    const indices = new Uint32Array(segments * segments * 6)
    let w = 0
    for (let j = 0; j < segments; j++) {
      for (let i = 0; i < segments; i++) {
        const a = j * n + i
        const b = a + 1
        const c = a + n
        const d = c + 1
        indices.set([a, b, c, b, d, c], w) // counter-clockwise seen from above, as in the procedural patch
        w += 6
      }
    }

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.computeVertexNormals()

    return {
      geometry,
      centerHeight: (pack.heightAtMetres(region.lat0, region.lon0) ?? 0) * worldPerMetre,
      heightAt: (lat, lon) => {
        const metres = pack.heightAtMetres(lat, lon)
        return metres === null ? null : metres * worldPerMetre
      },
      metersPerPixel: (loc.regionKm * 1000) / imageSize,
      textures: { image, tint },
      edgeFade: REAL_EDGE_FADE,
    }
  }
}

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
