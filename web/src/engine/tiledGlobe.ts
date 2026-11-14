import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  ShaderMaterial,
  Texture,
  type Vector3,
} from 'three'
import { latLonToVector3 } from '../lib/geo'
import type { ImageryProvider } from './imagery'
import type { SunUniform } from './planet'
import { createReliefUniforms, RELIEF_GLSL, type ReliefUniforms } from './relief'
import { displayColor, PALETTE } from './shaders'
import { tileBounds, visibleTiles, zoomForDistance, type TileGrid, type TileId } from './tiles'

/**
 * Loads a tile picture. The texture's image must be un-flipped: its first row is the northern edge of the tile.
 * The signal aborts when the globe is disposed.
 */
export type TileTextureLoader = (url: string, signal: AbortSignal) => Promise<Texture>

const FADE_MS = 450
/** The zoom 0 backdrop and the finer tiles sit just above the procedural globe, whose facets are slightly coarser. */
const BACKDROP_SCALE = 1.001
const OVERLAY_SCALE = 1.0016
// Terrain patches use render order 1; imagery is drawn before them.
const BACKDROP_ORDER = 0.2
const OVERLAY_ORDER = 0.4

const key = ({ z, x, y }: TileId) => `${z}/${x}/${y}`
const smoothstep01 = (t: number) => t * t * (3 - 2 * t)

/** A patch of the unit sphere over a tile. Vertices are shared exactly with neighbouring tiles along every edge. */
export function tileGeometry(grid: TileGrid, id: TileId, segments: number): BufferGeometry {
  const b = tileBounds(grid, id)
  const n = segments + 1
  const positions = new Float32Array(n * n * 3)
  const uvs = new Float32Array(n * n * 2)
  for (let j = 0; j < n; j++) {
    // The last row and column use the bound itself, so a neighbour's first row or column matches bit for bit.
    const lat = j === segments ? b.latMin : b.latMax - ((b.latMax - b.latMin) * j) / segments
    for (let i = 0; i < n; i++) {
      const lon = i === segments ? b.lonMax : b.lonMin + ((b.lonMax - b.lonMin) * i) / segments
      const p = latLonToVector3(lat, lon, 1)
      const k = j * n + i
      positions.set([p.x, p.y, p.z], k * 3)
      uvs.set([i / segments, 1 - j / segments], k * 2)
    }
  }
  const indices = new Uint32Array(segments * segments * 6)
  let w = 0
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i
      const c = a + n
      // Rows run north to south and columns west to east, so a, c, b is counter-clockwise seen from outside.
      indices.set([a, c, a + 1, a + 1, c, c + 1], w)
      w += 6
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.setIndex(new BufferAttribute(indices, 1))
  return geometry
}

const vertex = /* glsl */ `
${RELIEF_GLSL}
varying vec2 vUv;
varying vec3 vDir;
varying vec3 vViewNormal;
void main() {
  vUv = uv;
  vec3 n = normalize(position); // on a sphere the normal is the position
  vDir = n;
  vViewNormal = normalize(normalMatrix * n);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(n * (1.0 + reliefHeight(n)), 1.0);
}
`

// Lit like the procedural globe, so a tile and the globe underneath look like one planet while a tile fades in.
const fragment = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSun;
uniform vec3 uHalo;
uniform float uOpacity;
uniform float uStrength;
varying vec2 vUv;
varying vec3 vDir;
varying vec3 vViewNormal;
${RELIEF_GLSL}
void main() {
  vec3 albedo = texture2D(uMap, vec2(vUv.x, 1.0 - vUv.y)).rgb; // the image is not flipped on upload
  // Tiles are only scaled, never rotated, so the object direction is the world direction.
  float ndl = dot(reliefNormal(normalize(vDir)), uSun);
  float diffuse = smoothstep(-0.12, 0.85, ndl);
  vec3 ambient = vec3(0.045, 0.07, 0.1);
  vec3 color = albedo * (ambient + diffuse * vec3(1.05, 1.0, 0.94));
  float rim = pow(1.0 - max(dot(normalize(vViewNormal), vec3(0.0, 0.0, 1.0)), 0.0), 3.0);
  color += uHalo * rim * 0.4 * (0.35 + 0.65 * diffuse) * uStrength;
  gl_FragColor = vec4(color, uOpacity);
}
`

type TileMesh = Mesh<BufferGeometry, ShaderMaterial>

interface Entry {
  id: TileId
  state: 'loading' | 'loaded' | 'failed'
  controller: AbortController
  lastUsed: number
  fade: number
  texture?: Texture
  mesh?: TileMesh
}

/**
 * Real imagery over the procedural globe. The zoom 0 tiles always sit over it as a backdrop, and finer tiles for the
 * camera's distance are drawn above them. Layers are never stitched: a finer tile fades in over the coarser one.
 * Tiles that fail to load are skipped for good and the globe underneath shows through.
 */
export class TiledGlobe {
  readonly group = new Group()
  private readonly entries = new Map<string, Entry>()
  private wanted: TileId[] = []
  private wantedKeys = new Set<string>()
  private inFlight = 0
  private failed = 0
  private tick = 0
  private lastNow: number | null = null
  private disposed = false
  private readonly strength = { value: 1 }
  private readonly maxConcurrent: number
  private readonly maxTiles: number
  private readonly load: TileTextureLoader
  private readonly provider: ImageryProvider
  private readonly sun: SunUniform
  private readonly relief: ReliefUniforms

  constructor(
    provider: ImageryProvider,
    sun: SunUniform,
    load?: TileTextureLoader,
    opts: { maxConcurrent?: number; maxTiles?: number; maxTextureSize?: number; relief?: ReliefUniforms } = {},
  ) {
    this.provider = provider
    this.sun = sun
    this.relief = opts.relief ?? createReliefUniforms()
    this.load = load ?? imageTextureLoader(opts.maxTextureSize ?? 4096)
    this.maxConcurrent = Math.max(1, opts.maxConcurrent ?? 6)
    this.maxTiles = Math.max(1, opts.maxTiles ?? 128)
  }

  get stats(): { loaded: number; failed: number; pending: number } {
    let loaded = 0
    for (const e of this.entries.values()) if (e.state === 'loaded') loaded++
    return { loaded, failed: this.failed, pending: this.inFlight }
  }

  /** Scales the limb glow, matching the globe's own, which fades as the camera descends. */
  setStrength(value: number): void {
    this.strength.value = value
  }

  update(cameraPosition: Vector3, now: number = performance.now()): void {
    if (this.disposed) return
    this.tick++
    const dt = this.lastNow === null ? 0 : Math.min(Math.max(now - this.lastNow, 0), 100)
    this.lastNow = now

    const zoom = zoomForDistance(this.provider, cameraPosition.length())
    const direction = cameraPosition.clone().normalize()
    const finer =
      zoom > 0
        ? visibleTiles(this.provider, zoom, cameraPosition)
            .map((id) => {
              const b = tileBounds(this.provider, id)
              const centre = latLonToVector3((b.latMin + b.latMax) / 2, (b.lonMin + b.lonMax) / 2, 1)
              return { id, closeness: direction.dot(centre) }
            })
            .sort((a, b) => b.closeness - a.closeness)
            .map((t) => t.id)
        : []
    // Never want more than can be kept, nearest first, or the cache would evict tiles that are on screen.
    this.wanted = [...visibleTiles(this.provider, 0, cameraPosition), ...finer].slice(0, this.maxTiles)
    this.wantedKeys = new Set(this.wanted.map(key))

    for (const [k, entry] of this.entries) {
      const mesh = entry.mesh
      if (!mesh) continue
      const shown = this.wantedKeys.has(k)
      mesh.visible = shown
      if (!shown) continue
      entry.lastUsed = this.tick
      entry.fade = Math.min(1, entry.fade + dt / FADE_MS)
      mesh.material.uniforms.uOpacity.value = smoothstep01(entry.fade)
    }
    this.pump()
  }

  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) {
      entry.controller.abort()
      this.release(entry)
    }
    this.entries.clear()
  }

  private pump(): void {
    for (const id of this.wanted) {
      if (this.inFlight >= this.maxConcurrent) return
      if (!this.entries.has(key(id))) void this.fetchTile(id)
    }
  }

  private async fetchTile(id: TileId): Promise<void> {
    const entry: Entry = { id, state: 'loading', controller: new AbortController(), lastUsed: this.tick, fade: 0 }
    const url = this.provider.tileUrl(id.z, id.x, id.y)
    this.entries.set(key(id), entry)
    this.inFlight++

    let texture: Texture
    try {
      texture = await this.load(url, entry.controller.signal)
    } catch (error) {
      this.inFlight--
      if (this.disposed) return
      entry.state = 'failed'
      this.failed++
      console.warn(`Imagery tile failed to load, using the procedural globe there: ${url}`, error)
      this.pump()
      return
    }

    this.inFlight--
    if (this.disposed) {
      texture.dispose()
      return
    }
    entry.texture = texture
    entry.mesh = this.createMesh(id, texture)
    entry.mesh.visible = this.wantedKeys.has(key(id))
    entry.state = 'loaded'
    this.group.add(entry.mesh)
    this.evict()
    this.pump()
  }

  private createMesh(id: TileId, texture: Texture): TileMesh {
    const backdrop = id.z === 0
    // About a degree a facet, so the raised relief has the same outline on every zoom level.
    const segments = Math.max(16, Math.min(192, Math.ceil(360 / 2 ** id.z / this.provider.columns(0))))
    const material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false, // the globe underneath writes depth; this must not, or it would hide sunken terrain
      polygonOffset: true,
      polygonOffsetFactor: backdrop ? -1 : -2,
      polygonOffsetUnits: backdrop ? -1 : -2,
      uniforms: {
        uMap: { value: texture },
        uSun: this.sun,
        uHalo: { value: displayColor(PALETTE.halo) },
        uOpacity: { value: 0 },
        uStrength: this.strength,
        ...this.relief,
      },
    })
    const mesh = new Mesh(tileGeometry(this.provider, id, segments), material)
    mesh.scale.setScalar(backdrop ? BACKDROP_SCALE : OVERLAY_SCALE)
    mesh.renderOrder = backdrop ? BACKDROP_ORDER : OVERLAY_ORDER
    return mesh
  }

  /** Lets go of the least recently used tiles that are not on screen until the cache fits. */
  private evict(): void {
    const loaded = [...this.entries.entries()].filter(([, e]) => e.state === 'loaded')
    let excess = loaded.length - this.maxTiles
    if (excess <= 0) return
    const spare = loaded.filter(([k]) => !this.wantedKeys.has(k)).sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    for (const [k, entry] of spare) {
      if (excess-- <= 0) break
      this.release(entry)
      this.entries.delete(k)
    }
  }

  private release(entry: Entry): void {
    if (entry.mesh) {
      this.group.remove(entry.mesh)
      entry.mesh.geometry.dispose()
      entry.mesh.material.dispose()
      entry.mesh = undefined
    }
    entry.texture?.dispose()
    entry.texture = undefined
  }
}

/** Fetches a picture and uploads it un-flipped, shrunk to fit the GPU's largest texture if it is bigger. */
export function imageTextureLoader(maxTextureSize: number): TileTextureLoader {
  return async (url, signal) => {
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
    const blob = await response.blob()
    let bitmap = await createImageBitmap(blob)
    const largest = Math.max(bitmap.width, bitmap.height)
    if (largest > maxTextureSize) {
      const scale = maxTextureSize / largest
      const resized = await createImageBitmap(bitmap, {
        resizeWidth: Math.round(bitmap.width * scale),
        resizeHeight: Math.round(bitmap.height * scale),
        resizeQuality: 'high',
      })
      bitmap.close()
      bitmap = resized
    }
    const texture = new Texture(bitmap)
    texture.flipY = false // an ImageBitmap cannot be flipped on upload; the shader flips v instead
    texture.generateMipmaps = true
    texture.minFilter = LinearMipmapLinearFilter
    texture.needsUpdate = true
    return texture
  }
}
