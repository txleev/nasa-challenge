import { BufferAttribute, BufferGeometry, LinearFilter, LinearMipmapLinearFilter, Texture } from 'three'
import type { Location } from '../data/locations'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'
import { SitePack, SitePackError } from './sitePack'
import type { TerrainLayer, TerrainPatch, TerrainProvider } from './terrain'

/** Fraction of a real patch faded at each edge. Smaller than the procedural one: the data is worth showing. */
export const REAL_EDGE_FADE = 0.12
/** Fraction of the outer ring faded at its edge into the globe. */
export const RING_EDGE_FADE = 0.2
/** How far the ring sinks under the middle of the site map, as a fraction of the site map's width. */
const RING_SINK = 0.01
/** Over a ring the site map fades over a wider band, so the change of sharpness is gradual. */
export const SITE_FADE_OVER_RING = 0.2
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
  private readonly ringSegments: number
  private readonly maxTextureSize: number
  private readonly loadPack: LoadPack
  private readonly loadTexture: LoadTexture
  private readonly packs = new Map<string, Promise<SitePack>>()

  constructor(
    opts: { segments?: number; ringSegments?: number; maxTextureSize?: number; load?: LoadPack; loadTexture?: LoadTexture } = {},
  ) {
    this.segments = Math.max(2, Math.round(opts.segments ?? 512))
    this.ringSegments = Math.max(2, Math.round(opts.ringSegments ?? 256))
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
    const [image, tint, ring] = await Promise.all([
      this.loadTexture(`${packUrl(loc.id)}image.webp`, imageSize),
      this.loadTexture(`${packUrl(loc.id)}tint.webp`, tintSize),
      this.ring(loc, pack),
    ])

    const worldPerMetre = meta.exaggeration / (MARS_RADIUS_KM * 1000)
    const geometry = buildGrid(pack, this.segments, worldPerMetre)
    const metresAt = (lat: number, lon: number) => pack.heightAtMetres(lat, lon) ?? ring?.pack.heightAtMetres(lat, lon) ?? null
    const heights = [meta.heightMinM, meta.heightMaxM, ...(ring ? [ring.pack.meta.heightMinM, ring.pack.meta.heightMaxM] : [])]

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
      edgeFade: ring ? SITE_FADE_OVER_RING : REAL_EDGE_FADE,
      heightRange: { min: Math.min(...heights), max: Math.max(...heights) },
      ...(ring ? { ring: ring.layer, outer: { latSpanDeg: ring.pack.meta.region.latSpanDeg, edgeFade: RING_EDGE_FADE } } : {}),
    }
  }

  /**
   * The coarser map around the site (`<id>-ring`), or null when there is none. It uses the site map's exaggeration so
   * the two meet, and sinks under the middle of the site map so the sharper map always draws on top.
   */
  private async ring(loc: Location, site: SitePack): Promise<{ pack: SitePack; layer: TerrainLayer } | null> {
    const id = `${loc.id}-ring`
    try {
      const pack = await this.pack(id)
      const r = pack.meta.region
      const s = site.meta.region
      if (Math.abs(r.lat0 - s.lat0) > 1e-4 || Math.abs(r.lon0 - s.lon0) > 1e-4 || r.latSpanDeg <= s.latSpanDeg) {
        throw new SitePackError(`the ${id} pack is not centred on ${loc.id} or is not wider than it`)
      }
      const imageSize = chooseTextureSize(pack.meta.imageSize, this.maxTextureSize)
      const [image, tint] = await Promise.all([
        this.loadTexture(`${packUrl(id)}image.webp`, imageSize),
        this.loadTexture(`${packUrl(id)}tint.webp`, chooseTextureSize(TINT_SIZE, this.maxTextureSize)),
      ])
      const worldPerMetre = site.meta.exaggeration / (MARS_RADIUS_KM * 1000)
      const sinkDepth = RING_SINK * s.latSpanDeg * (Math.PI / 180) * MARS_RADIUS
      const sink = (lat: number, lon: number) => {
        const u = (lon - s.lon0) / s.lonSpanDeg + 0.5
        const v = (lat - s.lat0) / s.latSpanDeg + 0.5
        const edge = Math.min(u, 1 - u, v, 1 - v)
        return edge <= 0 ? 0 : sinkDepth * Math.min(1, edge / SITE_FADE_OVER_RING)
      }
      const geometry = buildGrid(pack, this.ringSegments, worldPerMetre, sink)
      return {
        pack,
        layer: { geometry, textures: { image, tint }, edgeFade: RING_EDGE_FADE },
      }
    } catch (error) {
      console.info(`No outer ring for ${loc.id}; the globe shows beyond the site map:`, error)
      return null
    }
  }
}

const packUrl = (id: string) => `${import.meta.env.BASE_URL}sites/${id}/`

/**
 * A (segments + 1)^2 grid over the pack's region. Vertices sit on the sphere at their latitude and longitude, raised by
 * the exaggerated height and lowered by `sink` (world units) where given. `aHeight` keeps the real height in metres for
 * the elevation layer.
 */
function buildGrid(pack: SitePack, segments: number, worldPerMetre: number, sink?: (lat: number, lon: number) => number): BufferGeometry {
  const { region } = pack.meta
  const n = segments + 1
  const positions = new Float32Array(n * n * 3)
  const uvs = new Float32Array(n * n * 2)
  const heights = new Float32Array(n * n)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / segments // west to east
      const v = j / segments // south to north
      const lat = region.lat0 + (v - 0.5) * region.latSpanDeg
      const lon = region.lon0 + (u - 0.5) * region.lonSpanDeg
      const metres = pack.heightAtUv(u, 1 - v)
      const p = latLonToVector3(lat, lon, MARS_RADIUS + metres * worldPerMetre - (sink ? sink(lat, lon) : 0))
      const k = j * n + i
      positions.set([p.x, p.y, p.z], k * 3)
      uvs.set([u, v], k * 2)
      heights[k] = metres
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
  geometry.setAttribute('aHeight', new BufferAttribute(heights, 1))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  return geometry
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
