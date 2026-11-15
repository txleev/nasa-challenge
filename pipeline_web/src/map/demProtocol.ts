// `marsdem://{z}/{x}/{y}` — DEM tiles (for hillshade) from dem.pmtiles with a gap-free pyramid, plus elevationAt().
// The map is 2D only; heights are read straight from the tiles, never from MapLibre terrain.
// dem.pmtiles is global to z6-8, HRSC 50 m inside regions (to z10), HiRISE 1 m in focus boxes (z11-15). A missing
// raster-dem tile would leave a hillshade hole unless a parent happens to be cached, so every missing tile is
// built here from its nearest existing ancestor (decoded heights, bilinear) — no hillshade seams or 0 m holes.
import maplibregl from 'maplibre-gl';
import { PMTiles } from 'pmtiles';
import { decodeTile, upsampleChild } from './terrainRgb';
import { mercatorTilePixel } from './mars';

const SIZE = 512;
let archive: PMTiles | null = null;
let maxZoom = 0;
let minZoom = 0;
const decoded = new Map<string, Promise<Float32Array | null>>(); // small LRU of ancestor heights

async function decodeImage(data: ArrayBuffer): Promise<Float32Array> {
  const bmp = await createImageBitmap(new Blob([data]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(SIZE, SIZE);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, SIZE, SIZE);
  bmp.close();
  return decodeTile(ctx.getImageData(0, 0, SIZE, SIZE).data, SIZE);
}

function ancestorHeights(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  let p = decoded.get(key);
  if (!p) {
    p = archive!.getZxy(z, x, y).then((t) => (t?.data ? decodeImage(t.data) : null));
    decoded.set(key, p);
    if (decoded.size > 48) decoded.delete(decoded.keys().next().value!);
  }
  return p;
}

export interface DemInfo { minzoom: number; maxzoom: number }

/** Register the protocol for one dem.pmtiles URL; resolves with its zoom range for the source spec. */
export async function registerDemProtocol(url: string): Promise<DemInfo> {
  archive = new PMTiles(url);
  const h = await archive.getHeader();
  maxZoom = h.maxZoom;
  minZoom = h.minZoom;
  maplibregl.addProtocol('marsdem', async (params, abort) => {
    const [z, x, y] = params.url.replace('marsdem://', '').split('/').map(Number);
    const own = await archive!.getZxy(z, x, y, abort.signal);
    if (own?.data) return { data: own.data };
    for (let dz = 1; dz <= z - h.minZoom; dz++) {
      const az = z - dz, ax = x >> dz, ay = y >> dz;
      const heights = await ancestorHeights(az, ax, ay);
      if (!heights) continue;
      const rgba = upsampleChild(heights, SIZE, dz, x - (ax << dz), y - (ay << dz));
      const c = new OffscreenCanvas(SIZE, SIZE);
      c.getContext('2d')!.putImageData(new ImageData(rgba, SIZE, SIZE), 0, 0);
      const blob = await c.convertToBlob({ type: 'image/png' });
      return { data: await blob.arrayBuffer() };
    }
    return { data: new Uint8Array() };
  });
  return { minzoom: h.minZoom, maxzoom: h.maxZoom };
}

/** Elevation (m, MOLA areoid) at lng/lat from the finest DEM tile that exists there (HiRISE 1 m > HRSC 50 m > global). */
export async function elevationAt(lng: number, lat: number): Promise<{ meters: number; zoom: number } | null> {
  if (!archive) return null;
  for (let z = maxZoom; z >= minZoom; z--) {
    const t = mercatorTilePixel(lng, lat, z, SIZE);
    const heights = await ancestorHeights(z, t.x, t.y);
    if (!heights) continue;
    const i = Math.min(SIZE - 1, Math.floor(t.py)) * SIZE + Math.min(SIZE - 1, Math.floor(t.px));
    return { meters: heights[i], zoom: z };
  }
  return null;
}

let ready: Promise<DemInfo> | null = null;
/** Register once per page (the map and the 3D trip view share the archive). */
export function ensureDem(url: string): Promise<DemInfo> {
  return (ready ??= registerDemProtocol(url));
}

/** Heights (m, SIZE x SIZE) of a tile, or of its nearest existing ancestor: `z` says which one was used. */
export async function demTile(z: number, x: number, y: number): Promise<{ heights: Float32Array; z: number } | null> {
  if (!archive) return null;
  for (let az = Math.min(z, maxZoom); az >= minZoom; az--) {
    const dz = z - az;
    const heights = await ancestorHeights(az, x >> dz, y >> dz);
    if (heights) return { heights, z: az };
  }
  return null;
}
export const DEM_TILE_SIZE = SIZE;
