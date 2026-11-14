import { describe, expect, it } from 'vitest';
import { decodeRgb, decodeTile, encodeRgb, upsampleChild } from './terrainRgb';

describe('terrain-RGB', () => {
  it('round-trips Mars heights to 0.1 m (Hellas floor to Olympus Mons)', () => {
    for (const h of [-8200, -2540.3, 0, 1234.5, 21229]) {
      const [r, g, b] = encodeRgb(h);
      expect(Math.abs(decodeRgb(r, g, b) - h)).toBeLessThanOrEqual(0.05 + 1e-9);
    }
  });

  it('upsamples a ramp exactly and joins neighbouring children without a step', () => {
    const size = 8;
    const ramp = new Float32Array(size * size).map((_, i) => (i % size) * 10); // 10 m per ancestor px in x
    const left = decodeTile(upsampleChild(ramp, size, 1, 0, 0), size);
    const right = decodeTile(upsampleChild(ramp, size, 1, 1, 0), size);
    // child px = half an ancestor px -> 5 m per px, continuous across the seam
    expect(left[2] - left[1]).toBeCloseTo(5, 1); // interior (outer edge clamps)
    expect(right[0] - left[size - 1]).toBeCloseTo(5, 1);
    // flat in y
    expect(left[size * 3 + 2]).toBeCloseTo(left[2], 1);
  });
});
