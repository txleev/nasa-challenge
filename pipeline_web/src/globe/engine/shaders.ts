import { Color, LinearSRGBColorSpace } from 'three'

/** Shader colours are written and shown as plain display values (no colour-space conversion). */
export const displayColor = (hex: number): Color => new Color().setHex(hex, LinearSRGBColorSpace)

export const PALETTE = {
  twilight: 0x0c1822,
  basalt: 0x1b2b38,
  frost: 0xdde7ec,
  dust: 0xc99a6b,
  regolith: 0xa8482f,
  halo: 0x8fcbea,
} as const

/** Seam-free 3D value noise, usable on a sphere or a terrain patch. */
export const NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 6; i++) {
    s += a * vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
/** Four octaves: for large, soft shapes where the last two of fbm add nothing visible. */
float fbm4(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
`
