// `marsdem://{z}/{x}/{y}` — terrain tiles from dem.pmtiles with a gap-free pyramid.
// dem.pmtiles is global to z6-8 and has 50 m HRSC tiles only inside regions (z..10). MapLibre renders a missing
// terrain tile as 0 m (a cliff to the datum) unless a parent happens to be cached, so every missing tile is
// built here from its nearest existing ancestor (decoded heights, bilinear) — the 3D surface stays continuous.
import maplibregl from 'maplibre-gl';
import { PMTiles } from 'pmtiles';
import { decodeTile, upsampleChild } from './terrainRgb';

const SIZE = 512;
let archive: PMTiles | null = null;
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
