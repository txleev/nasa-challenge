import { describe, expect, it } from 'vitest';
import { applyCorrections, applyRamp, fitCorrections, levelLuminance, ramp, RAMP, stretchOf, type LevelPicture } from './surfaceGrade';

const KEYS = ['hirise', 'ctx', 'viking'];
const M = [0.25, 5, 232];
function toneMatch(L: Float32Array, p: LevelPicture) { applyCorrections(L, p, fitCorrections([{ L, p }])); }

type Px = { rgb: number; src: number; under?: number; underLum?: number };

function picture(w: number, baseIdx: number, fill: (i: number, j: number) => Px): LevelPicture {
  const n = w * w, rgba = new Uint8ClampedArray(n * 4), src = new Uint8Array(n), underSrc = new Uint8Array(n).fill(255), underLum = new Float32Array(n).fill(NaN);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const q = j * w + i, f = fill(i, j);
    rgba.set([f.rgb, f.rgb, f.rgb, 255], q * 4);
    src[q] = f.src;
    if (f.under != null) { underSrc[q] = f.under; underLum[q] = f.underLum!; }
  }
  // Sources by index: the last one is the base. Block = under-pixel / mpp = 4 px for these tests.
  const keys = baseIdx === 1 ? ['ctx', 'viking'] : KEYS, m = baseIdx === 1 ? [5, 20] : [0.25, 5, 20];
  void M;
  return { rgba, w, src, underSrc, underLum, baseIdx, srcKey: keys, srcM: m, mpp: 5 };
}
const meanOf = (L: Float32Array, w: number, pick: (i: number, j: number) => boolean) => {
  let s = 0, n = 0;
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) if (pick(i, j)) { s += L[j * w + i]; n++; }
  return s / n;
};
const lumOf = (p: LevelPicture) => { const L = new Float32Array(p.src.length); for (let q = 0; q < L.length; q++) L[q] = p.rgba[q * 4]; return L; };

describe('surfaceGrade (Indira colour correction)', () => {
  it('ramp ends and middle follow the Mars ramp', () => {
    expect(ramp(0)).toEqual(RAMP[0][1]);
    expect(ramp(1)).toEqual(RAMP[3][1]);
    expect(ramp(2)).toEqual(RAMP[3][1]);
    const mid = ramp(0.5);
    expect(mid[0]).toBeGreaterThan(RAMP[1][1][0]);
    expect(mid[0]).toBeLessThan(RAMP[2][1][0]);
  });

  it('tone-matches a too-bright detail source to the base under it', () => {
    const base = (i: number, j: number) => 80 + ((i * 7 + j * 13) % 40);
    const p = picture(64, 1, (i, j) => (i < 32 ? { rgb: base(i, j) + 60, src: 0, under: 1, underLum: base(i, j) } : { rgb: base(i, j), src: 1 }));
    const L = lumOf(p);
    toneMatch(L, p);
    expect(Math.abs(meanOf(L, 64, (i) => i < 32) - meanOf(L, 64, (i) => i >= 32))).toBeLessThan(3);
  });

  it('chains: HiRISE is matched to CTX after CTX is matched to the base', () => {
    // base (2) = 100; CTX (1) reads 40 too dark over it; HiRISE (0) reads 30 brighter than raw CTX.
    const tex = (i: number, j: number) => ((i * 5 + j * 3) % 20);
    const p = picture(64, 2, (i, j) => {
      const ctx = 60 + tex(i, j);
      if (i < 16 && j < 16) return { rgb: ctx + 30, src: 0, under: 1, underLum: ctx };
      return { rgb: ctx, src: 1, under: 2, underLum: 100 + tex(i, j) };
    });
    const L = lumOf(p);
    toneMatch(L, p);
    const hi = meanOf(L, 64, (i, j) => i < 16 && j < 16), ctx = meanOf(L, 64, (i, j) => !(i < 16 && j < 16));
    expect(Math.abs(ctx - 110)).toBeLessThan(3);
    expect(Math.abs(hi - ctx)).toBeLessThan(3);
  });

  it('one source gets the same correction at every level (no darker rectangles)', () => {
    // Level A: CTX over a bright base; level B (a small inner area): the same CTX over a locally darker base.
    const tex = (i: number, j: number) => ((i * 5 + j * 3) % 20);
    const A = picture(64, 1, (i, j) => ({ rgb: 60 + tex(i, j), src: 0, under: 1, underLum: 100 + tex(i, j) }));
    const B = picture(64, 1, (i, j) => ({ rgb: 60 + tex(i, j), src: 0, under: 1, underLum: 70 + tex(i, j) }));
    const LA = lumOf(A), LB = lumOf(B);
    const fix = fitCorrections([{ L: LA, p: A }, { L: LB, p: B }]);
    applyCorrections(LA, A, fix);
    applyCorrections(LB, B, fix);
    expect(LA[0]).toBeCloseTo(LB[0], 5);
    expect(LA[1000]).toBeCloseTo(LB[1000], 5);
  });

  it('shared stretch maps the range onto the whole ramp; no-data pixels get the dust colour', () => {
    const p = picture(16, 1, (i) => ({ rgb: i * 16, src: i === 0 ? 255 : 1 }));
    const L = levelLuminance(p);
    expect(Number.isNaN(L[0])).toBe(true);
    const s = stretchOf(L);
    expect(s.lo).toBeLessThan(s.hi);
    applyRamp(p, L, s);
    expect(Array.from(p.rgba.slice(15 * 4, 15 * 4 + 3))).toEqual(RAMP[3][1].map(Math.round));
  });
});
