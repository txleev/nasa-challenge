import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  FrontSide,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import { MARS_RADIUS } from './constants'
import { RELIEF_GLSL, type ReliefUniforms } from './relief'
import { displayColor, NOISE_GLSL, PALETTE } from './shaders'

const ATMOSPHERE_RADIUS = MARS_RADIUS * 1.05
/**
 * The drawn globe sits this far (world units, about 7 km) under the raised imagery tiles. Its facets are coarser than
 * theirs, so without the gap its depth would poke through them on steep relief.
 */
const GLOBE_SINK = 0.002

/** Direction toward the sun in world space. MarsScene keeps it pinned to the camera each frame. */
export interface SunUniform {
  value: Vector3
}

const globeVertex = /* glsl */ `
${RELIEF_GLSL}
uniform float uSink;
varying vec3 vObj;
varying vec3 vViewNormal;
void main() {
  vObj = position;
  vec3 dir = normalize(position);
  vViewNormal = normalize(normalMatrix * normal);
  vec3 raised = dir * (1.0 + reliefHeight(dir) - uSink * uReliefOn);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(raised, 1.0);
}
`

const globeFragment = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uRegolith;
uniform vec3 uDust;
uniform vec3 uFrost;
uniform vec3 uHalo;
uniform float uStrength;
uniform float uCovered;
varying vec3 vObj;
varying vec3 vViewNormal;
${NOISE_GLSL}
${RELIEF_GLSL}
void main() {
  vec3 p = normalize(vObj);
  // Under a loaded map nobody sees this surface, so skip the noise (it is the costliest thing on screen).
  vec3 albedo = uRegolith * 0.5;
  if (uCovered < 0.5) {
    float large = fbm(p * 2.2);
    float mid = fbm(p * 7.0 + 3.0);
    float fine = fbm(p * 28.0);
    vec3 bright = mix(uRegolith, uDust, smoothstep(0.35, 0.7, mid) * 0.55);
    vec3 dim = uRegolith * 0.38 + vec3(0.02, 0.03, 0.04);
    albedo = mix(bright, dim, smoothstep(0.42, 0.62, large) * 0.75);
    albedo *= 0.62 + 0.76 * fine;
    float cap = smoothstep(0.935 + 0.03 * (mid - 0.5), 0.985, abs(p.y));
    albedo = mix(albedo, mix(uFrost, uHalo, 0.15), cap * 0.8);
  }

  // The globe is never rotated or scaled, so its object space is world space.
  vec3 n = uCovered < 0.5 ? reliefNormal(p) : p;
  float ndl = dot(n, uSun);
  float diffuse = smoothstep(-0.12, 0.85, ndl);
  vec3 ambient = vec3(0.045, 0.07, 0.1);
  vec3 color = albedo * (ambient + diffuse * vec3(1.05, 1.0, 0.94));

  float rim = pow(1.0 - max(dot(normalize(vViewNormal), vec3(0.0, 0.0, 1.0)), 0.0), 3.0);
  color += uHalo * rim * 0.4 * (0.35 + 0.65 * diffuse) * uStrength;

  gl_FragColor = vec4(color, 1.0);
}
`

/** The procedural globe, raised and shaded by `relief` once the global elevation map is in. */
export function createGlobe(sun: SunUniform, relief: ReliefUniforms): Mesh {
  const material = new ShaderMaterial({
    vertexShader: globeVertex,
    fragmentShader: globeFragment,
    side: FrontSide,
    uniforms: {
      uSun: sun,
      uRegolith: { value: displayColor(PALETTE.regolith) },
      uDust: { value: displayColor(PALETTE.dust) },
      uFrost: { value: displayColor(PALETTE.frost) },
      uHalo: { value: displayColor(PALETTE.halo) },
      uStrength: { value: 1 },
      uCovered: { value: 0 },
      uSink: { value: GLOBE_SINK },
      ...relief,
    },
  })
  // Fine enough (about 0.9 degrees a facet) for the 0.25 degree height map to show its big features in outline.
  return new Mesh(new SphereGeometry(MARS_RADIUS, 400, 200), material)
}

const atmosphereVertex = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

// The glow is computed from geometry, not from depth: a ray that hits the planet is discarded,
// and a ray that misses it glows according to how closely it grazes the surface.
const atmosphereFragment = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uHalo;
uniform float uStrength;
uniform float uShellRadius;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
${RELIEF_GLSL}
void main() {
  vec3 rd = normalize(vWorldPos - cameraPosition);
  float along = dot(cameraPosition, rd);
  vec3 closest = cameraPosition + rd * -along;
  float nearest = length(closest);
  // The ray hits the planet if it passes under the real ground where it comes closest to the centre (the limb).
  float ground = 1.0 + reliefHeight(closest / max(nearest, 1e-6));
  if (along < 0.0 && nearest < ground) discard;
  float glow = pow(clamp((uShellRadius - nearest) / (uShellRadius - 1.0), 0.0, 1.0), 2.2);
  float lit = 0.3 + 0.7 * smoothstep(-0.4, 0.8, dot(normalize(vWorldNormal), uSun));
  gl_FragColor = vec4(uHalo * glow * lit * 0.9 * uStrength, 1.0);
}
`

/** A slightly larger back-faced shell whose edge glows pale blue, like a Martian sunset sky. */
export function createAtmosphere(sun: SunUniform, relief: ReliefUniforms): Mesh {
  const material = new ShaderMaterial({
    vertexShader: atmosphereVertex,
    fragmentShader: atmosphereFragment,
    side: BackSide,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    // Occlusion by the planet is done analytically in the shader, so the glow never depends on the depth buffer.
    depthTest: false,
    uniforms: {
      uSun: sun,
      uHalo: { value: displayColor(PALETTE.halo) },
      uStrength: { value: 1 },
      uShellRadius: { value: ATMOSPHERE_RADIUS },
      ...relief,
    },
  })
  return new Mesh(new SphereGeometry(ATMOSPHERE_RADIUS, 96, 64), material)
}

/** Small deterministic PRNG so the sky looks the same on every load. */
export function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function createStars(count = 1800): Points {
  const rand = mulberry32(5)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const cool = new Color(PALETTE.halo)
  const warm = new Color(PALETTE.dust)
  const tint = new Color()
  for (let i = 0; i < count; i++) {
    const z = rand() * 2 - 1
    const angle = rand() * Math.PI * 2
    const ring = Math.sqrt(1 - z * z)
    positions.set([Math.cos(angle) * ring * 80, z * 80, Math.sin(angle) * ring * 80], i * 3)
    tint.copy(cool).lerp(warm, rand() * rand()).multiplyScalar(0.35 + 0.65 * rand())
    colors.set([tint.r, tint.g, tint.b], i * 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  const material = new PointsMaterial({ size: 1.4, sizeAttenuation: false, vertexColors: true, depthWrite: false })
  return new Points(geometry, material)
}
