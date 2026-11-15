// Surface colour correction for the 3D terrain, taken from feat/indira-layout (frontend/scripts/build-sitepack.mjs):
// every picture is reduced to luminance, the detail sources (HiRISE, CTX) are tone-matched to the coarse base
// (Viking) under them, one contrast stretch (0.5-99.5 %, from the wide level) is shared by all levels, and the
// result is mapped through the same Mars colour ramp. So the nested levels blend, and the colours are a
// consistent Mars ramp, not true colour. Only the picture changes: elevation, overlays and routes are untouched.

/** Indira's Mars colour ramp: dark basalt -> rust -> ochre -> pale dust. */
export const RAMP: [number, [number, number, number]][] = [
  [0, [38, 25, 21]],
  [0.35, [104, 66, 46]],
  [0.65, [160, 108, 74]],
  [1, [222, 182, 142]],
];
/** Colour for pixels with no picture at all (Indira: ramp(0.45)). */
export const NO_DATA_T = 0.45;

export function ramp(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < RAMP.length; i++) {
    if (x <= RAMP[i][0]) {
      const [t0, a] = RAMP[i - 1], [t1, b] = RAMP[i];
      const f = (x - t0) / (t1 - t0);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    }
  }
  return RAMP[RAMP.length - 1][1];
}

export const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** One composed level: its RGBA pixels, which source each pixel came from, and what lies under it. */
export interface LevelPicture {
  rgba: Uint8ClampedArray;
  w: number;
  /** Index of the source set each pixel was taken from; `baseIdx` = the coarse colour base; 255 = no data. */
  src: Uint8Array;
  /** The next coarser source under each pixel (255 = none) and its raw luminance. */
  underSrc: Uint8Array;
  underLum: Float32Array;
  baseIdx: number;
  /** Per source index: a stable name (same source = same name at every level) and its native pixel, metres. */
  srcKey: string[];
  srcM: number[];
  /** This level's ground pixel, metres. */
  mpp: number;
}

export type Corrections = Map<string, { gain: number; offset: number }>;

/**
 * One brightness correction per source, shared by every level (Indira fits HiRISE to CTX once). Coarse to fine,
 * so corrections chain: CTX is fitted to the base first, then HiRISE to the corrected CTX. Block means about one
 * under-pixel wide put both sides at the same scale; blocks from all levels are pooled. L' = gain·L + offset with
 * the spread ratio keeps the detail's contrast and matches its brightness. Few blocks: match means only.
 */
export function fitCorrections(levels: { L: Float32Array; p: LevelPicture }[]): Corrections {
  const fix: Corrections = new Map();
  const keys = new Map<string, number>(); // detail source -> native metres
  for (const { p } of levels) p.srcKey.forEach((k, n) => { if (n !== p.baseIdx && k) keys.set(k, p.srcM[n]); });
  for (const key of [...keys.keys()].sort((a, b) => keys.get(b)! - keys.get(a)!)) {
    const xs: number[] = [], ys: number[] = [];
    let sx = 0, sy = 0, cnt = 0;
    for (const { L, p } of levels) {
      const n = p.srcKey.indexOf(key);
      if (n < 0 || n === p.baseIdx) continue;
      const { w, src, underSrc, underLum } = p;
      const h = Math.floor(L.length / w);
      const under = (q: number) => {
        const f = fix.get(p.srcKey[underSrc[q]]);
        return f ? f.gain * underLum[q] + f.offset : underLum[q];
      };
      // Block = one native pixel of the coarser source most often under this one, in this level's pixels.
      const counts = new Map<number, number>();
      for (let q = 0; q < src.length; q++) if (src[q] === n && underSrc[q] !== 255) counts.set(underSrc[q], (counts.get(underSrc[q]) ?? 0) + 1);
      if (!counts.size) continue;
      const u = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const block = Math.max(4, Math.min(64, Math.round(p.srcM[u] / p.mpp)));
      for (let by = 0; by + block <= h; by += block) {
        for (let bx = 0; bx + block <= w; bx += block) {
          let a = 0, b = 0, k = 0;
          for (let j = by; j < by + block; j++) {
            for (let i = bx; i < bx + block; i++) {
              const q = j * w + i;
              if (src[q] !== n || underSrc[q] === 255 || Number.isNaN(underLum[q])) continue;
              a += L[q]; b += under(q); k++;
            }
          }
          if (k > 0) { sx += a; sy += b; cnt += k; }
          if (k >= block * block * 0.9) { xs.push(a / k); ys.push(b / k); }
        }
      }
    }
    if (!cnt) continue;
    let gain = 1, offset = sy / cnt - sx / cnt;
    if (xs.length >= 12) {
      const mx = xs.reduce((t, v) => t + v, 0) / xs.length, my = ys.reduce((t, v) => t + v, 0) / ys.length;
      const vx = xs.reduce((t, v) => t + (v - mx) ** 2, 0), vy = ys.reduce((t, v) => t + (v - my) ** 2, 0);
      if (vx > 1e-6 && vy > 1e-6) {
        gain = Math.min(1.6, Math.max(0.6, Math.sqrt(vy / vx)));
        offset = my - gain * mx;
      }
    }
    fix.set(key, { gain, offset });
  }
  return fix;
}

/** Apply the shared per-source corrections to one level. */
export function applyCorrections(L: Float32Array, p: LevelPicture, fix: Corrections): void {
  const per = p.srcKey.map((k) => fix.get(k));
  for (let q = 0; q < L.length; q++) {
    const f = p.src[q] === 255 ? undefined : per[p.src[q]];
    if (f) L[q] = f.gain * L[q] + f.offset;
  }
}

/** Raw luminance of a composed level; NaN where there is no picture. */
export function levelLuminance(p: LevelPicture): Float32Array {
  const L = new Float32Array(p.src.length);
  for (let q = 0; q < L.length; q++) {
    L[q] = p.src[q] === 255 ? NaN : luminance(p.rgba[q * 4], p.rgba[q * 4 + 1], p.rgba[q * 4 + 2]);
  }
  return L;
}

/** All levels: shared corrections, one stretch from the `stretchFrom` level, then the Mars ramp. */
export function gradeLevels(levels: LevelPicture[], stretchFrom: number): void {
  const Ls = levels.map(levelLuminance);
  const fix = fitCorrections(levels.map((p, i) => ({ L: Ls[i], p })));
  levels.forEach((p, i) => applyCorrections(Ls[i], p, fix));
  const s = stretchOf(Ls[stretchFrom]);
  levels.forEach((p, i) => applyRamp(p, Ls[i], s));
}

/** Contrast stretch from the 0.5th and 99.5th percentiles (Indira: sampled from the wide view). */
export function stretchOf(L: Float32Array): { lo: number; hi: number } {
  const step = Math.max(1, Math.floor(L.length / 60000));
  const vals: number[] = [];
  for (let q = 0; q < L.length; q += step) if (!Number.isNaN(L[q])) vals.push(L[q]);
  if (vals.length < 2) return { lo: 0, hi: 255 };
  vals.sort((a, b) => a - b);
  const lo = vals[Math.floor(vals.length * 0.005)], hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.995))];
  return hi - lo > 1 ? { lo, hi } : { lo: lo - 1, hi: lo + 1 };
}

/** Write the ramp colours into the level's RGBA with the shared stretch. */
export function applyRamp(p: LevelPicture, L: Float32Array, s: { lo: number; hi: number }): void {
  const span = s.hi - s.lo;
  const none = ramp(NO_DATA_T);
  for (let q = 0; q < L.length; q++) {
    const c = Number.isNaN(L[q]) ? none : ramp((L[q] - s.lo) / span);
    p.rgba[q * 4] = c[0]; p.rgba[q * 4 + 1] = c[1]; p.rgba[q * 4 + 2] = c[2]; p.rgba[q * 4 + 3] = 255;
  }
}
