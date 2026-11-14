import { capturePointer, releasePointer } from './pointerCapture'
import { RouteGraphics } from './routeGraphics'
import { combineLegs, planSingleLeg, type RouteLeg, type RoutePlan, type TravelMode } from './routing'
import { drapePath, pickGround, vector3ToLatLon, type GroundPoint } from './mapTools'
import { GlobalElevation } from './globalElevation'
import {
  BufferGeometry,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type SphereGeometry,
  type Object3D,
  type ShaderMaterial,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { LOCATIONS, type Location } from '../data/locations'
import { latLonToVector3, surfaceFrame } from '../lib/geo'
import { flightBlend, type Blend } from './blend'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'
import {
  createFlight,
  DEFAULT_ORBIT_POSE,
  flightDuration,
  isClick,
  orbitPoseAbove,
  sampleFlight,
  surfacePose,
  type Flight,
  type Pose,
} from './flight'
import { DEFAULT_IMAGERY } from './imagery'
import { createPins } from './pins'
import { createAtmosphere, createGlobe, type SunUniform } from './planet'
import { createClouds, createGalaxies, createSky, createStarfield, Meteors } from './space'
import { introReady, introSunDirection, revealAmount } from './intro'
import { ringDrawCount, viewCovered } from './renderBudget'
import { FallbackTerrainProvider, RealTerrainProvider } from './realTerrain'
import {
  clipPlanes,
  initialNav,
  navLimits,
  panByPixels,
  poseForNav,
  rotateBy,
  smoothNav,
  zoomBy,
  type NavLimits,
  type NavState,
} from './surfaceNav'
import { ProceduralTerrainProvider, type TerrainPatch, type TerrainProvider } from './terrain'
import { createRealTerrainMaterial, setTerrainLayer, type TerrainLayerName, createTerrainMaterial } from './terrainMaterial'
import { TiledGlobe } from './tiledGlobe'

const IDLE_RESUME_MS = 2500
/** Surface navigation input: keyboard pan step in pixel equivalents, keyboard zoom factors, wheel sensitivity. */
const KEY_PAN_PX = 80
const KEY_ZOOM_IN = 0.8
const KEY_ZOOM_OUT = 1.25
/** Keyboard spin step (Q and E), and spin per pixel of a right-button or Shift drag. */
const KEY_TURN_RAD = Math.PI / 12
const SPIN_PER_PX = 0.006
/** Route drawing: samples per site-map width, and height lift as a fraction of that width. */
const ROUTE_SAMPLES_PER_SPAN = 600
/** Shortest gap between two updates of the map readout. */
const VIEW_INFO_INTERVAL_MS = 80
const ROUTE_LIFT = 0.0008
const WHEEL_ZOOM_PER_DELTA = 0.0015
/** How quickly the camera follows the ground height under the view centre, per second. */
const GROUND_FOLLOW_PER_SECOND = 10

export interface SceneEvents {
  onPick(id: string): void
  onHover(id: string | null): void
  onFlightEnd(): void
  /** On the surface: the map scale at the view centre and the ground under the cursor, when either changes. */
  onViewInfo(info: { metresPerPixel: number; cursor: GroundPoint | null }): void
  /** A click on the ground while adding waypoints. */
  onGroundClick(point: GroundPoint): void
  /** Length, climb and descent of the drawn route (null with fewer than two waypoints). */
  onRouteStats(plan: RoutePlan | null): void
}

type Mode = 'orbit' | 'flying' | 'surface'

interface ActiveFlight {
  flight: Flight
  kind: 'descend' | 'ascend'
  startedAt: number
  /** Where the patch opacity and camera roll were when the flight began, so a reversal continues from there. */
  startBlend: Blend
}

interface ActivePatch {
  loc: Location
  mesh: Mesh<BufferGeometry, ShaderMaterial>
  centerHeight: number
  /** The provider's patch: ground heights, imagery size, and the textures this scene must dispose. */
  terrain: TerrainPatch
  /** The coarser rings around the patch, innermost first, each drawn under the one inside it; empty when none were baked. */
  ringMeshes: Mesh<BufferGeometry, ShaderMaterial>[]
}

/** The previous place's terrain, kept on screen while the camera leaves it. */
interface OutgoingPatch {
  patch: ActivePatch
  startOpacity: number
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = MathUtils.clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Owns the canvas: renderer, camera, controls and everything drawn. React never touches the scene graph. */
export class MarsScene {
  private readonly canvas: HTMLCanvasElement
  private readonly events: SceneEvents
  private readonly terrain: TerrainProvider
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera: PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly resizeObserver: ResizeObserver
  private readonly sun: SunUniform = { value: new Vector3(-0.6, 0.4, 0.7).normalize() }
  private readonly globe: Mesh
  /** Real imagery over the procedural globe; null when no imagery is configured. */
  private readonly tiledGlobe: TiledGlobe | null
  private readonly atmosphere: Mesh
  private readonly stars = createStarfield()
  private readonly sky = createSky()
  private readonly galaxies = createGalaxies()
  private readonly clouds: Mesh<SphereGeometry, ShaderMaterial>
  private readonly meteors = new Meteors()
  private readonly startedAt = performance.now()
  /** Coarse heights of the whole planet for the orbit readout; null until loaded (or if it failed). */
  private globalElevation: GlobalElevation | null = null
  /** When the globe map was ready and the opening sunrise began (ms), or null while Mars waits in shadow. */
  private revealStartedAt: number | null = null
  /** How far the opening frame is shifted (1 in orbit, 0 on the surface), and the offset last applied, in pixels. */
  private appliedOffset = { x: Number.NaN, y: Number.NaN }
  private readonly pins = createPins(LOCATIONS)
  private readonly raycaster = new Raycaster()

  private reducedMotion: boolean
  private mode: Mode = 'orbit'
  private idleResumeAt = 0
  private lastFrame = performance.now()

  private hovered: string | null = null
  private pointerDown: { x: number; y: number } | null = null

  private pinFactor = 1
  private pinTarget = 1

  private activeLoc: Location | null = null
  private activeFlight: ActiveFlight | null = null
  private flightToken = 0
  private cameraUpBlend = 0
  private patch: ActivePatch | null = null
  private patchOpacity = 0
  private outgoing: OutgoingPatch | null = null

  // Surface navigation (mode 'surface' only). `navTarget` is where input wants the view; `navShown` eases toward it.
  private navTarget: NavState = { lat: 0, lon: 0, altitude: 1, heading: 0 }
  private navShown: NavState = { lat: 0, lon: 0, altitude: 1, heading: 0 }
  private navLimits: NavLimits | null = null
  private groundShown = 0
  /** The camera's up direction at the surface; flights blend toward it, so leaving a panned view does not jump. */
  private readonly surfaceUp = new Vector3(0, 1, 0)
  private readonly pointers = new Map<number, { x: number; y: number }>()
  private pinchDistance = 0
  private pinchAngle = 0
  /** A one-pointer drag pans, or spins when it started with the right button or Shift held. */
  private dragSpins = false
  private layer: TerrainLayerName = 'photo'
  private travelMode: TravelMode = 'foot'
  /** Planned legs by end points and mode, so only changed legs are planned again. */
  private legCache = new Map<string, RouteLeg>()
  private waypointMode = false
  private waypoints: GroundPoint[] = []
  private readonly route = new RouteGraphics()
  private updateRouteScreenSoon = false
  /** Last pointer position over the canvas (client pixels) and the view info last sent, to send only changes. */
  private hoverPoint: { x: number; y: number } | null = null
  private sentInfo = ''
  /** When the readout was last worked out, and the camera and pointer it was worked out for. */
  private infoAt = 0
  private infoKey = ''
  private clip = { near: 0.01, far: 200 }
  private readonly coverSphere = new Sphere(new Vector3(), MARS_RADIUS)
  private readonly coverHit = new Vector3()
  private readonly coverNdc = new Vector2()

  constructor(
    canvas: HTMLCanvasElement,
    events: SceneEvents,
    opts: { reducedMotion: boolean; terrain?: TerrainProvider },
  ) {
    this.canvas = canvas
    this.events = events
    this.reducedMotion = opts.reducedMotion
    this.renderer = new WebGLRenderer({ canvas, antialias: true })
    this.terrain =
      opts.terrain ??
      new FallbackTerrainProvider(
        new RealTerrainProvider({ maxTextureSize: this.renderer.capabilities.maxTextureSize }),
        new ProceduralTerrainProvider(),
      )
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x060913)
    // Checking shader logs forces each compile to finish on the spot (a stall of hundreds of ms); keep it for development.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV

    this.camera = new PerspectiveCamera(40, 1, 0.01, 200)
    this.camera.position.copy(DEFAULT_ORBIT_POSE.position)
    this.camera.lookAt(DEFAULT_ORBIT_POSE.target)

    // The sky, stars and galaxies draw first: the globe may stop writing depth while a patch is shown.
    this.globe = createGlobe(this.sun)
    this.atmosphere = createAtmosphere(this.sun)
    this.atmosphere.renderOrder = 3
    this.clouds = createClouds(this.sun)
    GlobalElevation.load()
      .then((g) => (this.globalElevation = g))
      .catch((error: unknown) => console.warn('No global elevation map; the orbit readout shows no heights.', error))
    this.scene.add(this.sky, this.stars, this.galaxies, this.meteors.group, this.globe, this.clouds, this.atmosphere, this.pins.group, this.route.group)
    this.tiledGlobe = DEFAULT_IMAGERY
      ? new TiledGlobe(DEFAULT_IMAGERY, this.sun, undefined, { maxTextureSize: this.renderer.capabilities.maxTextureSize })
      : null
    if (this.tiledGlobe) this.scene.add(this.tiledGlobe.group)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enablePan = false
    this.controls.enableDamping = true
    this.controls.minDistance = MARS_RADIUS * 1.6
    this.controls.maxDistance = 6
    this.controls.rotateSpeed = 0.6
    this.controls.zoomSpeed = 0.6
    this.controls.autoRotateSpeed = 0.35
    this.controls.autoRotate = !this.reducedMotion
    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false
    })
    this.controls.addEventListener('end', () => {
      this.idleResumeAt = performance.now() + IDLE_RESUME_MS
    })

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    window.addEventListener('keydown', this.onKeyDown)
    canvas.addEventListener('contextmenu', this.onContextMenu)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
    this.resize()

    this.renderer.setAnimationLoop(() => this.frame())
  }

  setHovered(id: string | null): void {
    this.hovered = id
  }

  setReducedMotion(value: boolean): void {
    this.reducedMotion = value
    if (value) {
      this.controls.autoRotate = false
      this.pinFactor = this.pinTarget
    }
  }

  /** Fly down to a location. Starting a descent mid-ascent retargets from wherever the camera is. */
  descendTo(loc: Location): void {
    const token = this.beginTransition()
    this.activeLoc = loc
    this.surfaceUp.copy(surfaceFrame(loc.lat, loc.lon).up)
    this.setPinTarget(0)
    this.ensurePatch(loc, token)
      .then((centerHeight) => {
        if (centerHeight !== null) this.startFlight('descend', surfacePose(loc, centerHeight), loc)
      })
      .catch((error: unknown) => {
        console.error('Terrain failed to load; flying to a flat surface.', error)
        if (token === this.flightToken) this.startFlight('descend', surfacePose(loc, 0), loc)
      })
  }

  /** Fly back up to orbit above the current location. Reverses a descent in progress. */
  ascend(): void {
    this.beginTransition()
    this.setPinTarget(0)
    const loc = this.activeLoc
    this.startFlight('ascend', loc ? orbitPoseAbove(loc) : DEFAULT_ORBIT_POSE, loc)
  }

  /** Pin position in CSS pixels relative to the canvas, or null when it faces away from the camera. */
  projectPin(id: string): { x: number; y: number } | null {
    const position = this.pins.positionOf(id)
    if (!position) return null
    this.camera.updateMatrixWorld()
    if (position.dot(this.camera.position) <= position.lengthSq()) return null
    const v = position.clone().project(this.camera)
    return { x: (v.x * 0.5 + 0.5) * this.canvas.clientWidth, y: (-v.y * 0.5 + 0.5) * this.canvas.clientHeight }
  }

  dispose(): void {
    this.flightToken++
    this.renderer.setAnimationLoop(null)
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave)
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('keydown', this.onKeyDown)
    this.canvas.removeEventListener('contextmenu', this.onContextMenu)
    this.controls.dispose()
    this.meteors.dispose()
    this.route.dispose()
    this.tiledGlobe?.dispose()
    this.scene.traverse((object: Object3D) => {
      const mesh = object as Mesh
      mesh.geometry?.dispose()
      const material = mesh.material as Material | Material[] | undefined
      if (Array.isArray(material)) material.forEach((m) => m.dispose())
      else material?.dispose()
    })
    // No forceContextLoss(): React StrictMode remounts on the same canvas, and a lost context cannot be revived.
    this.renderer.dispose()
  }

  // ---- flights and terrain -------------------------------------------------

  /** Cancels any flight or pending terrain load and takes manual control of the camera. */
  private beginTransition(): number {
    this.mode = 'flying'
    this.controls.enabled = false
    this.controls.autoRotate = false
    this.idleResumeAt = 0
    this.activeFlight = null
    this.pointers.clear()
    this.navLimits = null // a flight is under way; surface input is ignored until the next descent ends
    return ++this.flightToken
  }

  private setPinTarget(target: number): void {
    this.pinTarget = target
    if (this.reducedMotion) this.pinFactor = target
  }

  private currentPose(): Pose {
    return { position: this.camera.position.clone(), target: this.controls.target.clone() }
  }

  private startFlight(kind: 'descend' | 'ascend', to: Pose, loc: Location | null): void {
    const duration = flightDuration(loc?.spanDeg ?? 12, this.reducedMotion)
    const flight = createFlight(this.currentPose(), to, duration)
    const startBlend = { opacity: this.patchOpacity, up: this.cameraUpBlend }
    this.activeFlight = { flight, kind, startedAt: performance.now(), startBlend }
  }

  /** Builds the patch for a location unless it is already there. Resolves to null if superseded. */
  private async ensurePatch(loc: Location, token: number): Promise<number | null> {
    if (this.patch?.loc.id === loc.id) return this.patch.centerHeight
    this.retirePatch()
    const terrain = await this.terrain.getPatch(loc)
    const { geometry, centerHeight } = terrain
    if (token !== this.flightToken) {
      disposeTerrain(terrain)
      return null
    }
    const range = terrain.heightRange ?? { min: 0, max: 1 }
    const material = terrain.textures
      ? createRealTerrainMaterial(this.sun, terrain.textures, terrain.edgeFade, range)
      : createTerrainMaterial(this.sun, loc.spanDeg)
    // The widest ring draws first, then each narrower one, and the sharp site map last, on top.
    const rings = terrain.rings ?? []
    const ringMeshes = rings.map((ring, i) =>
      this.addTerrainMesh(ring.geometry, createRealTerrainMaterial(this.sun, ring.textures, ring.edgeFade, range), 1 + (rings.length - 1 - i) * 0.1),
    )
    const mesh = this.addTerrainMesh(geometry, material, 2)
    // Send the large photo textures to the GPU now, before the flight starts, so they do not stall a frame mid-flight.
    for (const texture of [terrain.textures?.image, terrain.textures?.tint, ...rings.flatMap((r) => [r.textures.image, r.textures.tint])]) {
      if (texture) this.renderer.initTexture(texture)
    }
    this.patch = { loc, mesh, centerHeight, terrain, ringMeshes }
    // Compile the terrain shader in parallel now, so the first frame that shows it does not wait for it. compileAsync
    // only looks at visible meshes, and gathers them before it returns.
    const fresh = [mesh, ...ringMeshes]
    for (const m of fresh) m.visible = true
    const compiled = this.renderer.compileAsync(this.scene, this.camera)
    for (const m of fresh) m.visible = false
    await compiled.catch(() => {}) // a failed compile shows up, as before, when the mesh is drawn
    return centerHeight
  }

  private addTerrainMesh(geometry: BufferGeometry, material: ShaderMaterial, renderOrder: number): Mesh<BufferGeometry, ShaderMaterial> {
    setTerrainLayer(material, this.layer)
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = renderOrder
    mesh.frustumCulled = false
    mesh.visible = false
    this.scene.add(mesh)
    return mesh
  }

  private disposePatch(patch: ActivePatch): void {
    for (const mesh of [patch.mesh, ...patch.ringMeshes]) {
      if (!mesh) continue
      this.scene.remove(mesh)
      mesh.material.dispose()
    }
    disposeTerrain(patch.terrain)
  }

  setWaypointMode(on: boolean): void {
    this.waypointMode = on
    this.canvas.style.cursor = on ? 'crosshair' : ''
  }

  /** Draws the route through the waypoints, draped on the relief, and reports its length. */
  setWaypoints(points: GroundPoint[]): void {
    this.waypoints = points
    this.rebuildRoute()
  }

  setTravelMode(mode: TravelMode): void {
    if (mode === this.travelMode) return
    this.travelMode = mode
    this.rebuildRoute()
  }

  /**
   * Routes every leg over the terrain (around slopes too steep for the travel mode), draws the result draped on the
   * relief and reports the plan. Legs are kept by their end points and mode, so adding a point only plans the new leg.
   */
  private rebuildRoute(): void {
    const patch = this.patch
    const terrain = patch?.terrain
    if (!patch || !terrain?.metresAt || !terrain.worldPerMetre || this.waypoints.length === 0) {
      this.route.set([], [])
      this.legCache.clear()
      this.events.onRouteStats(null)
      return
    }
    const metresAt = terrain.metresAt
    const legs: RouteLeg[] = []
    const kept = new Map<string, RouteLeg>()
    for (let i = 1; i < this.waypoints.length; i++) {
      const a = this.waypoints[i - 1]
      const b = this.waypoints[i]
      const key = `${patch.loc.id}|${this.travelMode}|${a.lat},${a.lon}|${b.lat},${b.lon}`
      const leg = this.legCache.get(key) ?? planSingleLeg(a, b, metresAt, this.travelMode)
      kept.set(key, leg)
      legs.push(leg)
    }
    this.legCache = kept
    const path = legs.length > 0 ? legs.flatMap((leg, i) => (i === 0 ? leg.points : leg.points.slice(1))) : []
    const worldPerMetre = terrain.worldPerMetre
    // Lifted a little so the line is not buried in the ground it follows.
    const lift = ((patch.loc.spanDeg * Math.PI) / 180) * ROUTE_LIFT
    const toWorld = (p: GroundPoint) => latLonToVector3(p.lat, p.lon, MARS_RADIUS + p.metres * worldPerMetre + lift)
    this.route.set(drapePath(path, metresAt, patch.loc.spanDeg / ROUTE_SAMPLES_PER_SPAN).map(toWorld), this.waypoints.map(toWorld))
    this.updateRouteScreen()
    this.events.onRouteStats(legs.length > 0 ? combineLegs(legs) : null)
  }


  private updateRouteScreen(): void {
    this.route.setScreen(this.canvas.clientWidth, this.canvas.clientHeight, this.camera.projectionMatrix.elements[5])
  }


  /** Shows the photo or the elevation colours on the surface (site map and ring). */
  setLayer(layer: TerrainLayerName): void {
    this.layer = layer
    for (const p of [this.patch, this.outgoing?.patch]) {
      if (!p) continue
      setTerrainLayer(p.mesh.material, layer)
      for (const ringMesh of p.ringMeshes) setTerrainLayer(ringMesh.material, layer)
    }
  }

  private static setMeshOpacity(patch: ActivePatch, opacity: number): void {
    for (const mesh of [patch.mesh, ...patch.ringMeshes]) {
      if (!mesh) continue
      mesh.material.uniforms.uOpacity.value = opacity
      mesh.visible = opacity > 0.001
    }
    // Once the layers are opaque, the middle of each ring is hidden under the layer inside it: leave it out of the draw.
    patch.ringMeshes.forEach((mesh, i) => mesh.geometry.setDrawRange(0, ringDrawCount(patch.terrain.rings?.[i]?.openIndexCount, opacity)))
  }

  /**
   * Whether the opaque part of the surface fills the whole view, so the sky, the globe and its atmosphere behind it
   * cannot show and need not be drawn. Checks where the corners of the view meet the planet.
   */
  private groundFillsView(): boolean {
    const patch = this.patch
    if (!patch || this.outgoing || this.mode === 'orbit' || !patch.terrain.textures) return false
    if ((patch.mesh.material.uniforms.uOpacity.value as number) < 0.999) return false
    const { loc, terrain } = patch
    const latSpanDeg = terrain.outer?.latSpanDeg ?? loc.spanDeg
    const fade = terrain.outer?.edgeFade ?? terrain.edgeFade ?? 0.25
    const region = { lat0: loc.lat, lon0: loc.lon, latSpanDeg, lonSpanDeg: latSpanDeg / Math.max(0.05, Math.cos(loc.lat * (Math.PI / 180))) }
    const corners = [-1, 1].flatMap((x) =>
      [-1, 1].map((y) => {
        this.raycaster.setFromCamera(this.coverNdc.set(x, y), this.camera)
        const hit = this.raycaster.ray.intersectSphere(this.coverSphere, this.coverHit)
        return hit ? vector3ToLatLon(hit) : null
      }),
    )
    return viewCovered(corners, region, fade)
  }

  private removePatch(): void {
    this.waypoints = []
    this.rebuildRoute()
    if (this.patch) this.disposePatch(this.patch)
    this.patch = null
    this.patchOpacity = 0
    this.disposeOutgoing()
  }

  private disposeOutgoing(): void {
    if (this.outgoing) this.disposePatch(this.outgoing.patch)
    this.outgoing = null
  }

  /** Retargeting: the old terrain stays on screen and fades as the new flight starts, instead of vanishing in one frame. */
  private retirePatch(): void {
    this.disposeOutgoing()
    if (this.patch) this.outgoing = { patch: this.patch, startOpacity: this.patchOpacity }
    this.patch = null
    this.patchOpacity = 0
  }

  private setPatchOpacity(opacity: number): void {
    this.patchOpacity = opacity
    if (this.patch) MarsScene.setMeshOpacity(this.patch, opacity)
  }

  private fadeOutgoing(t: number): void {
    const out = this.outgoing
    if (!out) return
    const opacity = out.startOpacity * (1 - smoothstep(0, 0.4, t))
    MarsScene.setMeshOpacity(out.patch, opacity)
    if (t >= 0.4) this.disposeOutgoing()
  }

  /** DEV test hook: the terrain meshes in the scene and their opacities. */
  debugPatches(): { count: number; opacities: number[] } {
    const meshes = [this.patch, this.outgoing?.patch].filter((p): p is ActivePatch => p !== null && p !== undefined)
    return { count: meshes.length, opacities: meshes.map((p) => p.mesh.material.uniforms.uOpacity.value as number) }
  }

  private stepFlight(now: number): void {
    const active = this.activeFlight!
    const { flight, kind, startBlend } = active
    const elapsed = (now - active.startedAt) / 1000
    const { pose, done } = sampleFlight(flight, elapsed)
    const t = flight.duration > 0 ? MathUtils.clamp(elapsed / flight.duration, 0, 1) : 1

    // Every blend starts from its current value, so reversing or retargeting mid-flight never jumps.
    const blend = flightBlend(kind, t, startBlend)
    this.setPatchOpacity(blend.opacity)
    this.cameraUpBlend = blend.up
    this.fadeOutgoing(t)
    this.applyPose(pose)

    if (done) this.finishFlight(kind)
  }

  private applyPose(pose: Pose): void {
    this.camera.position.copy(pose.position)
    this.controls.target.copy(pose.target)
    const up = new Vector3(0, 1, 0)
    if (this.activeLoc) up.lerp(this.surfaceUp, this.cameraUpBlend).normalize()
    this.camera.up.copy(up)
    this.camera.lookAt(pose.target)
  }

  private finishFlight(kind: 'descend' | 'ascend'): void {
    this.activeFlight = null
    if (kind === 'descend') {
      this.mode = 'surface'
      this.startSurfaceNav()
    } else {
      this.removePatch()
      this.activeLoc = null
      this.mode = 'orbit'
      this.camera.up.set(0, 1, 0)
      this.controls.target.set(0, 0, 0)
      this.controls.enabled = true
      this.controls.update()
      this.idleResumeAt = performance.now() + IDLE_RESUME_MS
      this.setPinTarget(1)
    }
    this.events.onFlightEnd()
  }

  // ---- surface navigation ---------------------------------------------------

  /** Starts pan and zoom exactly where the descent ended: centred on the location at the initial altitude. */
  private startSurfaceNav(): void {
    const loc = this.activeLoc
    const patch = this.patch
    if (!loc || !patch) return
    this.navTarget = initialNav(loc)
    this.navShown = { ...this.navTarget }
    this.navLimits = navLimits(loc, patch.terrain)
    this.groundShown = patch.terrain.heightAt(loc.lat, loc.lon) ?? patch.centerHeight
  }

  private get navigating(): boolean {
    return this.mode === 'surface' && this.activeFlight === null && this.navLimits !== null
  }

  /** Effective viewport height for pan maths: the camera's zoom (narrow screens) widens what a pixel covers. */
  private panViewportHeight(): number {
    return this.canvas.clientHeight * this.camera.zoom
  }

  private panBy(dxPx: number, dyPx: number): void {
    if (!this.navLimits) return
    this.navTarget = panByPixels(this.navTarget, this.navLimits, dxPx, dyPx, this.panViewportHeight())
  }

  private zoomNav(factor: number): void {
    if (!this.navLimits) return
    this.navTarget = zoomBy(this.navTarget, this.navLimits, factor)
  }

  /** Moves the camera to the eased navigation state and follows the ground under the view centre. */
  private stepSurface(dt: number): void {
    const patch = this.patch
    if (!patch) return
    this.navShown = smoothNav(this.navShown, this.navTarget, dt, this.reducedMotion)
    const ground = patch.terrain.heightAt(this.navShown.lat, this.navShown.lon) ?? this.groundShown
    this.groundShown += (ground - this.groundShown) * (this.reducedMotion ? 1 : Math.min(1, dt * GROUND_FOLLOW_PER_SECOND))
    const pose = poseForNav(this.navShown, this.groundShown, patch.terrain.heightAt)
    this.surfaceUp.copy(surfaceFrame(this.navShown.lat, this.navShown.lon).up)
    this.cameraUpBlend = 1
    this.applyPose(pose)
  }

  /**
   * The opening frame puts Mars to the right of centre on wide screens (the name sits on the left) and a little lower
   * on tall ones (the name sits on top). The shift eases away as the camera turns toward a surface.
   */
  private updateFraming(): void {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (w === 0 || h === 0) return
    const amount = 1 - this.cameraUpBlend
    const wide = w / h > 1.1
    const x = Math.round((wide ? -0.25 * w : 0) * amount)
    const y = Math.round((wide ? 0 : -0.02 * h) * amount)
    if (x === this.appliedOffset.x && y === this.appliedOffset.y) return
    this.appliedOffset = { x, y }
    if (x === 0 && y === 0) this.camera.clearViewOffset()
    else this.camera.setViewOffset(w, h, x, y, w, h)
  }

  /** Ground metres per screen pixel at the view centre. */
  private metresPerPixel(): number {
    // In orbit the scale is the one at the nearest point of the planet; on a surface, at the view centre.
    const distance = this.mode === 'orbit' ? this.camera.position.length() - MARS_RADIUS : this.camera.position.distanceTo(this.controls.target)
    const worldPerPixel = (2 * distance * Math.tan(((this.camera.fov / 2) * Math.PI) / 180)) / (this.canvas.clientHeight * this.camera.zoom)
    return worldPerPixel * MARS_RADIUS_KM * 1000
  }

  /** The ground under client pixel (x, y), with its real height; null over the sky, off the map or on an invented surface. */
  private groundAt(clientX: number, clientY: number): GroundPoint | null {
    if (this.mode === 'orbit') return this.globeAt(clientX, clientY)
    const terrain = this.patch?.terrain
    if (!terrain?.metresAt) return null
    const rect = this.canvas.getBoundingClientRect()
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.camera.updateMatrixWorld()
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = pickGround(this.raycaster.ray.origin, this.raycaster.ray.direction, terrain.heightAt)
    if (!hit) return null
    const metres = terrain.metresAt(hit.lat, hit.lon)
    return metres === null ? null : { ...hit, metres }
  }

  /** In orbit: where the pointer's ray meets the planet (a sphere at this scale), with the height from the global map. */
  private globeAt(clientX: number, clientY: number): GroundPoint | null {
    const elevation = this.globalElevation
    if (!elevation) return null
    const rect = this.canvas.getBoundingClientRect()
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.camera.updateMatrixWorld()
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = this.raycaster.ray.intersectSphere(new Sphere(new Vector3(), MARS_RADIUS), new Vector3())
    if (!hit) return null
    const { lat, lon } = vector3ToLatLon(hit)
    return { lat, lon, metres: elevation.metresAt(lat, lon) }
  }

  /** Sends the scale and the ground under the cursor when they change (rounded, so a still view sends nothing). */
  private reportViewInfo(): void {
    // Finding the ground under the cursor marches along a ray, so only redo it when the camera or the pointer moved,
    // and at most about twelve times a second.
    const now = performance.now()
    const p = this.camera.position
    const moved = `${p.x.toFixed(6)},${p.y.toFixed(6)},${p.z.toFixed(6)}|${this.hoverPoint?.x},${this.hoverPoint?.y}`
    if (moved === this.infoKey || now - this.infoAt < VIEW_INFO_INTERVAL_MS) return
    this.infoKey = moved
    this.infoAt = now
    const metresPerPixel = this.metresPerPixel()
    const cursor = this.hoverPoint ? this.groundAt(this.hoverPoint.x, this.hoverPoint.y) : null
    const key = `${metresPerPixel.toPrecision(3)}|${cursor ? `${cursor.lat.toFixed(4)},${cursor.lon.toFixed(4)},${Math.round(cursor.metres)}` : '-'}`
    if (key === this.sentInfo) return
    this.sentInfo = key
    this.events.onViewInfo({ metresPerPixel, cursor })
  }

  /** Near and far planes follow the distance to the target, so the ground stays unclipped from a few kilometres up. */
  private updateClipPlanes(): void {
    const { near, far } = clipPlanes(this.camera.position.distanceTo(this.controls.target))
    if (near === this.clip.near && far === this.clip.far) return
    this.clip = { near, far }
    this.camera.near = near
    this.camera.far = far
    this.camera.updateProjectionMatrix()
  }

  // ---- pointer picking ------------------------------------------------------

  private pickAt(clientX: number, clientY: number): string | null {
    if (this.mode !== 'orbit' || this.pinFactor < 0.5) return null
    const rect = this.canvas.getBoundingClientRect()
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
    // The globe is in the list so pins on the far side of the planet are occluded.
    const hit = this.raycaster.intersectObjects([this.globe, ...this.pins.hitMeshes], false)[0]
    const id = hit?.object.userData.id
    return typeof id === 'string' ? id : null
  }

  private setHover(id: string | null): void {
    if (id === this.hovered) return
    this.hovered = id
    this.canvas.style.cursor = id ? 'pointer' : ''
    this.events.onHover(id)
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button === 0) this.pointerDown = { x: event.clientX, y: event.clientY }
    if (!this.navigating) return
    capturePointer(this.canvas, event.pointerId)
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (this.pointers.size === 1) this.dragSpins = event.button === 2 || event.shiftKey
    if (this.pointers.size === 2) {
      this.pinchDistance = this.currentPinchDistance()
      this.pinchAngle = this.currentPinchAngle()
    }
  }

  private currentPinchDistance(): number {
    const [a, b] = [...this.pointers.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }

  private currentPinchAngle(): number {
    const [a, b] = [...this.pointers.values()]
    return a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0
  }

  private spinNav(radians: number): void {
    if (this.navLimits) this.navTarget = rotateBy(this.navTarget, radians)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.hoverPoint = event.pointerType === 'mouse' || event.pointerType === 'pen' ? { x: event.clientX, y: event.clientY } : null
    const previous = this.pointers.get(event.pointerId)
    if (previous && this.navigating) {
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (this.pointers.size === 1) {
        // Spinning: drag right and the ground turns right with the pointer.
        if (this.dragSpins) this.spinNav(-(event.clientX - previous.x) * SPIN_PER_PX)
        else this.panBy(event.clientX - previous.x, event.clientY - previous.y)
      } else if (this.pointers.size === 2) {
        const distance = this.currentPinchDistance()
        // Fingers apart (distance grows) means zoom in, so the altitude shrinks by the inverse ratio.
        if (distance > 0 && this.pinchDistance > 0) this.zoomNav(this.pinchDistance / distance)
        this.pinchDistance = distance
        // A twist turns the ground with the fingers (screen angles grow clockwise, headings too).
        const angle = this.currentPinchAngle()
        let turn = angle - this.pinchAngle
        if (turn > Math.PI) turn -= 2 * Math.PI
        if (turn < -Math.PI) turn += 2 * Math.PI
        this.spinNav(-turn)
        this.pinchAngle = angle
      }
      return
    }
    if (event.buttons !== 0) return
    this.setHover(this.pickAt(event.clientX, event.clientY))
  }

  private readonly onPointerCancel = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId)
    this.pinchDistance = 0
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.navigating) return
    event.preventDefault()
    this.zoomNav(Math.exp(event.deltaY * WHEEL_ZOOM_PER_DELTA))
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.navigating || event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target as HTMLElement | null
    if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
    switch (event.key) {
      // The ground follows a drag, so a key that looks east is a drag to the left.
      case 'ArrowLeft': this.panBy(KEY_PAN_PX, 0); break
      case 'ArrowRight': this.panBy(-KEY_PAN_PX, 0); break
      case 'ArrowUp': this.panBy(0, KEY_PAN_PX); break
      case 'ArrowDown': this.panBy(0, -KEY_PAN_PX); break
      case '+':
      case '=': this.zoomNav(KEY_ZOOM_IN); break
      case '-':
      case '_': this.zoomNav(KEY_ZOOM_OUT); break
      case 'q':
      case 'Q': this.spinNav(-KEY_TURN_RAD); break
      case 'e':
      case 'E': this.spinNav(KEY_TURN_RAD); break
      default: return
    }
    event.preventDefault()
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId)
    this.pinchDistance = 0
    releasePointer(this.canvas, event.pointerId)
    const down = this.pointerDown
    this.pointerDown = null
    if (!down || !isClick(down, { x: event.clientX, y: event.clientY })) return
    if (this.navigating && this.waypointMode) {
      const point = this.groundAt(event.clientX, event.clientY)
      if (point) this.events.onGroundClick(point)
      return
    }
    const id = this.pickAt(event.clientX, event.clientY)
    if (id) this.events.onPick(id)
  }

  /** On the surface the right button spins the view, so the browser menu stays away. */
  private readonly onContextMenu = (event: Event): void => {
    if (this.navigating) event.preventDefault()
  }

  private readonly onPointerLeave = (): void => {
    this.hoverPoint = null
    this.pointerDown = null
    this.setHover(null)
  }

  // ---- frame ---------------------------------------------------------------

  private resize(): void {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width === 0 || height === 0) return
    this.renderer.setSize(width, height, false)
    this.updateRouteScreenSoon = true
    this.appliedOffset = { x: Number.NaN, y: Number.NaN }
    this.camera.aspect = width / height
    // On a narrow screen zoom out so the whole planet still fits across the width.
    this.camera.zoom = Math.min(1, this.camera.aspect * 0.93)
    this.camera.updateProjectionMatrix()
  }

  private frame(): void {
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000)
    this.lastFrame = now

    this.pinFactor += (this.pinTarget - this.pinFactor) * (this.reducedMotion ? 1 : Math.min(1, dt * 8))
    if (Math.abs(this.pinTarget - this.pinFactor) < 0.01) this.pinFactor = this.pinTarget

    if (this.activeFlight) {
      this.stepFlight(now)
    } else if (this.navigating) {
      this.stepSurface(dt)
      this.reportViewInfo()
    } else if (this.mode === 'orbit') {
      this.reportViewInfo()
      if (!this.reducedMotion && !this.controls.autoRotate && this.idleResumeAt > 0 && now > this.idleResumeAt) {
        this.controls.autoRotate = true
      }
      this.controls.update()
    }

    this.updateFraming()
    this.updateClipPlanes()
    if (this.updateRouteScreenSoon) {
      this.updateRouteScreenSoon = false
      this.updateRouteScreen()
    }
    this.camera.updateMatrixWorld()
    // Light the planet from the camera's upper left so every angle shows relief. At the start Mars waits in shadow
    // until its real map has loaded, then the light comes round from behind it.
    const stats = this.tiledGlobe?.stats ?? null
    if (this.revealStartedAt === null && introReady(stats, now - this.startedAt)) this.revealStartedAt = now
    const reveal = revealAmount(this.revealStartedAt, now, this.reducedMotion)
    this.sun.value.copy(introSunDirection(reveal)).transformDirection(this.camera.matrixWorld)
    // Under a loaded map the drawn globe is hidden, so it skips its own surface detail.
    ;const covered = (stats?.loaded ?? 0) > 0
    const globeMaterial = this.globe.material as ShaderMaterial
    globeMaterial.uniforms.uCovered.value = covered ? 1 : 0
    // Fully under the map, the drawn globe only needs to keep its depth (so pins behind the planet stay hidden).
    globeMaterial.colorWrite = !covered
    const cameraDistance = this.camera.position.length()
    this.pins.update(cameraDistance, this.hovered, this.pinFactor * MathUtils.smoothstep(reveal, 0.6, 1))
    // The atmosphere is a shell seen from outside; from inside it would flood the screen, so fade it out on approach.
    const glow = smoothstep(1.05, 1.4, cameraDistance)
    ;(this.atmosphere.material as ShaderMaterial).uniforms.uStrength.value = glow
    ;(this.globe.material as ShaderMaterial).uniforms.uStrength.value = glow // the limb glow on the globe fades with it
    this.tiledGlobe?.setStrength(glow)
    this.tiledGlobe?.update(this.camera.position)

    // Space: twinkle, drifting clouds that thin out on approach, a falling star now and then.
    const seconds = (now - this.startedAt) / 1000
    const starUniforms = this.stars.material.uniforms
    starUniforms.uTime.value = seconds
    starUniforms.uPixelRatio.value = this.renderer.getPixelRatio()
    starUniforms.uTwinkle.value = this.reducedMotion ? 0 : 1
    this.clouds.material.uniforms.uTime.value = this.reducedMotion ? 0 : seconds
    this.clouds.material.uniforms.uStrength.value = glow
    this.clouds.visible = glow > 0.01
    this.meteors.update(dt, this.camera, !this.reducedMotion)

    // While a patch is on screen the globe stops writing depth, so crater floors that sit
    // below the sphere are not hidden by it. Pins are scaled away before that happens.
    const patchShown = [this.patch, this.outgoing?.patch].some((p) => (p?.mesh.visible ?? false) || (p?.ringMeshes.some((m) => m.visible) ?? false))
    ;(this.globe.material as ShaderMaterial).depthWrite = !patchShown

    // Behind ground that fills the view, the sky and the globe are hidden: skip them (each is a full-screen pass).
    const behind = !this.groundFillsView()
    for (const o of [this.sky, this.stars, this.galaxies, this.meteors.group, this.globe, this.atmosphere]) o.visible = behind
    if (this.tiledGlobe) this.tiledGlobe.group.visible = behind
    this.clouds.visible &&= behind
    this.atmosphere.visible &&= glow > 0.001
    // Under the loaded map with a patch shown, the drawn globe writes neither colour nor depth: drawing it does nothing.
    this.globe.visible &&= globeMaterial.colorWrite || globeMaterial.depthWrite

    this.renderer.render(this.scene, this.camera)
  }
}

/** Frees everything a provider's patch owns: geometries and textures of the patch and its ring. */
function disposeTerrain(terrain: TerrainPatch): void {
  terrain.geometry.dispose()
  terrain.textures?.image.dispose()
  terrain.textures?.tint.dispose()
  for (const ring of terrain.rings ?? []) {
    ring.geometry.dispose()
    ring.textures.image.dispose()
    ring.textures.tint.dispose()
  }
}
