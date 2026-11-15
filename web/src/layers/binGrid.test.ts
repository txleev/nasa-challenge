import { describe, expect, it } from 'vitest';
import { decodeFrame, frameFor, lsDist, mercRowLat, renderMercator, sample, type GridHeader, type GridIndex } from './binGrid';
import { lut } from './colormaps';

const h: GridHeader = { lon0: -180, dlon: 90, nlon: 4, lat0: 45, dlat: 90, nlat: 2, scale: 1, offset: 0, nodata: -9999, unit: 'K' };

function buf(frames: number[][]) {
  const a = new Float32Array(frames.flat());
  return a.buffer;
}

describe('binary grid', () => {
  it('decodes the requested frame with scale/offset and nodata', () => {
    const b = buf([[1, 2, 3, 4, 5, 6, 7, 8], [10, 20, -9999, 40, 50, 60, 70, 80]]);
    const f1 = decodeFrame(b, { ...h, scale: 2, offset: 1 }, 1);
    expect(f1[0]).toBe(21);
    expect(Number.isNaN(f1[2])).toBe(true);
  });

  it('samples bilinearly, wraps longitude and clamps latitude', () => {
    const v = new Float32Array([0, 10, 20, 30, 100, 110, 120, 130]); // north row then south row
    expect(sample(v, h, -180, 45)).toBe(0);
    expect(sample(v, h, -135, 45)).toBeCloseTo(5);
    expect(sample(v, h, 0, 0)).toBeCloseTo(70); // halfway between rows at lon 0 (cols 2): 20..120
    expect(sample(v, h, 135, 45)).toBeCloseTo(15); // between col 3 (30) and wrapped col 0 (0)
    expect(sample(v, h, -180, 89)).toBe(0); // clamp above first row
  });

  it('picks the nearest season / local time / altitude frame', () => {
    const idx: GridIndex = {
      grid: h, file: '{alt}.bin', frames_per_file: 144,
      time: { dimension: 'ls', values: [15, 45, 75, 105, 135, 165, 195, 225, 255, 285, 315, 345], frameStride: 12 },
      localTime: { values: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22], frameStride: 1 },
      altitude: { levels_km: [0, 10, 20, 40, 60] },
    };
    const r = frameFor(idx, 'data/atmo/mcd/temp/index.json', { ls: 200, lt: 14.4, altKm: 18 });
    expect(r.url).toBe('data/atmo/mcd/temp/20.bin');
    expect(r.frame).toBe(6 * 12 + 7);
    expect(r.ls).toBe(195);
    expect(frameFor(idx, 'x/index.json', { ls: 359 }).ls).toBe(345); // wraps: 359 is nearer 345 than 15? (14 vs 16)
  });

  it('maps per-sol files with zero padding', () => {
    const idx: GridIndex = { grid: h, file: 'sol{t}.bin', frames_per_file: 1, marsYear: 34,
      time: { dimension: 'ls', key: 'sol', pad: 3, frames: [{ sol: 0, ls: 0.2 }, { sol: 2, ls: 1.2 }, { sol: 420, ls: 209 }] } };
    const r = frameFor(idx, 'data/atmo/dust/MY34/index.json', { ls: 208 });
    expect(r.url).toBe('data/atmo/dust/MY34/sol420.bin');
    expect(r.label).toBe('MY34 sol 420');
  });

  it('measures season distance around the year', () => {
    expect(lsDist(350, 10)).toBe(20);
    expect(lsDist(10, 350)).toBe(20);
  });

  it('renders onto a Web-Mercator image (equator in the middle, colours from the LUT)', () => {
    expect(mercRowLat(255.5, 512)).toBeCloseTo(0, 5);
    expect(mercRowLat(0, 512)).toBeGreaterThan(84.5);
    const v = new Float32Array(8).fill(300);
    const img = renderMercator(v, h, 'viridis', 100, 300, 8);
    const top = lut('viridis').slice(255 * 3, 256 * 3);
    expect([img[0], img[1], img[2], img[3]]).toEqual([top[0], top[1], top[2], 255]);
  });
});
