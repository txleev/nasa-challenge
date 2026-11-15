// Colour-blind-safe sequential colormaps (anchor colours, linearly interpolated). Same anchors as the pipeline
// (tiles/scripts/layers.py) so client-rendered grids and pre-coloured PNGs match.
export const COLORMAPS: Record<string, string[]> = {
  viridis: ['#440154', '#472c7a', '#3b518b', '#2c718e', '#21908d', '#27ad81', '#5cc863', '#aadc32', '#fde725'],
  cividis: ['#00204d', '#00336f', '#39486b', '#575d6d', '#707173', '#8a8779', '#a69d75', '#c4b56c', '#e4cf5b', '#ffea46'],
  magma: ['#000004', '#1c1044', '#4f127b', '#812581', '#b5367a', '#e55964', '#fb8761', '#fec287', '#fcfdbf'],
};

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];

/** 256-entry RGB lookup table (Uint8Array, 768 bytes). */
export function lut(name: string): Uint8Array {
  const a = (COLORMAPS[name] ?? COLORMAPS.viridis).map(hex);
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * (a.length - 1);
    const k = Math.min(Math.floor(p), a.length - 2);
    const f = p - k;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(a[k][c] * (1 - f) + a[k + 1][c] * f);
  }
  return out;
}

/** CSS linear-gradient for a legend bar. */
export function cssGradient(name: string): string {
  const a = COLORMAPS[name] ?? COLORMAPS.viridis;
  return `linear-gradient(to right, ${a.map((c, i) => `${c} ${((i / (a.length - 1)) * 100).toFixed(0)}%`).join(', ')})`;
}
