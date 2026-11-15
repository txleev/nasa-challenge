import { ShaderMaterial, type Texture } from 'three'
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

const realFragment = /* glsl */ `
uniform sampler2D uImage;
uniform sampler2D uTint;
uniform vec3 uSun;
uniform float uOpacity;
uniform float uEdgeFade;
uniform float uLayer;
uniform float uHeightMin;
uniform float uHeightMax;
varying float vHeight;
varying vec2 vUv;
varying vec3 vWorldNormal;

// Elevation colours, low to high: deep blue, cyan, green, yellow, orange, brown, white (as on MOLA maps).
vec3 elevationColour(float t) {
  vec3 c0 = vec3(0.10, 0.18, 0.48);
  vec3 c1 = vec3(0.12, 0.55, 0.75);
  vec3 c2 = vec3(0.30, 0.68, 0.36);
  vec3 c3 = vec3(0.90, 0.84, 0.36);
  vec3 c4 = vec3(0.88, 0.52, 0.22);
  vec3 c5 = vec3(0.55, 0.30, 0.20);
  vec3 c6 = vec3(0.96, 0.95, 0.93);
  float x = clamp(t, 0.0, 1.0) * 6.0;
  if (x < 1.0) return mix(c0, c1, x);
  if (x < 2.0) return mix(c1, c2, x - 1.0);
  if (x < 3.0) return mix(c2, c3, x - 2.0);
  if (x < 4.0) return mix(c3, c4, x - 3.0);
  if (x < 5.0) return mix(c4, c5, x - 4.0);
  return mix(c5, c6, x - 5.0);
}

void main() {
  float diffuse = smoothstep(-0.1, 0.9, dot(normalize(vWorldNormal), uSun));
  vec3 color;
  if (uLayer < 0.5) {
    // The textures are not flipped on upload, so row 0 (the north edge of the map) is at v = 0.
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    float grey = texture2D(uImage, uv).r;
    vec3 tint = texture2D(uTint, uv).rgb;
    // The tint only supplies hue: dividing by its brightness leaves the brightness to the photo.
    vec3 hue = mix(vec3(1.0), tint / max(dot(tint, vec3(0.299, 0.587, 0.114)), 0.05), 0.6); // 0.6: Viking colour is strongly stylised
    vec3 albedo = hue * grey * 1.1;
    // Gentle lighting. The photo already holds its own shadows (the Sun was somewhere else when it was taken), so a
    // strong light from the scene's Sun would count shadows twice; the mesh shading only adds a little relief.
    color = albedo * (0.6 + 0.5 * diffuse);
  } else {
    // Elevation: colour by real height, with full shading so slopes read clearly (there is no photo shadow to double).
    vec3 albedo = elevationColour((vHeight - uHeightMin) / (uHeightMax - uHeightMin));
    color = albedo * (0.25 + 0.95 * diffuse);
  }

  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), uOpacity * smoothstep(0.0, uEdgeFade, edge));
}
`

export type TerrainLayerName = 'photo' | 'elevation'

/**
 * Shading for a patch or ring built from a site pack. Photo layer: grey from the photo, hue from the colour crop.
 * Elevation layer: colours by real height (`aHeight`, metres) over `heightRange`.
 */
export function createRealTerrainMaterial(
  sun: SunUniform,
  textures: { image: Texture; tint: Texture },
  edgeFade: number,
  heightRange: { min: number; max: number },
): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: realFragment,
    transparent: true,
    uniforms: {
      uSun: sun,
      uImage: { value: textures.image },
      uTint: { value: textures.tint },
      uOpacity: { value: 0 },
      uEdgeFade: { value: edgeFade },
      uLayer: { value: 0 },
      uHeightMin: { value: heightRange.min },
      uHeightMax: { value: Math.max(heightRange.max, heightRange.min + 1) },
    },
  })
}

/** Shows the photo or the elevation colours. Materials without layers (procedural) are left alone. */
export function setTerrainLayer(material: ShaderMaterial, layer: TerrainLayerName): void {
  const uniform = material.uniforms.uLayer
  if (uniform) uniform.value = layer === 'elevation' ? 1 : 0
}
