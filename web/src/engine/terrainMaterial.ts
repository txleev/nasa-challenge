import { ShaderMaterial } from 'three'
import type { SunUniform } from './planet'
import { displayColor, NOISE_GLSL, PALETTE } from './shaders'

const vertex = /* glsl */ `
attribute float aHeight;
varying float vHeight;
varying vec2 vUv;
varying vec3 vPos;
varying vec3 vWorldNormal;
void main() {
  vHeight = aHeight;
  vUv = uv;
  vPos = position;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const fragment = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uRegolith;
uniform vec3 uDust;
uniform float uOpacity;
uniform float uDetail;
varying float vHeight;
varying vec2 vUv;
varying vec3 vPos;
varying vec3 vWorldNormal;
${NOISE_GLSL}
void main() {
  vec3 p = vPos * uDetail;
  float n1 = fbm(p);
  float n2 = fbm(p * 3.7 + 11.0);
  float n3 = vnoise(p * 21.0);

  vec3 low = uRegolith * 0.62;
  vec3 high = mix(uRegolith, uDust, 0.75);
  vec3 albedo = mix(low, high, smoothstep(-0.7, 0.9, vHeight));
  albedo = mix(albedo, albedo * 0.55, smoothstep(0.45, 0.7, n1) * 0.6);
  albedo *= (0.7 + 0.6 * n2) * (0.9 + 0.2 * n3);

  float diffuse = smoothstep(-0.1, 0.9, dot(normalize(vWorldNormal), uSun));
  vec3 color = albedo * (vec3(0.09, 0.12, 0.16) + diffuse * vec3(1.05, 1.0, 0.94));

  // Fade the outer edge so the patch melts into the globe underneath.
  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  gl_FragColor = vec4(color, uOpacity * smoothstep(0.0, 0.22, edge));
}
`

/** Terrain patch shading. Detail scales with the patch so every place shows a similar amount of texture. */
export function createTerrainMaterial(sun: SunUniform, spanDeg: number): ShaderMaterial {
  const spanRad = (spanDeg * Math.PI) / 180
  return new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    uniforms: {
      uSun: sun,
      uRegolith: { value: displayColor(PALETTE.regolith) },
      uDust: { value: displayColor(PALETTE.dust) },
      uOpacity: { value: 0 },
      uDetail: { value: 5 / spanRad },
    },
  })
}
