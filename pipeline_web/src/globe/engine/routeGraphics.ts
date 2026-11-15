import { CanvasTexture, Group, LinearFilter, Sprite, SpriteMaterial, SRGBColorSpace, type Vector3 } from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'

/** Route drawing: a thick sunset-blue line with a dark outline so it reads on bright and dark ground, and numbered markers. */

const LINE_PX = 5
const OUTLINE_PX = 10
const MARKER_PX = 42
const SUNSET = 0x9cc3ec
const ABYSS = 0x060913

/** A round marker with the waypoint's number: blue disc, white ring, dark numeral, soft shadow. */
function markerTexture(n: number): CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2
  ctx.shadowColor = 'rgba(6, 9, 19, 0.75)'
  ctx.shadowBlur = 14
  ctx.beginPath()
  ctx.arc(c, c, 40, 0, Math.PI * 2)
  ctx.fillStyle = '#9cc3ec'
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.lineWidth = 9
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.fillStyle = '#060913'
  ctx.font = `700 ${n < 10 ? 46 : 36}px "Unbounded Variable", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(n), c, c + 3)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  return texture
}

export class RouteGraphics {
  readonly group = new Group()
  private readonly outline: Line2
  private readonly line: Line2
  private markers: Sprite[] = []

  constructor() {
    const make = (color: number, width: number, opacity: number) =>
      new Line2(
        new LineGeometry(),
        new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthTest: false, worldUnits: false }),
      )
    this.outline = make(ABYSS, OUTLINE_PX, 0.55)
    this.line = make(SUNSET, LINE_PX, 1)
    for (const [i, l] of [this.outline, this.line].entries()) {
      l.renderOrder = 4 + i
      l.frustumCulled = false
      l.visible = false
      this.group.add(l)
    }
  }

  /** `path` follows the ground (world positions); `points` are the waypoints themselves. */
  set(path: Vector3[], points: Vector3[]): void {
    const flat = path.flatMap((p) => [p.x, p.y, p.z])
    for (const l of [this.outline, this.line]) {
      l.visible = path.length > 1
      if (path.length > 1) {
        l.geometry.dispose()
        l.geometry = new LineGeometry().setPositions(flat)
        l.computeLineDistances()
      }
    }
    this.clearMarkers()
    this.markers = points.map((p, i) => {
      const sprite = new Sprite(new SpriteMaterial({ map: markerTexture(i + 1), depthTest: false, transparent: true, sizeAttenuation: false }))
      sprite.position.copy(p)
      sprite.renderOrder = 6
      sprite.frustumCulled = false
      this.group.add(sprite)
      return sprite
    })
  }

  /**
   * Keeps line widths and marker sizes in screen pixels. `heightPx` is the canvas height in CSS pixels, `projectionY`
   * the camera projection's vertical scale (projectionMatrix.elements[5]).
   */
  setScreen(widthPx: number, heightPx: number, projectionY: number): void {
    for (const l of [this.outline, this.line]) l.material.resolution.set(widthPx, heightPx)
    const scale = (2 * MARKER_PX) / (projectionY * heightPx)
    for (const m of this.markers) m.scale.set(scale, scale, 1)
  }

  private clearMarkers(): void {
    for (const m of this.markers) {
      this.group.remove(m)
      m.material.map?.dispose()
      m.material.dispose()
    }
    this.markers = []
  }

  dispose(): void {
    this.clearMarkers()
    for (const l of [this.outline, this.line]) {
      l.geometry.dispose()
      l.material.dispose()
    }
  }
}
