import { Mesh, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Material, type Object3D } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { MARS_RADIUS } from './constants'
import { DEFAULT_ORBIT_POSE } from './flight'
import { createAtmosphere, createGlobe, createStars, type SunUniform } from './planet'
import { PALETTE } from './shaders'

const IDLE_RESUME_MS = 2500

/** Owns the canvas: renderer, camera, controls and everything drawn. React never touches the scene graph. */
export class MarsScene {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera: PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly resizeObserver: ResizeObserver
  private readonly sun: SunUniform = { value: new Vector3(-0.6, 0.4, 0.7).normalize() }
  private reducedMotion: boolean
  private idleResumeAt = 0

  private readonly canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }) {
    this.canvas = canvas
    this.reducedMotion = opts.reducedMotion

    this.renderer = new WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(PALETTE.twilight)

    this.camera = new PerspectiveCamera(40, 1, 0.01, 200)
    this.camera.position.copy(DEFAULT_ORBIT_POSE.position)
    this.camera.lookAt(DEFAULT_ORBIT_POSE.target)

    this.scene.add(createStars(), createGlobe(this.sun), createAtmosphere(this.sun))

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

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
    this.resize()

    this.renderer.setAnimationLoop(() => this.frame())
  }

  setReducedMotion(value: boolean): void {
    this.reducedMotion = value
    if (value) this.controls.autoRotate = false
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null)
    this.resizeObserver.disconnect()
    this.controls.dispose()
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

  private resize(): void {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width === 0 || height === 0) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private frame(): void {
    if (!this.reducedMotion && !this.controls.autoRotate && performance.now() > this.idleResumeAt && this.idleResumeAt > 0) {
      this.controls.autoRotate = true
    }
    this.controls.update()
    this.camera.updateMatrixWorld()
    // Light the planet from the camera's upper left so every angle shows relief.
    this.sun.value.set(-0.6, 0.4, 0.7).transformDirection(this.camera.matrixWorld)
    this.renderer.render(this.scene, this.camera)
  }
}
