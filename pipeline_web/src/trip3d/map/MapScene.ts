import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { clamp, DEG } from '../lib/math'
import type { SiteImages, SiteTextures, SiteData } from '../lib/sitepack'
import { SITEPACK_URL } from '../lib/sitepack'
import { inside, sampleGrid, siteElevation, type Grid, type Site } from '../lib/terrain'
import type { Raster } from '../lib/textures'

export interface Point {
  x: number
  y: number
}

export interface MapMarker extends Point {
  label: string
  title: string
  kind: 'landing' | 'rover' | 'start' | 'end' | 'feature' | 'hover' | 'risk-high' | 'risk-medium' | 'risk-info'
  /** Clickable markers report this id through onMarker. */
  id?: string
  selected?: boolean
}

export interface MapOverlays {
  walk: boolean
  radiation: boolean
}

/** Sun direction for lighting; null = standard map lighting from the north-west. */
export type SunAngles = { el: number; az: number } | null

export interface MapSceneCallbacks {
  onModeChange?: (is3d: boolean) => void
  onScale?: (pxPerKm: number, tilted: boolean) => void
  onInteract?: () => void
  /** Ground point under the cursor / last tap (km), null when off the map. */
  onProbe?: (p: Point | null) => void
  /** Click / tap on the ground (no drag). */
  onTap?: (p: Point) => void
  /** Click on a marker that has an id. */
  onMarker?: (id: string) => void
}

const MAX_PITCH = 60
/** Deepest zoom: about 0.4 km of ground across the screen height (the scale bar reaches 50 m). */
const MAX_ZOOM = 160
const START_ZOOM = 4
const FOV = 35
const PATH_LIFT = 0.006 // km
/** Coarser levels sit a few metres under the finer ones so seams never z-fight. */
const LIFT = { outer: -0.03, wide: -0.008, region: -0.004, core: 0 }
const OFFSET = { outer: 1, wide: 0, region: -1, core: -2 }
/** Load 1 m HiRISE tiles once a screen pixel covers less than this much ground (core image is ~3.5 m/px). */
const TILE_M_PER_PX = 3
const TILE_SEGMENTS = 48
const MAX_TILES = 80
const TAP_SLOP = 5 // px
/** Degrees of rotation per pixel of sideways two-finger swipe (low on purpose: rotating by accident is disorienting). */
const ROTATE_PER_PX = 0.06

const UI_SELECTOR = 'button, input, label, select, a, [data-map-ui]'
const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180

/**
 * three.js scene for the real Jezero terrain.
 * Coordinates: x = km east, z = km south, y = km up (× relief exaggeration).
 * Three nested meshes — HiRISE inside CTX inside HRSC–MOLA, each with its own image —
 * and the view is clamped so the edge of the data never shows.
 * `pitch` tilts (0 = top-down), `heading` rotates.
 */
export class MapScene {
  private readonly container: HTMLElement
  private readonly labels: HTMLElement
  private readonly site: Site
  private readonly cb: MapSceneCallbacks

  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 1500)
  private readonly world = new THREE.Group()
  private readonly sun = new THREE.DirectionalLight(0xfff1e0, 3)
  private readonly hemi = new THREE.HemisphereLight(0xe2b48a, 0x3b2216, 0.6)
  private readonly fog = new THREE.Fog(0xc39068, 1000, 2000)
  private readonly walkOverlays: THREE.Mesh[] = []
  private readonly radiationOverlays: THREE.Mesh[] = []
  private readonly sunDir = new THREE.Vector3(0, 1, 0)
  private readonly tiles = new Map<string, { mesh: THREE.Mesh; used: number }>()
  private readonly tilesLoading = new Set<string>()
  private tileMaterialBase: THREE.MeshStandardMaterial | null = null
  private readonly lines = new Map<string, { lines: Line2[]; materials: LineMaterial[] }>()
  private flight: { from: { x: number; y: number; z: number; p: number }; to: { x: number; y: number; z: number; p: number }; t: number } | null = null
  private markers: { el: HTMLElement; local: THREE.Vector3 }[] = []
  private readonly disposables: { dispose(): void }[] = []
  private readonly cleanup: (() => void)[] = []
  private readonly raycaster = new THREE.Raycaster()

  private width = 1
  private height = 1
  private pitch = 0
  private targetPitch = 0
  private heading = 0
  private targetHeading = 0
  private zoom = START_ZOOM
  private cx: number
  private cy: number
  private exaggeration = 2
  private sunAngles: SunAngles = null

  private dirty = true
  private raf = 0
  private lastTime = 0
  private lastIs3d = false
  private lastScale = 0
  private interacted = false
  private probeAt: { x: number; y: number } | null | undefined = undefined
  private tapAt: { x: number; y: number } | null = null

  constructor(
    container: HTMLElement,
    labels: HTMLElement,
    site: Site,
    textures: SiteTextures,
    images: SiteImages,
    start: Point,
    cb: MapSceneCallbacks = {},
  ) {
    this.container = container
    this.labels = labels
    this.site = site
    this.cb = cb
    this.cx = start.x
    this.cy = start.y
    this.camera.far = Math.max(1500, site.outer.width * 4)

    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    r.outputColorSpace = THREE.SRGBColorSpace
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = 1.1
    r.shadowMap.enabled = true
    r.shadowMap.type = THREE.PCFSoftShadowMap
    r.shadowMap.autoUpdate = true
    r.domElement.className = 'map-canvas'
    container.prepend(r.domElement)
    this.renderer = r

    this.scene.fog = this.fog
    this.scene.add(this.world, this.hemi, this.sun, this.sun.target)

    // Each level has its own image, mapped through uv1 (image-normalised); overlays use uv.
    const holes: Record<Grid['key'], Grid | undefined> = { outer: site.wide, wide: site.region, region: site.core, core: undefined }
    for (const g of site.levels) {
      const photo = new THREE.Texture(images[g.key])
      photo.flipY = false
      photo.channel = 1
      photo.colorSpace = THREE.SRGBColorSpace
      photo.anisotropy = r.capabilities.getMaxAnisotropy()
      photo.needsUpdate = true
      this.disposables.push(photo)
      const geo = this.buildGeometry(g, holes[g.key])
      const offset = OFFSET[g.key]
      const lift = LIFT[g.key]
      const mat = new THREE.MeshStandardMaterial({
        map: photo,
        roughness: 0.97,
        metalness: 0,
        polygonOffset: offset !== 0,
        polygonOffsetFactor: offset / 2,
        polygonOffsetUnits: offset,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.y = lift
      mesh.castShadow = mesh.receiveShadow = true
      this.world.add(mesh)
      this.disposables.push(geo, mat)
      this.walkOverlays.push(this.overlay(geo, textures.walk[g.key], lift, offset))
      this.radiationOverlays.push(this.overlay(geo, textures.radiation[g.key], lift, offset))
    }

    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.02
    this.applyLighting()

    this.bindEvents()
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(container)
    this.cleanup.push(() => ro.disconnect())
    this.resize()
    this.raf = requestAnimationFrame(this.tick)
  }

  // ---------------------------------------------------------------- public API

  setMode(is3d: boolean) {
    this.setPitch(is3d ? MAX_PITCH : 0)
  }

  rotateBy(deg: number) {
    this.targetHeading += deg
    this.dirty = true
  }

  resetNorth() {
    this.heading = wrapDeg(this.heading)
    this.targetHeading = 0
    this.dirty = true
  }

  zoomBy(factor: number) {
    this.setZoom(this.zoom * factor)
  }

  flyTo(p: Point) {
    this.startFlight(p.x, p.y, this.zoom, this.targetPitch)
  }

  /** Animate the camera to frame these points (e.g. a planned route), slightly tilted. */
  fitBounds(points: Point[], pitch = 35) {
    if (!points.length) return
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const p of points) {
      x0 = Math.min(x0, p.x)
      y0 = Math.min(y0, p.y)
      x1 = Math.max(x1, p.x)
      y1 = Math.max(y1, p.y)
    }
    // Rotated view: fit the bbox's half-diagonal into the shorter half-side of the screen.
    const half = Math.max(0.25, Math.hypot(x1 - x0, y1 - y0) / 2) * 1.25
    const t = Math.tan((FOV / 2) * DEG)
    const d = half / (t * Math.min(1, this.width / this.height))
    this.startFlight((x0 + x1) / 2, (y0 + y1) / 2, this.fitDistance() / d, pitch)
  }

  private startFlight(x: number, y: number, zoom: number, pitch: number) {
    this.flight = {
      from: { x: this.cx, y: this.cy, z: this.zoom, p: this.pitch },
      to: { x, y, z: clamp(zoom, 1, MAX_ZOOM), p: clamp(pitch, 0, MAX_PITCH) },
      t: 0,
    }
    this.targetPitch = this.flight.to.p
    this.emitMode()
    this.dirty = true
  }

  setExaggeration(v: number) {
    this.exaggeration = v
    this.dirty = true
  }

  setOverlays(o: MapOverlays) {
    for (const m of this.walkOverlays) m.visible = o.walk
    for (const m of this.radiationOverlays) m.visible = o.radiation
    this.dirty = true
  }

  /** Planned walking route (null hides it). */
  setRoute(points: Point[] | null) {
    this.setLine('route', points, [
      [0x1b1411, 7, 4, 0.6],
      [0xff8a3d, 4, 5, 1],
    ])
  }

  /** Coloured stretches drawn over the route (risk areas). */
  setHighlights(runs: { points: Point[]; color: number }[]) {
    for (let i = 0; i < this.highlightCount; i++) this.setLine(`hl:${i}`, null, [])
    runs.forEach((r, i) => this.setLine(`hl:${i}`, r.points, [
      [0x1b1411, 9, 6, 0.55],
      [r.color, 6, 7, 1],
    ]))
    this.highlightCount = runs.length
  }

  private highlightCount = 0

  setSun(sun: SunAngles) {
    this.sunAngles = sun
    this.applyLighting()
  }

  /** Rover path draped on the terrain (null hides it). */
  setPath(points: Point[] | null) {
    this.setLine('rover', points, [
      [0x1b1411, 5, 2, 0.55],
      [0xf5f1e8, 2.5, 3, 1],
    ])
  }

  /** Draped line built from strokes [color, width px, renderOrder, opacity], drawn back to front. */
  private setLine(name: string, points: Point[] | null, strokes: [number, number, number, number][]) {
    const old = this.lines.get(name)
    if (old) {
      for (const l of old.lines) {
        this.world.remove(l)
        l.geometry.dispose()
      }
      old.materials.forEach((m) => m.dispose())
      this.lines.delete(name)
    }
    if (points && points.length > 1) {
      const pos: number[] = []
      for (const p of points) pos.push(p.x, this.localY(p) + PATH_LIFT, p.y)
      const set = { lines: [] as Line2[], materials: [] as LineMaterial[] }
      for (const [color, width, order, opacity] of strokes) {
        const g = new LineGeometry()
        g.setPositions(pos)
        const m = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthTest: true, depthWrite: false })
        m.resolution.set(this.width, this.height)
        const line = new Line2(g, m)
        line.renderOrder = order
        set.materials.push(m)
        set.lines.push(line)
        this.world.add(line)
      }
      this.lines.set(name, set)
    }
    this.dirty = true
  }

  setMarkers(markers: MapMarker[]) {
    this.labels.replaceChildren()
    this.markers = markers.map((m) => {
      const el = document.createElement('div')
      el.className = `map-marker map-marker--${m.kind}${m.selected ? ' is-selected' : ''}`
      el.title = m.title
      if (m.id) {
        const id = m.id
        el.dataset.mapUi = ''
        el.classList.add('is-clickable')
        el.addEventListener('click', (e) => { e.stopPropagation(); this.cb.onMarker?.(id) })
      }
      const pin = document.createElement('span')
      pin.className = 'map-marker__pin'
      pin.textContent = m.label
      const stem = document.createElement('span')
      stem.className = 'map-marker__stem'
      el.append(stem, pin)
      this.labels.appendChild(el)
      return { el, local: new THREE.Vector3(m.x, this.localY(m), m.y) }
    })
    this.dirty = true
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.raf = -1
    this.cleanup.forEach((fn) => fn())
    for (const key of [...this.tiles.keys()]) this.dropTile(key)
    for (const set of this.lines.values()) {
      set.lines.forEach((l) => l.geometry.dispose())
      set.materials.forEach((m) => m.dispose())
    }
    this.disposables.forEach((d) => d.dispose())
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.labels.replaceChildren()
  }

  // ---------------------------------------------------------------- building

  private localY(p: Point) {
    return (siteElevation(this.site, p.x, p.y) - this.site.baseH) / 1000
  }

  private dataTexture(r: Raster) {
    const tex = new THREE.DataTexture(r.data, r.w, r.h, THREE.RGBAFormat, THREE.UnsignedByteType)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.magFilter = THREE.LinearFilter
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.generateMipmaps = true
    tex.needsUpdate = true
    this.disposables.push(tex)
    return tex
  }

  private overlay(geo: THREE.BufferGeometry, r: Raster, lift: number, offset: number) {
    const mat = new THREE.MeshStandardMaterial({
      map: this.dataTexture(r),
      transparent: true,
      depthWrite: false,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: offset / 2 - 1,
      polygonOffsetUnits: offset - 4,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.y = lift
    mesh.receiveShadow = true
    mesh.visible = false
    mesh.renderOrder = 1
    this.world.add(mesh)
    this.disposables.push(mat)
    return mesh
  }

  /** Grid mesh. uv = grid-local (overlays), uv1 = normalised to the level's image. */
  private buildGeometry(g: Grid, hole?: Grid) {
    const { nx, ny, cell, elev, x0, y0 } = g
    const im = this.site.meta.levels[g.key].image
    const base = this.site.baseH
    const pos = new Float32Array(nx * ny * 3)
    const uv = new Float32Array(nx * ny * 2)
    const uv1 = new Float32Array(nx * ny * 2)
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i
        const x = x0 + i * cell
        const y = y0 + j * cell
        pos.set([x, (elev[k] - base) / 1000, y], k * 3)
        uv.set([i / (nx - 1), j / (ny - 1)], k * 2)
        uv1.set([(x - im.x0) / (im.x1 - im.x0), (y - im.y0) / (im.y1 - im.y0)], k * 2)
      }
    }
    // Skip quads fully under the detailed patch, keeping one cell of overlap so the seam has no cracks.
    const covered = (i: number, j: number) => {
      if (!hole) return false
      const x = x0 + i * cell
      const y = y0 + j * cell
      return x >= hole.x0 + cell && y >= hole.y0 + cell && x <= hole.x0 + hole.width - cell && y <= hole.y0 + hole.height - cell
    }
    const idx: number[] = []
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        if (covered(i, j) && covered(i + 1, j) && covered(i, j + 1) && covered(i + 1, j + 1)) continue
        const a = j * nx + i
        idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
    geo.computeVertexNormals()
    return geo
  }

  private applyLighting() {
    // The orbital images already contain their own shading, so the standard map light is a soft,
    // high light with no cast shadows. Shadows only appear with the Sunlight layer (real sun angle).
    const { el, az } = this.sunAngles ?? { el: 65, az: 315 }
    const day = clamp(el / 10, 0, 1)
    const lightEl = Math.max(el, 2) * DEG
    this.sunDir.set(Math.sin(az * DEG) * Math.cos(lightEl), Math.sin(lightEl), -Math.cos(az * DEG) * Math.cos(lightEl))
    if (this.sunAngles) {
      this.sun.intensity = 0.1 + 2.6 * day
      this.sun.color.setHSL(0.08, 0.3 + 0.45 * (1 - day), 0.82 + 0.1 * day)
      this.hemi.intensity = 0.12 + 0.55 * day
    } else {
      this.sun.intensity = 1.25
      this.sun.color.setHSL(0.08, 0.15, 0.92)
      this.hemi.intensity = 1.5
    }
    this.sun.castShadow = !!this.sunAngles
    this.dirty = true
  }

  // ---------------------------------------------------------------- close-zoom tiles

  /** Show 1 m HiRISE tiles around the view centre when zoomed in far enough; load missing ones. */
  private updateTiles(now: number) {
    const T = this.site.meta.levels.core.tiles
    if (!T) return
    const pxPerKm = this.height / (2 * this.viewDistance() * Math.tan((FOV / 2) * DEG))
    const mPerPx = 1000 / (pxPerKm * this.renderer.getPixelRatio())
    const want = new Set<string>()
    if (mPerPx < TILE_M_PER_PX) {
      const r = Math.min(this.halfDiagonal() * (1 + (this.pitch / MAX_PITCH) * 1.5), 3)
      const tx0 = Math.max(0, Math.floor((this.cx - r - T.x0) / T.km))
      const tx1 = Math.min(T.nx - 1, Math.floor((this.cx + r - T.x0) / T.km))
      const ty0 = Math.max(0, Math.floor((this.cy - r - T.y0) / T.km))
      const ty1 = Math.min(T.ny - 1, Math.floor((this.cy + r - T.y0) / T.km))
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) want.add(`${tx}_${ty}`)
    }
    for (const [key, t] of this.tiles) {
      t.mesh.visible = want.has(key)
      if (t.mesh.visible) t.used = now
    }
    for (const key of want) if (!this.tiles.has(key)) this.loadTile(key)
    if (this.tiles.size > MAX_TILES) {
      const old = [...this.tiles].filter(([k]) => !want.has(k)).sort((a, b) => a[1].used - b[1].used)
      for (const [k] of old.slice(0, this.tiles.size - MAX_TILES)) this.dropTile(k)
    }
  }

  private loadTile(key: string) {
    const T = this.site.meta.levels.core.tiles
    if (!T || this.tilesLoading.has(key) || this.tilesLoading.size >= 6) return
    this.tilesLoading.add(key)
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      this.tilesLoading.delete(key)
      if (this.raf === -1) return
      const [tx, ty] = key.split('_').map(Number)
      const tex = new THREE.Texture(img)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
      tex.needsUpdate = true
      this.tileMaterialBase ??= new THREE.MeshStandardMaterial({ roughness: 0.97, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -3 })
      const mat = this.tileMaterialBase.clone()
      mat.map = tex
      const mesh = new THREE.Mesh(this.tileGeometry(T.x0 + tx * T.km, T.y0 + ty * T.km, T.km), mat)
      mesh.receiveShadow = mesh.castShadow = true
      mesh.visible = false
      this.world.add(mesh)
      this.tiles.set(key, { mesh, used: 0 })
      this.dirty = true
    }
    img.onerror = () => this.tilesLoading.delete(key)
    img.src = `${SITEPACK_URL}${T.dir}/${key}.jpg`
  }

  private dropTile(key: string) {
    const t = this.tiles.get(key)
    if (!t) return
    this.world.remove(t.mesh)
    t.mesh.geometry.dispose()
    const m = t.mesh.material as THREE.MeshStandardMaterial
    m.map?.dispose()
    m.dispose()
    this.tiles.delete(key)
  }

  /** Square patch with vertices exactly on the tile edges; normals from the DEM so neighbours match. */
  private tileGeometry(x0: number, y0: number, km: number) {
    const n = TILE_SEGMENTS
    const step = km / n
    const base = this.site.baseH
    const pos = new Float32Array((n + 1) * (n + 1) * 3)
    const nrm = new Float32Array((n + 1) * (n + 1) * 3)
    const uv = new Float32Array((n + 1) * (n + 1) * 2)
    const h = (x: number, y: number) => siteElevation(this.site, x, y) / 1000
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const k = j * (n + 1) + i
        const x = x0 + i * step
        const y = y0 + j * step
        pos.set([x, h(x, y) - base / 1000, y], k * 3)
        const dx = (h(x + step, y) - h(x - step, y)) / (2 * step)
        const dy = (h(x, y + step) - h(x, y - step)) / (2 * step)
        const l = Math.hypot(dx, 1, dy)
        nrm.set([-dx / l, 1 / l, -dy / l], k * 3)
        uv.set([i / n, 1 - j / n], k * 2)
      }
    }
    const idx: number[] = []
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i
        idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    geo.setIndex(idx)
    return geo
  }

  // ---------------------------------------------------------------- view

  private setPitch(p: number) {
    this.targetPitch = clamp(p, 0, MAX_PITCH)
    this.dirty = true
    this.emitMode()
  }

  private setZoom(z: number) {
    this.zoom = clamp(z, 1, MAX_ZOOM)
    this.clampCenter()
    this.dirty = true
  }

  /** Half-diagonal of the visible ground (km); the view may be rotated, so use the diagonal. */
  private halfDiagonal() {
    return this.viewDistance() * Math.tan((FOV / 2) * DEG) * Math.hypot(this.width / this.height, 1)
  }

  /** Zoom 1 = furthest out: the rotated view still fits inside the data frame. */
  private fitDistance() {
    const r = this.site.wide
    const room = (Math.min(r.width, r.height) / 2) * 0.96
    return room / (Math.tan((FOV / 2) * DEG) * Math.hypot(this.width / this.height, 1))
  }

  private viewDistance() {
    return this.fitDistance() / this.zoom
  }

  private clampCenter() {
    const r = this.site.wide
    const half = Math.min(this.halfDiagonal(), r.width / 2, r.height / 2)
    this.cx = clamp(this.cx, r.x0 + half, r.x0 + r.width - half)
    this.cy = clamp(this.cy, r.y0 + half, r.y0 + r.height - half)
  }

  private azimuth() {
    return -this.heading * DEG
  }

  private pan(dxPx: number, dyPx: number) {
    const kmPerPx = (2 * this.viewDistance() * Math.tan((FOV / 2) * DEG)) / this.height
    const A = this.azimuth()
    const stretch = 1 / Math.max(Math.cos(this.pitch * DEG), 0.45)
    const dx = dxPx * kmPerPx
    const dy = dyPx * kmPerPx * stretch
    this.cx += -dx * Math.cos(A) - dy * Math.sin(A)
    this.cy += dx * Math.sin(A) - dy * Math.cos(A)
    this.clampCenter()
    this.dirty = true
  }

  private updateCamera() {
    const t = this.pitch / MAX_PITCH
    this.world.scale.y = this.exaggeration * (0.35 + 0.65 * t)
    this.world.updateMatrixWorld()

    const p = this.pitch * DEG
    const A = this.azimuth()
    const d = this.viewDistance()
    // Pivot at the smooth (200 m) ground height under the centre, so panning doesn't jitter.
    const w = this.site.wide
    const ty = ((sampleGrid(w, w.elev, this.cx, this.cy) - this.site.baseH) / 1000) * this.world.scale.y
    this.camera.position.set(this.cx + d * Math.sin(p) * Math.sin(A), ty + d * Math.cos(p), this.cy + d * Math.sin(p) * Math.cos(A))
    this.camera.up.set(-Math.sin(A), 0, -Math.cos(A))
    this.camera.lookAt(this.cx, ty, this.cy)
    this.camera.near = Math.max(0.01, d * 0.02)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()

    // Haze once tilted, fully hazy before the edge of the data.
    if (t > 0.05) {
      const r = this.site.outer
      const room = Math.min(this.cx - r.x0, r.x0 + r.width - this.cx, this.cy - r.y0, r.y0 + r.height - this.cy)
      this.fog.far = Math.max(d * 2, d * Math.sin(p) + room * 0.9)
      this.fog.near = Math.max(d * 0.85, this.fog.far * 0.45)
    } else {
      this.fog.near = Math.max(1000, d * 10)
      this.fog.far = Math.max(2000, d * 20)
    }
    this.updateShadow(d)
    this.container.style.setProperty('--tilt', t.toFixed(3))
    this.container.style.setProperty('--heading', `${this.heading.toFixed(2)}deg`)
  }

  private updateShadow(d: number) {
    if (!this.sun.castShadow) return
    const ext = clamp(this.halfDiagonal() * (1 + this.pitch / MAX_PITCH), 0.5, 400)
    const cam = this.sun.shadow.camera
    cam.left = cam.bottom = -ext
    cam.right = cam.top = ext
    cam.near = 1
    cam.far = 100 + d
    cam.updateProjectionMatrix()
    this.sun.target.position.set(this.cx, 0, this.cy)
    this.sun.position.set(this.cx + this.sunDir.x * 50, this.sunDir.y * 50, this.cy + this.sunDir.z * 50)
    this.sun.target.updateMatrixWorld()
  }

  private updateMarkers() {
    const t = this.pitch / MAX_PITCH
    const v = new THREE.Vector3()
    for (const m of this.markers) {
      v.copy(m.local).applyMatrix4(this.world.matrixWorld).project(this.camera)
      const visible = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2
      m.el.style.display = visible ? '' : 'none'
      if (!visible) continue
      m.el.style.transform = `translate(${(((v.x + 1) / 2) * this.width).toFixed(1)}px, ${(((1 - v.y) / 2) * this.height).toFixed(1)}px)`
      m.el.style.setProperty('--stem', `${(t * 30).toFixed(1)}px`)
    }
  }

  /** March a ray from the camera through a screen point until it meets the terrain. */
  private pick(clientX: number, clientY: number): Point | null {
    const rect = this.container.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
    const { origin: o, direction: d } = this.raycaster.ray
    if (d.y >= 0) return null
    const site = this.site
    const sy = this.world.scale.y
    const groundY = (x: number, z: number) => ((siteElevation(site, x, z) - site.baseH) / 1000) * sy
    const topY = ((Math.max(...site.levels.map((g) => g.maxH)) - site.baseH) / 1000) * sy
    const step = 0.004 + this.viewDistance() * 0.0008
    let s = Math.max(0, (o.y - topY) / -d.y)
    const sEnd = (o.y + 0.1) / -d.y
    let prev = s
    for (; s <= sEnd; s += step) {
      const x = o.x + d.x * s
      const z = o.z + d.z * s
      if (inside(site.outer, x, z) && o.y + d.y * s <= groundY(x, z)) {
        let lo = prev
        let hi = s
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2
          if (o.y + d.y * mid <= groundY(o.x + d.x * mid, o.z + d.z * mid)) hi = mid
          else lo = mid
        }
        return { x: o.x + d.x * hi, y: o.z + d.z * hi }
      }
      prev = s
    }
    return null
  }

  private emitMode() {
    const is3d = this.targetPitch > MAX_PITCH / 2
    if (is3d !== this.lastIs3d) {
      this.lastIs3d = is3d
      this.cb.onModeChange?.(is3d)
    }
  }

  private emitScale() {
    const pxPerKm = this.height / (2 * this.viewDistance() * Math.tan((FOV / 2) * DEG))
    if (Math.abs(pxPerKm - this.lastScale) / pxPerKm > 0.005) {
      this.lastScale = pxPerKm
      this.cb.onScale?.(pxPerKm, this.pitch > 0.5)
    }
  }

  private resize() {
    this.width = Math.max(1, this.container.clientWidth)
    this.height = Math.max(1, this.container.clientHeight)
    this.renderer.setSize(this.width, this.height, false)
    this.camera.aspect = this.width / this.height
    this.camera.updateProjectionMatrix()
    for (const set of this.lines.values()) set.materials.forEach((m) => m.resolution.set(this.width, this.height))
    this.lastScale = 0
    this.setZoom(this.zoom)
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const dt = Math.min(0.05, (now - (this.lastTime || now)) / 1000)
    this.lastTime = now
    const ease = 1 - Math.exp(-dt * 8)
    if (this.flight) {
      const f = this.flight
      f.t = Math.min(1, f.t + dt / 1.2)
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2
      this.cx = f.from.x + (f.to.x - f.from.x) * e
      this.cy = f.from.y + (f.to.y - f.from.y) * e
      this.zoom = Math.exp(Math.log(f.from.z) + (Math.log(f.to.z) - Math.log(f.from.z)) * e)
      this.pitch = this.targetPitch = f.from.p + (f.to.p - f.from.p) * e
      this.clampCenter()
      if (f.t >= 1) this.flight = null
      this.dirty = true
    }
    const dp = this.targetPitch - this.pitch
    if (dp !== 0) {
      this.pitch = Math.abs(dp) < 0.05 ? this.targetPitch : this.pitch + dp * ease
      this.dirty = true
    }
    const dh = this.targetHeading - this.heading
    if (dh !== 0) {
      this.heading = Math.abs(dh) < 0.05 ? this.targetHeading : this.heading + dh * ease
      this.dirty = true
    }
    if (this.dirty) {
      this.dirty = false
      this.updateCamera()
      this.updateTiles(now)
      this.renderer.render(this.scene, this.camera)
      this.updateMarkers()
      this.emitScale()
    }
    if (this.tapAt) {
      const p = this.pick(this.tapAt.x, this.tapAt.y)
      this.tapAt = null
      if (p) this.cb.onTap?.(p)
    }
    if (this.probeAt !== undefined) {
      const at = this.probeAt
      this.probeAt = undefined
      this.cb.onProbe?.(at ? this.pick(at.x, at.y) : null)
    }
  }

  // ---------------------------------------------------------------- input

  private interact() {
    this.flight = null
    if (this.interacted) return
    this.interacted = true
    this.cb.onInteract?.()
  }

  private bindEvents() {
    const el = this.container
    const on = <K extends string>(type: K, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts)
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, opts))
    }
    const isUi = (target: EventTarget | null) => target instanceof Element && !!target.closest(UI_SELECTOR)

    // Trackpad, the usual way: two-finger scroll and pinch (ctrl + wheel) zoom; a clearly sideways swipe rotates
    // slowly; shift + scroll tilts. A mouse wheel zooms.
    on(
      'wheel',
      (e: WheelEvent) => {
        if (isUi(e.target)) return
        e.preventDefault()
        const k = e.deltaMode === 1 ? 16 : 1
        const dx = e.deltaX * k, dy = e.deltaY * k
        if (e.ctrlKey) this.setZoom(this.zoom * Math.exp(-dy * 0.01))
        else if (e.shiftKey) this.setPitch(this.targetPitch + (dy || dx) * 0.15)
        else if (Math.abs(dx) > 2 * Math.abs(dy)) this.rotateBy(-dx * ROTATE_PER_PX)
        else this.setZoom(this.zoom * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.0025))
        this.interact()
      },
      { passive: false },
    )

    // Safari desktop pinch / rotate
    let gesture = { zoom: 1, rotation: 0 }
    on('gesturestart', (e: Event & { rotation: number }) => {
      e.preventDefault()
      gesture = { zoom: this.zoom, rotation: e.rotation }
    })
    on('gesturechange', (e: Event & { scale: number; rotation: number }) => {
      e.preventDefault()
      this.setZoom(gesture.zoom * e.scale)
      this.rotateBy((e.rotation - gesture.rotation) * 0.4)
      gesture.rotation = e.rotation
      this.interact()
    })

    // Mouse / pen: left-drag pans; right-drag (or ctrl/alt + drag) rotates and tilts
    let drag: { x: number; y: number; id: number; rotate: boolean; sx: number; sy: number; moved: boolean } | null = null
    on('contextmenu', (e: MouseEvent) => {
      if (!isUi(e.target)) e.preventDefault()
    })
    on('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'touch' || isUi(e.target)) return
      const rotate = e.button === 2 || (e.button === 0 && (e.ctrlKey || e.altKey))
      if (e.button !== 0 && !rotate) return
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId, rotate, sx: e.clientX, sy: e.clientY, moved: false }
      el.setPointerCapture(e.pointerId)
      el.classList.add(rotate ? 'is-rotating' : 'is-dragging')
    })
    on('pointermove', (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && !isUi(e.target)) this.probeAt = { x: e.clientX, y: e.clientY }
      if (!drag || e.pointerId !== drag.id) return
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < TAP_SLOP) return
      drag.moved = true
      if (drag.rotate) {
        this.targetHeading = this.heading = this.heading - dx * 0.15
        this.setPitch(this.targetPitch - dy * 0.2)
        this.pitch = this.targetPitch
      } else {
        this.pan(dx, dy)
      }
      drag.x = e.clientX
      drag.y = e.clientY
      this.dirty = true
      this.interact()
    })
    on('pointerleave', (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && !drag) this.probeAt = null
    })
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      if (!drag.moved && !drag.rotate && e.type === 'pointerup') this.tapAt = { x: e.clientX, y: e.clientY }
      drag = null
      el.classList.remove('is-dragging', 'is-rotating')
    }
    on('pointerup', end)
    on('pointercancel', end)

    // Touch: one finger pans; two fingers pinch-zoom, twist-rotate or swipe up/down to tilt
    type TouchState = { kind: 'pan'; x: number; y: number; moved: boolean } | { kind: 'two'; midY: number; dist: number; angle: number }
    let touch: TouchState | null = null
    const read = (e: TouchEvent): TouchState | null => {
      if (e.touches.length === 1) return { kind: 'pan', x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false }
      if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]]
        return {
          kind: 'two',
          midY: (a.clientY + b.clientY) / 2,
          dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
          angle: Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX),
        }
      }
      return null
    }
    on(
      'touchstart',
      (e: TouchEvent) => {
        if (!isUi(e.target)) touch = read(e)
      },
      { passive: true },
    )
    on(
      'touchmove',
      (e: TouchEvent) => {
        if (!touch || isUi(e.target)) return
        e.preventDefault()
        const next = read(e)
        if (!next) return
        if (next.kind === 'pan' && touch.kind === 'pan') {
          const dx = next.x - touch.x
          const dy = next.y - touch.y
          next.moved = touch.moved || Math.hypot(dx, dy) > 3
          this.pan(dx, dy)
        } else if (next.kind === 'two' && touch.kind === 'two') {
          let dAng = next.angle - touch.angle
          if (dAng > Math.PI) dAng -= 2 * Math.PI
          if (dAng < -Math.PI) dAng += 2 * Math.PI
          const pinch = Math.abs(next.dist - touch.dist)
          const twist = Math.abs(dAng) * next.dist * 0.5
          const swipe = Math.abs(next.midY - touch.midY)
          if (twist > pinch && twist > swipe) {
            this.targetHeading = this.heading = this.heading - (dAng / DEG) * 0.5
            this.dirty = true
          } else if (pinch > swipe) this.setZoom(this.zoom * (next.dist / touch.dist))
          else this.setPitch(this.targetPitch - (next.midY - touch.midY) * 0.4)
        }
        touch = next
        this.interact()
      },
      { passive: false },
    )
    on('touchend', (e: TouchEvent) => {
      if (touch?.kind === 'pan' && !touch.moved && e.touches.length === 0) {
        this.probeAt = { x: touch.x, y: touch.y }
        this.tapAt = { x: touch.x, y: touch.y }
      }
      touch = read(e)
    })

    // Keyboard: arrows pan, +/- zoom, Q/E rotate, PageUp/PageDown tilt, N north-up
    on('keydown', (e: KeyboardEvent) => {
      if (isUi(e.target) && e.target !== el) return
      const keys: Record<string, () => void> = {
        ArrowLeft: () => this.pan(80, 0),
        ArrowRight: () => this.pan(-80, 0),
        ArrowUp: () => this.pan(0, 80),
        ArrowDown: () => this.pan(0, -80),
        '+': () => this.zoomBy(1.25),
        '=': () => this.zoomBy(1.25),
        '-': () => this.zoomBy(0.8),
        q: () => this.rotateBy(-15),
        e: () => this.rotateBy(15),
        PageUp: () => this.setPitch(this.targetPitch + 15),
        PageDown: () => this.setPitch(this.targetPitch - 15),
        n: () => this.resetNorth(),
      }
      const fn = keys[e.key] ?? keys[e.key.toLowerCase()]
      if (!fn) return
      e.preventDefault()
      fn()
      this.interact()
    })
  }
}
