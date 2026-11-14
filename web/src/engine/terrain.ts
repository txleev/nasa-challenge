import { BufferAttribute, BufferGeometry, type Texture } from 'three'
import type { FeatureKind, Location } from '../data/locations'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS } from './constants'

const DEG = Math.PI / 180

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Deterministic hash noise in [0, 1). */
function hash(ix: number, iy: number, seed: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453
  return s - Math.floor(s)
}

/** Smooth value noise in [-1, 1]. */
function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = smoothstep(0, 1, x - ix)
  const fy = smoothstep(0, 1, y - iy)
  const a = hash(ix, iy, seed)
  const b = hash(ix + 1, iy, seed)
  const c = hash(ix, iy + 1, seed)
  const d = hash(ix + 1, iy + 1, seed)
  const top = a + (b - a) * fx
  const bottom = c + (d - c) * fx
  return (top + (bottom - top) * fy) * 2 - 1
}

function fbm(x: number, y: number, seed: number): number {
  return valueNoise(x * 3, y * 3, seed) * 0.6 + valueNoise(x * 7, y * 7, seed + 1) * 0.3 + valueNoise(x * 15, y * 15, seed + 2) * 0.1
}

const NOISE_AMPLITUDE = 0.07
const KIND_SEED: Record<FeatureKind, number> = { volcano: 1, crater: 3 }

const profiles: Record<FeatureKind, (x: number, y: number, r: number) => number> = {
  // Broad cone with a small caldera dip at the summit.
  volcano: (_x, _y, r) => Math.pow(1 - clamp01(r / 0.8), 1.4) - 0.25 * Math.exp(-((r / 0.1) ** 2)),
  // Bowl with a raised rim and a central peak.
  crater: (_x, _y, r) => {
    const bowl = r < 0.5 ? -Math.pow(1 - (r / 0.5) ** 2, 1.5) : 0
    const rim = 0.25 * Math.exp(-(((r - 0.5) / 0.12) ** 2))
    const peak = 0.35 * Math.exp(-((r / 0.1) ** 2))
    return bowl + rim + peak
  },
}

/**
 * Height in roughly [-1, 1] for x, y in [-1, 1]. Deterministic. Exactly 0 on the border
 * so the patch meets the globe without a seam.
 */
export function heightField(kind: FeatureKind): (x: number, y: number) => number {
  const profile = profiles[kind]
  const seed = KIND_SEED[kind]
  return (x, y) => {
    const window = 1 - smoothstep(0.85, 1, Math.max(Math.abs(x), Math.abs(y)))
    const raw = profile(x, y, Math.hypot(x, y)) + NOISE_AMPLITUDE * fbm(x, y, seed)
    return raw * window
  }
}

/** A second, coarser surface drawn around a patch (the outer ring). The patch owns its geometry and textures. */
export interface TerrainLayer {
  geometry: BufferGeometry
  textures: { image: Texture; tint: Texture }
  edgeFade: number
  /**
   * Triangles (as an index count, from the start of the index) that can show while the layer inside this one is fully
   * opaque; the rest lie under it and can be left out of the draw. Absent means all of them.
   */
  openIndexCount?: number
}

export interface TerrainPatch {
  /** Vertices lie on the planet in world space, so no transform is needed. */
  geometry: BufferGeometry
  /** World units above MARS_RADIUS at the location's centre. */
  centerHeight: number
  /** Ground height in world units above MARS_RADIUS (exaggeration applied) at a point, or `null` outside the patch. */
  heightAt(latDeg: number, lonDeg: number): number | null
  /** Ground size of one imagery pixel in metres; `null` when the patch has no imagery. */
  metersPerPixel: number | null
  /** Photo and colour layers for a real-data patch. The patch owns them and the scene disposes them with it. */
  textures?: { image: Texture; tint: Texture }
  /** Fraction of the patch width faded out at each edge, so it melts into the globe. */
  edgeFade: number
  /** Lowest and highest real height in metres over the patch and its ring (geometry has `aHeight`), for elevation colours. */
  heightRange?: { min: number; max: number }
  /** Coarser surfaces around the patch, innermost first, when they were baked. Each sits under the one inside it. */
  rings?: TerrainLayer[]
  /** How far the widest ring reaches, for navigation (absent without a ring). */
  outer?: { latSpanDeg: number; edgeFade: number }
  /** Real ground height in metres (no exaggeration) from the patch, then each ring outward; null off all or when invented. */
  metresAt?(latDeg: number, lonDeg: number): number | null
  /** World units per metre of real height as drawn (exaggeration included). */
  worldPerMetre?: number
}

/** Edge fade of the procedural patch, matching its shader. */
export const PROCEDURAL_EDGE_FADE = 0.22

/** The seam where real elevation and imagery data will plug in later. */
export interface TerrainProvider {
  getPatch(loc: Location): Promise<TerrainPatch>
}

export class ProceduralTerrainProvider implements TerrainProvider {
  private readonly segments: number
  private readonly exaggeration: number

  constructor(opts: { segments?: number; exaggeration?: number } = {}) {
    const wanted = Math.max(2, Math.round(opts.segments ?? 160))
    this.segments = wanted + (wanted % 2) // even, so there is a centre vertex
    this.exaggeration = opts.exaggeration ?? 0.14
  }

  async getPatch(loc: Location): Promise<TerrainPatch> {
    const { segments } = this
    const n = segments + 1
    const field = heightField(loc.kind)
    const spanRad = loc.spanDeg * DEG
    const relief = spanRad * MARS_RADIUS * this.exaggeration
    const lonScale = 1 / Math.max(0.05, Math.cos(loc.lat * DEG))

    const positions = new Float32Array(n * n * 3)
    const uvs = new Float32Array(n * n * 2)
    const heights = new Float32Array(n * n)

    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = -1 + (2 * i) / segments
        const y = -1 + (2 * j) / segments
        const h = field(x, y)
        const lat = loc.lat + (y * loc.spanDeg) / 2
        const lon = loc.lon + ((x * loc.spanDeg) / 2) * lonScale
        const p = latLonToVector3(lat, lon, MARS_RADIUS + h * relief)
        const k = j * n + i
        positions.set([p.x, p.y, p.z], k * 3)
        uvs.set([i / segments, j / segments], k * 2)
        heights[k] = h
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
        // Counter-clockwise seen from above, so faces point away from the planet.
        indices.set([a, b, c, b, d, c], w)
        w += 6
      }
    }

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
    geometry.setAttribute('aHeight', new BufferAttribute(heights, 1))
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.computeVertexNormals()

    const lonHalf = (loc.spanDeg * lonScale) / 2
    const heightAt = (lat: number, lon: number): number | null => {
      const x = (lon - loc.lon) / lonHalf
      const y = (lat - loc.lat) / (loc.spanDeg / 2)
      return Math.abs(x) <= 1 && Math.abs(y) <= 1 ? field(x, y) * relief : null
    }
    return { geometry, centerHeight: field(0, 0) * relief, heightAt, metersPerPixel: null, edgeFade: PROCEDURAL_EDGE_FADE }
  }
}
