import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Camera,
} from 'three'
import { mulberry32, type SunUniform } from './planet'
import { NOISE_GLSL } from './shaders'

/**
 * Everything around the planet: a deep sky with a faint galactic band and nebulae, twinkling stars, a few distant
 * galaxies, falling stars now and then, and a thin layer of Mars water-ice clouds. Nothing here is real data; it is
 * scenery, kept faint so the planet stays the subject.
 */

const SKY_RADIUS = 95
const STAR_RADIUS = 80
const GALAXY_RADIUS = 75
const METEOR_RADIUS = 60

/** Direction of the galactic band's pole; the band runs around the sky at right angles to it. */
// Chosen so the band crosses the dark sky beside Mars in the opening frame.
const BAND_POLE = new Vector3(0.255, 0.63, -0.716).normalize()

// ---- sky ------------------------------------------------------------------------------------------------------------

// The sky is smooth, so its noise is worked out per vertex of a fine sphere and blended across each triangle: the
// same look for a fraction of the cost of working it out for every pixel on screen.
const skyVertex = /* glsl */ `
uniform vec3 uBase;
uniform vec3 uViolet;
uniform vec3 uTeal;
uniform vec3 uBand;
uniform vec3 uPole;
varying vec3 vColor;
${NOISE_GLSL}
void main() {
  vec3 d = normalize(position);
  float band = exp(-pow(dot(d, uPole) / 0.24, 2.0));
  float f1 = fbm4(d * 2.1 + 3.0);
  float f2 = fbm4(d * 4.3 - 7.0);
  vec3 color = uBase;
  color += uViolet * smoothstep(0.42, 0.8, f1) * 0.26;
  color += uTeal * smoothstep(0.46, 0.84, f2) * 0.13;
  color += uBand * band * (0.07 + 0.22 * f2);
  // Dust lanes darken the band in places.
  color *= 1.0 - band * 0.4 * smoothstep(0.5, 0.75, fbm4(d * 9.0 + 1.7));
  vColor = color;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const skyFragment = /* glsl */ `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}
`

export function createSky(): Mesh {
  const material = new ShaderMaterial({
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: BackSide,
    depthWrite: false,
    uniforms: {
      uBase: { value: new Color(0x060913) },
      uViolet: { value: new Color(0x6d5aa8) },
      uTeal: { value: new Color(0x2d6f8c) },
      uBand: { value: new Color(0xb9b2c8) },
      uPole: { value: BAND_POLE.clone() },
    },
  })
  const sky = new Mesh(new SphereGeometry(SKY_RADIUS, 192, 128), material)
  sky.renderOrder = -20
  return sky
}

// ---- stars ----------------------------------------------------------------------------------------------------------

const starVertex = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uTime;
uniform float uPixelRatio;
uniform float uTwinkle;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = 1.0 - uTwinkle * 0.5 * (0.5 + 0.5 * sin(uTime * (0.8 + aPhase * 2.4) + aPhase * 40.0));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPixelRatio;
}
`

const starFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float glow = smoothstep(0.5, 0.0, r);
  gl_FragColor = vec4(vColor, glow * glow * vAlpha);
}
`

/** Star colours by temperature, hot to cool, with how common each is. */
const STAR_COLOURS: [number, number][] = [
  [0xaecbff, 0.18],
  [0xdfe8ff, 0.3],
  [0xfff6ea, 0.3],
  [0xffdcae, 0.15],
  [0xffb98a, 0.07],
]

export function createStarfield(count = 5200): Points<BufferGeometry, ShaderMaterial> {
  const rand = mulberry32(11)
  const positions = new Float32Array(count * 3)
  const colours = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const phases = new Float32Array(count)
  const p = new Vector3()
  const c = new Color()
  for (let i = 0; i < count; i++) {
    p.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1)
    if (p.lengthSq() < 1e-6) p.set(1, 0, 0)
    p.normalize()
    // Two in five stars crowd toward the galactic band.
    if (rand() < 0.4) p.addScaledVector(BAND_POLE, -p.dot(BAND_POLE) * (0.75 + 0.25 * rand())).normalize()
    positions.set([p.x * STAR_RADIUS, p.y * STAR_RADIUS, p.z * STAR_RADIUS], i * 3)
    let pick = rand()
    let hex = STAR_COLOURS[0][0]
    for (const [colour, share] of STAR_COLOURS) {
      hex = colour
      if ((pick -= share) <= 0) break
    }
    const brightness = 0.35 + 0.65 * rand() ** 2
    c.setHex(hex).multiplyScalar(brightness)
    colours.set([c.r, c.g, c.b], i * 3)
    // Most stars are faint points; a few are bright.
    sizes[i] = 1.2 + 3.6 * rand() ** 6
    phases[i] = rand()
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aColor', new Float32BufferAttribute(colours, 3))
  geometry.setAttribute('aSize', new Float32BufferAttribute(sizes, 1))
  geometry.setAttribute('aPhase', new Float32BufferAttribute(phases, 1))
  const material = new ShaderMaterial({
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 }, uTwinkle: { value: 1 } },
  })
  const stars = new Points(geometry, material)
  stars.renderOrder = -10
  stars.frustumCulled = false
  return stars
}

// ---- galaxies -------------------------------------------------------------------------------------------------------

const galaxyVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const galaxyFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uArms;
uniform float uTwist;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float core = exp(-r * r * 60.0);
  float arms = pow(0.5 + 0.5 * cos(uArms * (a + uTwist * log(r + 0.03))), 3.0);
  float disk = exp(-r * 3.4) * (0.3 + 0.7 * arms);
  float b = (core * 1.4 + disk * 0.55) * smoothstep(1.0, 0.55, r);
  gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.95, 0.86), core) * b * uStrength, 1.0);
}
`

/**
 * The orbit camera looks down at Mars from about 37 degrees above its equator and turns slowly around it, so the sky
 * beside the planet is a band below the horizon. Galaxies are spread around that band, so one or two are always in
 * view whichever way the camera faces, plus a few elsewhere.
 */
const GALAXIES = [
  { az: 0.3, y: -0.42, size: 7.5, arms: 2, twist: 2.4, tilt: 1.05, colour: 0xa9b8ff },
  { az: 1.15, y: -0.25, size: 4.5, arms: 2, twist: 3.2, tilt: 0.45, colour: 0xffd2b0 },
  { az: 2.0, y: -0.5, size: 6.5, arms: 3, twist: 1.8, tilt: 0.7, colour: 0xc6b3ff },
  { az: 2.9, y: -0.32, size: 5, arms: 0, twist: 0, tilt: 1.2, colour: 0xffe7c8 },
  { az: 3.7, y: -0.46, size: 8, arms: 2, twist: 2.8, tilt: 0.95, colour: 0xb7c4ff },
  { az: 4.6, y: -0.28, size: 4.5, arms: 2, twist: 2.2, tilt: 0.3, colour: 0xffd9bf },
  { az: 5.45, y: -0.52, size: 6, arms: 3, twist: 2.0, tilt: 0.8, colour: 0xaebfff },
  { az: 1.6, y: 0.55, size: 6, arms: 2, twist: 2.6, tilt: 0.9, colour: 0xc9bcff },
  { az: 4.1, y: 0.35, size: 4, arms: 0, twist: 0, tilt: 1.1, colour: 0xffe2c4 },
]

export function createGalaxies(): Group {
  const group = new Group()
  for (const [i, g] of GALAXIES.entries()) {
    const material = new ShaderMaterial({
      vertexShader: galaxyVertex,
      fragmentShader: galaxyFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: {
        uColor: { value: new Color(g.colour) },
        uArms: { value: g.arms },
        uTwist: { value: g.twist },
        uStrength: { value: 0.75 },
      },
    })
    const mesh = new Mesh(new PlaneGeometry(g.size, g.size), material)
    const ring = Math.sqrt(1 - g.y * g.y)
    mesh.position.set(Math.cos(g.az) * ring, g.y, Math.sin(g.az) * ring).multiplyScalar(GALAXY_RADIUS)
    mesh.lookAt(0, 0, 0)
    mesh.rotateZ(i * 1.3)
    mesh.rotateX(g.tilt) // seen at a slant, so each is an ellipse
    mesh.renderOrder = -15
    group.add(mesh)
  }
  return group
}

// ---- falling stars --------------------------------------------------------------------------------------------------

/** Brightness over a falling star's life, `t` from 0 to 1: up and down again, nothing outside. */
export function meteorEnvelope(t: number): number {
  if (!(t > 0) || t >= 1) return 0
  return Math.sin(Math.PI * t)
}

/** Seconds until the next falling star, from a uniform random number in [0, 1]. */
export function nextMeteorDelay(r: number): number {
  return 2.5 + 6.5 * r
}

interface Meteor {
  line: Line<BufferGeometry, LineBasicMaterial>
  start: Vector3
  velocity: Vector3
  life: number
  age: number
}

/** Streaks that cross the sky now and then, always somewhere in view. Off with reduced motion. */
export class Meteors {
  readonly group = new Group()
  private readonly pool: Meteor[] = []
  private readonly rand = mulberry32(23)
  private wait = 1.5

  constructor(size = 3) {
    for (let i = 0; i < size; i++) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(6), 3))
      // Bright head, dark tail: with additive blending dark is invisible, so the streak fades along its length.
      geometry.setAttribute('color', new Float32BufferAttribute([1, 0.97, 0.92, 0, 0, 0], 3))
      const material = new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
      })
      const line = new Line(geometry, material)
      line.frustumCulled = false
      line.renderOrder = -9
      line.visible = false
      this.group.add(line)
      this.pool.push({ line, start: new Vector3(), velocity: new Vector3(), life: 1, age: 1 })
    }
  }

  update(dt: number, camera: Camera, enabled: boolean): void {
    for (const m of this.pool) {
      if (m.age >= m.life) continue
      m.age += dt
      const t = m.age / m.life
      const head = m.start.clone().addScaledVector(m.velocity, m.age)
      const tail = head.clone().addScaledVector(m.velocity, -0.18 - 0.12 * Math.min(1, t * 3))
      const pos = m.line.geometry.getAttribute('position') as Float32BufferAttribute
      pos.setXYZ(0, head.x, head.y, head.z)
      pos.setXYZ(1, tail.x, tail.y, tail.z)
      pos.needsUpdate = true
      m.line.material.opacity = meteorEnvelope(t)
      m.line.visible = t < 1
    }
    if (!enabled) return
    this.wait -= dt
    if (this.wait > 0) return
    this.wait = nextMeteorDelay(this.rand())
    const free = this.pool.find((m) => m.age >= m.life)
    if (free) this.launch(free, camera)
  }

  private launch(m: Meteor, camera: Camera): void {
    const r = this.rand
    const forward = new Vector3()
    camera.getWorldDirection(forward)
    // Somewhere in the upper part of the view, behind the planet.
    const up = camera.up.clone().normalize()
    const side = new Vector3().crossVectors(forward, up).normalize()
    const dir = forward
      .clone()
      .addScaledVector(side, (r() - 0.5) * 0.9)
      .addScaledVector(up, 0.1 + r() * 0.35)
      .normalize()
    m.start.copy(camera.position).addScaledVector(dir, METEOR_RADIUS)
    const across = side.clone().multiplyScalar(r() < 0.5 ? -1 : 1).addScaledVector(up, -0.45 - r() * 0.4).normalize()
    m.velocity.copy(across).multiplyScalar(14 + r() * 10)
    m.life = 0.6 + r() * 0.5
    m.age = 0
  }

  dispose(): void {
    for (const m of this.pool) {
      m.line.geometry.dispose()
      m.line.material.dispose()
    }
  }
}

// ---- Mars clouds ----------------------------------------------------------------------------------------------------

const cloudVertex = /* glsl */ `
varying vec3 vPos;
varying vec3 vWorldNormal;
void main() {
  vPos = position;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const cloudFragment = /* glsl */ `
uniform vec3 uSun;
uniform float uTime;
uniform float uStrength;
varying vec3 vPos;
varying vec3 vWorldNormal;
${NOISE_GLSL}
void main() {
  vec3 d = normalize(vPos);
  vec3 p = d * 3.2 + vec3(uTime * 0.012, 0.0, uTime * 0.007);
  float n = fbm4(p);
  // Wisps stretched along the parallels, as Mars water-ice clouds often are.
  float streak = fbm4(vec3(p.x * 0.7, p.y * 5.0, p.z * 0.7) + 5.0);
  float c = smoothstep(0.6, 0.84, n * 0.55 + streak * 0.55);
  c *= 0.5 + 0.5 * smoothstep(0.25, 0.85, abs(d.y)); // thicker toward the poles
  float light = smoothstep(-0.1, 0.45, dot(normalize(vWorldNormal), uSun));
  gl_FragColor = vec4(vec3(0.93, 0.96, 1.0) * (0.4 + 0.6 * light), c * 0.26 * light * uStrength);
}
`

/** A thin cloud shell just above the globe. `uStrength` fades it out as the camera comes down to the surface. */
export function createClouds(sun: SunUniform): Mesh<SphereGeometry, ShaderMaterial> {
  const material = new ShaderMaterial({
    vertexShader: cloudVertex,
    fragmentShader: cloudFragment,
    transparent: true,
    depthWrite: false,
    uniforms: { uSun: sun, uTime: { value: 0 }, uStrength: { value: 1 } },
  })
  const clouds = new Mesh(new SphereGeometry(1.007, 128, 64), material)
  clouds.renderOrder = 2
  return clouds
}
