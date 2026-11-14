import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping, type Texture } from 'three'
import { MARS_RADIUS_KM } from './constants'
import type { GlobalElevation } from './globalElevation'

/**
 * Relief for the whole globe from the global elevation map: the procedural globe and the imagery tiles are raised by
 * the real height and lit with normals from its slopes, so mountains, canyons and basins read from orbit.
 */

/** Vertical exaggeration of the globe in orbit. Real relief is under 1% of the radius and would look flat. */
export const GLOBE_EXAGGERATION = 5

/** World units per kilometre of height at an exaggeration (the planet's radius is 1). */
export function worldPerKm(exaggeration: number): number {
  return exaggeration / MARS_RADIUS_KM
}

/**
 * The globe's exaggeration: its own in orbit, moving to the site map's as that map fades in, so the globe and the
 * site map (built at the site's exaggeration) meet at the same heights.
 */
export function reliefExaggeration(siteExaggeration: number | null, siteOpacity: number): number {
  if (siteExaggeration === null) return GLOBE_EXAGGERATION
  const t = Math.min(1, Math.max(0, siteOpacity))
  return GLOBE_EXAGGERATION + (siteExaggeration - GLOBE_EXAGGERATION) * t
}

/** The global map in kilometres as a half-float texture: row 0 is 90 N, column 0 is 180 W. Linear, no mipmaps. */
export function createElevationTexture(elevation: GlobalElevation): DataTexture {
  const { width, height } = elevation.meta
  const km = elevation.kilometres()
  const half = new Uint16Array(km.length)
  for (let i = 0; i < km.length; i++) half[i] = DataUtils.toHalfFloat(km[i])
  const texture = new DataTexture(half, width, height, RedFormat, HalfFloatType)
  texture.wrapS = RepeatWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = false
  texture.flipY = false
  texture.needsUpdate = true
  return texture
}

export interface ReliefUniforms {
  uElevation: { value: Texture }
  uElevationSize: { value: [number, number] }
  /** World units per kilometre of height. */
  uReliefScale: { value: number }
  /** 0 until the map has loaded: the globe stays a smooth sphere. */
  uReliefOn: { value: number }
}

/** Shared by every globe material; MarsScene fills in the map once it loads and moves the scale every frame. */
export function createReliefUniforms(): ReliefUniforms {
  const empty = new DataTexture(new Uint16Array([0]), 1, 1, RedFormat, HalfFloatType)
  empty.needsUpdate = true
  return {
    uElevation: { value: empty },
    uElevationSize: { value: [1, 1] },
    uReliefScale: { value: worldPerKm(GLOBE_EXAGGERATION) },
    uReliefOn: { value: 0 },
  }
}

/**
 * GLSL for both stages. `dir` is a unit vector in the planet's frame (+Y north, longitude 0 on +X, 90 E on -Z).
 * Sampling uses textureLod: there are no mipmaps, and the longitude wrap would upset derivative-based level choice.
 */
export const RELIEF_GLSL = /* glsl */ `
uniform sampler2D uElevation;
uniform vec2 uElevationSize;
uniform float uReliefScale;
uniform float uReliefOn;

vec2 reliefUv(vec3 dir) {
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float lon = atan(-dir.z, dir.x);
  return vec2(lon / 6.28318530718 + 0.5, 0.5 - lat / 3.14159265359);
}

float reliefKmAt(vec2 uv) {
  return textureLod(uElevation, uv, 0.0).r;
}

/** Height above the unit sphere in world units (0 until the map has loaded). */
float reliefHeight(vec3 dir) {
  return reliefKmAt(reliefUv(dir)) * uReliefScale * uReliefOn;
}

/** Surface normal of the raised globe, from the map's slopes at the same exaggeration as the heights. */
vec3 reliefNormal(vec3 dir) {
  if (uReliefOn < 0.5) return dir;
  vec2 uv = reliefUv(dir);
  vec2 texel = 1.0 / uElevationSize;
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float lon = atan(-dir.z, dir.x);
  float dLon = 6.28318530718 * texel.x;
  float dLat = 3.14159265359 * texel.y;
  float hE = reliefKmAt(uv + vec2(texel.x, 0.0)) - reliefKmAt(uv - vec2(texel.x, 0.0));
  float hN = reliefKmAt(uv - vec2(0.0, texel.y)) - reliefKmAt(uv + vec2(0.0, texel.y));
  float slopeE = hE * uReliefScale / (2.0 * dLon * max(cos(lat), 0.05));
  float slopeN = hN * uReliefScale / (2.0 * dLat);
  vec3 east = vec3(-sin(lon), 0.0, -cos(lon));
  vec3 north = vec3(-sin(lat) * cos(lon), cos(lat), sin(lat) * sin(lon));
  return normalize(dir - slopeE * east - slopeN * north);
}
`
