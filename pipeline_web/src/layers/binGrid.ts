// Binary grid format (tiles/scripts/atmo_common.py): little-endian Float32, row-major, rows north -> south,
// one or more frames per file, described by index.json. value = raw * scale + offset; raw === nodata -> NaN.
import { lut } from './colormaps';

export interface GridHeader {
  lon0: number; dlon: number; nlon: number; // centre of first column, step east
  lat0: number; dlat: number; nlat: number; // centre of first (northern) row, step south (> 0)
  scale: number; offset: number; nodata: number; unit: string;
}
export interface TimeFrame { ls: number; sol?: number; date?: string }
export interface GridIndex {
  grid: GridHeader;
  file: string; // template: {t} {lt} {alt}
  frames_per_file: number;
  time?: { dimension: string; frames?: TimeFrame[]; values?: number[]; key?: string; pad?: number; frameStride?: number };
  localTime?: { values: number[]; frameStride: number };
  altitude?: { levels_km: number[] };
  marsYear?: number;
}
export interface FrameRef { url: string; frame: number; ls: number | null; label: string }

const pad = (n: number, w = 0) => String(n).padStart(w, '0');
/** Shortest signed distance between two solar longitudes (degrees). */
export const lsDist = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

function nearest(values: number[], v: number, circular: boolean) {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    const d = circular ? lsDist(values[i], v) : Math.abs(values[i] - v);
    if (d < (circular ? lsDist(values[best], v) : Math.abs(values[best] - v))) best = i;
  }
  return best;
}

/** Which file + frame holds the data for this season / local time / altitude (nearest available). */
export function frameFor(index: GridIndex, baseUrl: string, q: { ls: number; lt?: number; altKm?: number }): FrameRef {
  const dir = baseUrl.replace(/[^/]*$/, '');
  let file = index.file, frame = 0, ls: number | null = null, label = '';
  const t = index.time;
  if (t?.frames) { // one file per frame (dust): {t} = frame key (sol)
    const i = nearest(t.frames.map((f) => f.ls), q.ls, true);
    const f = t.frames[i];
    ls = f.ls;
    file = file.replace('{t}', pad(f.sol ?? i, t.pad ?? 0));
    label = f.sol != null ? `MY${index.marsYear ?? ''} sol ${f.sol}` : f.date ?? '';
  } else if (t?.values) { // packed frames (climate): frame = ls_i * stride + lt_i
    const i = nearest(t.values, q.ls, true);
    ls = t.values[i];
    frame += i * (t.frameStride ?? 1);
    label = `season Ls ${t.values[i]}°`;
  }
  if (index.localTime) {
    const j = nearest(index.localTime.values, q.lt ?? 12, false);
    frame += j * index.localTime.frameStride;
    label += ` · ${pad(index.localTime.values[j], 2)}:00 local`;
  }
  const alts = index.altitude?.levels_km ?? [0];
  const alt = alts[nearest(alts, q.altKm ?? 0, false)];
  file = file.replace('{alt}', String(alt));
  return { url: dir + file, frame, ls, label };
}

/** Raw bytes -> one frame's values (scale/offset applied, nodata -> NaN). */
export function decodeFrame(buf: ArrayBuffer, h: GridHeader, frame: number): Float32Array {
  const n = h.nlat * h.nlon;
  const raw = new Float32Array(buf, frame * n * 4, n); // little-endian on every platform browsers run on
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = raw[i] === h.nodata ? NaN : raw[i] * h.scale + h.offset;
  return out;
}

/** Bilinear sample at lon/lat (lon wraps around the planet; latitude clamps at the outer rows). */
export function sample(v: Float32Array, h: GridHeader, lon: number, lat: number): number {
  const fx = (((lon - h.lon0) % 360) + 360) % 360 / h.dlon;
  const fy = Math.max(0, Math.min(h.nlat - 1, (h.lat0 - lat) / h.dlat));
  const x0 = Math.floor(fx) % h.nlon, x1 = (x0 + 1) % h.nlon, tx = fx - Math.floor(fx);
  const y0 = Math.floor(fy), y1 = Math.min(h.nlat - 1, y0 + 1), ty = fy - y0;
  const a = v[y0 * h.nlon + x0], b = v[y0 * h.nlon + x1], c = v[y1 * h.nlon + x0], d = v[y1 * h.nlon + x1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export const MERC_MAX_LAT = 85.0511287798;
/** Latitude of row centre y (0..size-1) in a square Web-Mercator image covering ±MERC_MAX_LAT. */
export const mercRowLat = (y: number, size: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / size))) * 180) / Math.PI;

/** Colour a frame into a square Web-Mercator RGBA image (lon -180..180, lat ±85.05). */
export function renderMercator(v: Float32Array, h: GridHeader, cmap: string, min: number, max: number, size = 512, alpha = 255): Uint8ClampedArray<ArrayBuffer> {
  const table = lut(cmap);
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const lat = mercRowLat(y, size);
    for (let x = 0; x < size; x++) {
      const lon = -180 + ((x + 0.5) / size) * 360;
      const val = sample(v, h, lon, lat);
      const k = (y * size + x) * 4;
      if (!Number.isFinite(val)) continue;
      const i = Math.round(Math.max(0, Math.min(1, (val - min) / (max - min))) * 255) * 3;
      out[k] = table[i]; out[k + 1] = table[i + 1]; out[k + 2] = table[i + 2]; out[k + 3] = alpha;
    }
  }
  return out;
}

/** Corners for a full-planet Mercator image source. */
export const WORLD_COORDS: [[number, number], [number, number], [number, number], [number, number]] = [
  [-180, MERC_MAX_LAT], [180, MERC_MAX_LAT], [180, -MERC_MAX_LAT], [-180, -MERC_MAX_LAT],
];

const cache = new Map<string, Promise<ArrayBuffer>>();
const idxCache = new Map<string, Promise<GridIndex>>();
export const loadIndex = (url: string) => {
  if (!idxCache.has(url)) idxCache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }));
  return idxCache.get(url)!;
};
export const loadBuffer = (url: string) => {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }));
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  return cache.get(url)!;
};
export async function loadFrame(indexUrl: string, q: { ls: number; lt?: number; altKm?: number }) {
  const index = await loadIndex(indexUrl);
  const ref = frameFor(index, indexUrl, q);
  const values = decodeFrame(await loadBuffer(ref.url), index.grid, ref.frame);
  return { index, ref, values };
}
