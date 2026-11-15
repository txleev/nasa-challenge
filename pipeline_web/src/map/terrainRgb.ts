// Pure terrain-RGB (Mapbox encoding) helpers, unit-tested. Used by demProtocol.ts to synthesise a missing DEM
// tile from its nearest ancestor: decode to metres, bilinear-resample the sub-window, re-encode.
// (Resampling the encoded RGB bytes directly would be wrong: R/G/B are digits of one number.)

export const RGB_BASE = -10000;
export const RGB_STEP = 0.1;

export function decodeRgb(r: number, g: number, b: number): number {
  return RGB_BASE + (r * 65536 + g * 256 + b) * RGB_STEP;
}

export function encodeRgb(h: number): [number, number, number] {
  const v = Math.max(0, Math.min(16777215, Math.round((h - RGB_BASE) / RGB_STEP)));
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** RGBA pixels -> heights (m). */
export function decodeTile(rgba: Uint8ClampedArray | Uint8Array, size: number): Float32Array {
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = decodeRgb(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  return h;
}

/**
 * Heights of descendant tile (dx, dy) `dz` levels below an ancestor tile, bilinear, as RGBA terrain-RGB.
 * Pixel centres are mapped exactly, so adjacent synthetic tiles join without steps.
 */
export function upsampleChild(heights: Float32Array, size: number, dz: number, dx: number, dy: number, out = size): Uint8ClampedArray<ArrayBuffer> {
  const n = 2 ** dz;
  const win = size / n; // ancestor pixels covered by the child
  const rgba = new Uint8ClampedArray(out * out * 4);
  const clamp = (v: number) => Math.max(0, Math.min(size - 1, v));
  for (let j = 0; j < out; j++) {
    const sy = clamp(dy * win + ((j + 0.5) * win) / out - 0.5);
    const y0 = Math.floor(sy), y1 = Math.min(size - 1, y0 + 1), fy = sy - y0;
    for (let i = 0; i < out; i++) {
      const sx = clamp(dx * win + ((i + 0.5) * win) / out - 0.5);
      const x0 = Math.floor(sx), x1 = Math.min(size - 1, x0 + 1), fx = sx - x0;
      const top = heights[y0 * size + x0] * (1 - fx) + heights[y0 * size + x1] * fx;
      const bot = heights[y1 * size + x0] * (1 - fx) + heights[y1 * size + x1] * fx;
      const [r, g, b] = encodeRgb(top * (1 - fy) + bot * fy);
      const k = (j * out + i) * 4;
      rgba[k] = r; rgba[k + 1] = g; rgba[k + 2] = b; rgba[k + 3] = 255;
    }
  }
  return rgba;
}
