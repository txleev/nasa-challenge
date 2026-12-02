// Builds a 3D site for any trip from the same tiles the 2D map uses: elevation from dem.pmtiles, pictures from
// the HiRISE / CTX / Viking raster archives. Output is the nested-grid `Site` the terrain scene (MapScene) draws:
// four square levels around the trip, each 2-4x wider and coarser than the one inside it.
import { PMTiles } from 'pmtiles';
import { DEM_FILE, VIKING_FILE, tileUrl, type Region } from '../map/config';
import { gradeLevels, luminance, type LevelPicture } from './surfaceGrade';
import { DEM_TILE_SIZE, demTile, ensureDem } from '../map/demProtocol';
import { MARS_RADIUS_KM, normalizeLon } from '../map/mars';
import { deriveGrid, type Grid, type Site } from './lib/terrain';
import { buildRadiationOverlay, buildWalkOverlay, slopeClasses } from './lib/textures';
import { makeProjection, type BBox, type GridSpec, type LevelKey, type SiteData, type SiteImages, type SiteMeta, type Suit } from './lib/sitepack';

const KM_PER_DEG = (Math.PI * MARS_RADIUS_KM) / 180;
const CIRCUMFERENCE_M = 2 * Math.PI * MARS_RADIUS_KM * 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const breathe = () => new Promise<void>((r) => setTimeout(r));

/** Width of each level as a multiple of the core, grid nodes per side, picture pixels per side. */
const LEVELS: { key: LevelKey; mult: number; n: number; tex: number }[] = [
  { key: 'outer', mult: 9, n: 160, tex: 768 },
  { key: 'wide', mult: 4, n: 256, tex: 1024 },
  { key: 'region', mult: 2, n: 256, tex: 1024 },
  { key: 'core', mult: 1, n: 320, tex: 1536 },
];

export interface TripSite {
  data: SiteData;
  images: SiteImages;
  toKm: (lon: number, lat: number) => { x: number; y: number };
  toLonLat: (x: number, y: number) => { lon: number; lat: number };
  /** What the model is made of, finest level first: shown as data references. */
  refs: { elevation: { level: LevelKey; source: string; cellM: number }[]; imagery: string[] };
  coreWidthKm: number;
}

// ---------------------------------------------------------------- Web Mercator

/** Global pixel coordinates at zoom z for `size`-px tiles. */
const mercX = (lon: number, z: number, size: number) => ((lon + 180) / 360) * 2 ** z * size;
function mercY(lat: number, z: number, size: number) {
  const phi = (clamp(lat, -85.0511, 85.0511) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * 2 ** z * size;
}
function tileRange(b: BBox, z: number, size: number) {
  const n = 2 ** z - 1;
  return {
    x0: clamp(Math.floor(mercX(b.lonW, z, size) / size), 0, n),
    x1: clamp(Math.floor(mercX(b.lonE, z, size) / size), 0, n),
    y0: clamp(Math.floor(mercY(b.latN, z, size) / size), 0, n),
    y1: clamp(Math.floor(mercY(b.latS, z, size) / size), 0, n),
  };
}

// ---------------------------------------------------------------- elevation

function demName(z: number) {
  // Zoom bands of dem.pmtiles (tiles/README.md): global blend to z8, HRSC DTMs to z10, HiRISE DTMs beyond.
  return z <= 8 ? 'HRSC–MOLA blended DEM (USGS)' : z <= 10 ? 'HRSC DTM (ESA/DLR/FU Berlin)' : 'HiRISE DTM (NASA/JPL/UArizona)';
}

async function sampleDem(spec: GridSpec, lat0: number, toLonLat: TripSite['toLonLat'], zooms: { minzoom: number; maxzoom: number }) {
  const S = DEM_TILE_SIZE;
  const want = Math.ceil(Math.log2((CIRCUMFERENCE_M * Math.cos((lat0 * Math.PI) / 180)) / (S * spec.cell * 1000)));
  const z = clamp(want, zooms.minzoom, zooms.maxzoom);
  const r = tileRange(spec.bbox, z, S);
  const w = r.x1 - r.x0 + 1;
  const jobs: Promise<{ heights: Float32Array; z: number } | null>[] = [];
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) jobs.push(demTile(z, x, y));
  const tiles = await Promise.all(jobs);
  let finest = 0;
  for (const t of tiles) if (t) finest = Math.max(finest, t.z);

  const elev = new Float32Array(spec.nx * spec.ny);
  for (let j = 0; j < spec.ny; j++) {
    for (let i = 0; i < spec.nx; i++) {
      const { lon, lat } = toLonLat(spec.x0 + i * spec.cell, spec.y0 + j * spec.cell);
      const l = normalizeLon(lon);
      const tx = clamp(Math.floor(mercX(l, z, S) / S), r.x0, r.x1);
      const ty = clamp(Math.floor(mercY(lat, z, S) / S), r.y0, r.y1);
      const t = tiles[(ty - r.y0) * w + (tx - r.x0)];
      if (!t) continue;
      // The tile may be an ancestor: take the pixel inside whichever tile was actually used.
      const gx = mercX(l, t.z, S);
      const gy = mercY(lat, t.z, S);
      const u = clamp(gx - Math.floor(gx / S) * S - 0.5, 0, S - 1.001);
      const v = clamp(gy - Math.floor(gy / S) * S - 0.5, 0, S - 1.001);
      const a = Math.floor(u);
      const b = Math.floor(v);
      const fx = u - a;
      const fy = v - b;
      const k = b * S + a;
      const h = t.heights;
      elev[j * spec.nx + i] = h[k] * (1 - fx) * (1 - fy) + h[k + 1] * fx * (1 - fy) + h[k + S] * (1 - fx) * fy + h[k + S + 1] * fx * fy;
    }
  }
  const mpp = (CIRCUMFERENCE_M * Math.cos((lat0 * Math.PI) / 180)) / (S * 2 ** finest);
  const res = mpp >= 1000 ? `${(mpp / 1000).toFixed(1)} km` : `${Math.round(mpp)} m`;
  return { elev, source: `${demName(finest)}, about ${res} per pixel` };
}

// ---------------------------------------------------------------- pictures

interface RasterSrc {
  archive: PMTiles;
  min: number;
  max: number;
  label: string;
  /** Greyscale detail imagery (HiRISE, CTX); all pictures are graded to one Mars colour ramp (surfaceGrade.ts). */
  grey: boolean;
  /** Native ground pixel, metres (tone-matching block size). */
  mPerPx: number;
  /** Only used when the level needs at least this zoom. */
  fromZoom: number;
  bbox?: [number, number, number, number];
}
interface TileSet {
  z: number;
  size: number;
  r: ReturnType<typeof tileRange>;
  w: number;
  tiles: (Uint8ClampedArray | null)[];
  src: RasterSrc;
}

const rasterCache = new Map<string, Promise<RasterSrc | null>>();
/** Viking MDIM 2.1 ground pixel, metres (the base under the detail imagery). */
const VIKING_M_PER_PX = 232;
function rasterSrc(file: string, rest: Omit<RasterSrc, 'archive' | 'min' | 'max'>): Promise<RasterSrc | null> {
  let p = rasterCache.get(file);
  if (!p) {
    const archive = new PMTiles(tileUrl(file));
    p = archive.getHeader().then((h) => ({ archive, min: h.minZoom, max: h.maxZoom, ...rest }), () => null);
    rasterCache.set(file, p);
  }
  return p;
}

async function decodeRgba(data: ArrayBuffer): Promise<{ px: Uint8ClampedArray; size: number }> {
  const bmp = await createImageBitmap(new Blob([data]));
  const size = bmp.width;
  const c = new OffscreenCanvas(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { px: ctx.getImageData(0, 0, size, size).data, size };
}

async function loadTiles(src: RasterSrc, b: BBox, wantZ: number): Promise<TileSet | null> {
  if (wantZ < src.fromZoom) return null;
  if (src.bbox && !(src.bbox[0] <= b.lonE && src.bbox[2] >= b.lonW && src.bbox[1] <= b.latN && src.bbox[3] >= b.latS)) return null;
  let z = clamp(wantZ, src.min, src.max);
  let r = tileRange(b, z, 256);
  while ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 144 && z > src.min) r = tileRange(b, --z, 256);
  if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 144) return null;
  const jobs: Promise<{ px: Uint8ClampedArray; size: number } | null>[] = [];
  for (let y = r.y0; y <= r.y1; y++)
    for (let x = r.x0; x <= r.x1; x++)
      jobs.push(src.archive.getZxy(z, x, y).then((t) => (t?.data ? decodeRgba(t.data) : null)).catch(() => null));
  const got = await Promise.all(jobs);
  const first = got.find((g) => g);
  if (!first) return null;
  return { z, size: first.size, r, w: r.x1 - r.x0 + 1, tiles: got.map((g) => (g && g.size === first.size ? g.px : null)), src };
}

/** One picture for a level, north up, in the level's own km frame (the tiles are Web Mercator, so resample).
 *  Raw pixels plus which source each came from; the colour grade (surfaceGrade.ts) is applied afterwards. */
function compose(spec: GridSpec, tex: number, sets: TileSet[], used: Set<string>, mpp: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; out: ImageData; pic: LevelPicture } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = tex;
  const ctx = canvas.getContext('2d')!;
  const out = ctx.createImageData(tex, tex);
  const o = out.data;
  const srcOf = new Uint8Array(tex * tex).fill(255);
  const underSrc = new Uint8Array(tex * tex).fill(255);
  const underLum = new Float32Array(tex * tex).fill(NaN);
  const b = spec.bbox;
  // Per set: global pixel column / row for each output column / row.
  const cols = sets.map((s) => Float64Array.from({ length: tex }, (_, i) => mercX(normalizeLon(b.lonW + ((i + 0.5) / tex) * (b.lonE - b.lonW)), s.z, s.size)));
  const rows = sets.map((s) => Float64Array.from({ length: tex }, (_, j) => mercY(b.latN - ((j + 0.5) / tex) * (b.latN - b.latS), s.z, s.size)));
  const hit = sets.map(() => false);
  const look = (n: number, i: number, j: number) => {
    const s = sets[n];
    const gx = cols[n][i];
    const gy = rows[n][j];
    const tx = Math.floor(gx / s.size);
    const ty = Math.floor(gy / s.size);
    if (tx < s.r.x0 || tx > s.r.x1 || ty < s.r.y0 || ty > s.r.y1) return -1;
    const t = s.tiles[(ty - s.r.y0) * s.w + (tx - s.r.x0)];
    if (!t) return -1;
    const k = ((Math.floor(gy) - ty * s.size) * s.size + (Math.floor(gx) - tx * s.size)) * 4;
    return t[k + 3] > 8 ? k : -1;
  };
  const tileOf = (n: number, i: number, j: number) => {
    const s = sets[n];
    return s.tiles[(Math.floor(rows[n][j] / s.size) - s.r.y0) * s.w + (Math.floor(cols[n][i] / s.size) - s.r.x0)]!;
  };
  const base = sets.length - 1; // Viking colour, always last
  for (let j = 0; j < tex; j++) {
    for (let i = 0; i < tex; i++) {
      const p = (j * tex + i) * 4;
      let r = 156, g = 90, bl = 60; // Mars dust where nothing exists
      const kb = base >= 0 ? look(base, i, j) : -1;
      if (kb >= 0) {
        const t = tileOf(base, i, j);
        r = t[kb]; g = t[kb + 1]; bl = t[kb + 2];
        hit[base] = true;
        srcOf[j * tex + i] = base;
      }
      // Finest source with data wins; the next one with data under it is kept for tone matching.
      let chosen = -1;
      for (let n = 0; n < base; n++) {
        const k = look(n, i, j);
        if (k < 0) continue;
        const t = tileOf(n, i, j);
        if (t[k] + t[k + 1] + t[k + 2] < 24) continue; // near-black = no data in the HiRISE / CTX mosaics (lossy tiles, so not exactly 0)
        if (chosen < 0) {
          chosen = n;
          r = t[k]; g = t[k + 1]; bl = t[k + 2];
          hit[n] = true;
          srcOf[j * tex + i] = n;
          continue;
        }
        underSrc[j * tex + i] = n;
        underLum[j * tex + i] = luminance(t[k], t[k + 1], t[k + 2]);
        break;
      }
      if (chosen >= 0 && underSrc[j * tex + i] === 255 && kb >= 0) {
        const t = tileOf(base, i, j);
        underSrc[j * tex + i] = base;
        underLum[j * tex + i] = luminance(t[kb], t[kb + 1], t[kb + 2]);
      }
      o[p] = r; o[p + 1] = g; o[p + 2] = bl; o[p + 3] = 255;
    }
  }
  sets.forEach((s, n) => hit[n] && used.add(s.src.label));
  return { canvas, ctx, out, pic: { rgba: o, w: tex, src: srcOf, underSrc, underLum, baseIdx: base, srcKey: sets.map((s) => s.src.label), srcM: sets.map((s) => s.src.mPerPx), mpp } };
}

// ---------------------------------------------------------------- site

/** Build the 3D site around these points (a trip's waypoints and path). */
export async function buildTripSite(points: { lon: number; lat: number }[], suit: Suit, onProgress: (msg: string) => void = () => {}): Promise<TripSite> {
  if (!points.length) throw new Error('The trip has no points.');
  const lons = points.map((p) => normalizeLon(p.lon));
  const lats = points.map((p) => p.lat);
  const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
  const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
  const kmLon = KM_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const spanKm = Math.max((Math.max(...lons) - Math.min(...lons)) * kmLon, (Math.max(...lats) - Math.min(...lats)) * KM_PER_DEG);
  // Core: the trip plus a margin; never smaller than 5 km across so a single landing site still has surroundings.
  const half = Math.max(2.5, (spanKm / 2) * 1.3 + 0.5);
  const outerHalf = half * LEVELS[0].mult;
  const frame = {
    lonW: lon0 - outerHalf / kmLon,
    lonE: lon0 + outerHalf / kmLon,
    latN: lat0 + outerHalf / KM_PER_DEG,
    latS: lat0 - outerHalf / KM_PER_DEG,
    latRef: lat0,
    kmPerDegLon: kmLon,
    kmPerDegLat: KM_PER_DEG,
    width_km: outerHalf * 2,
    height_km: outerHalf * 2,
  };
  if (frame.latN > 85 || frame.latS < -85) throw new Error('This trip is too close to a pole (or too long) for the 3D view.');

  const specs = {} as Record<LevelKey, GridSpec>;
  for (const L of LEVELS) {
    const h = half * L.mult;
    const x0 = outerHalf - h;
    specs[L.key] = {
      x0, y0: x0, nx: L.n, ny: L.n, cell: (2 * h) / (L.n - 1), source: '',
      bbox: { lonW: lon0 - h / kmLon, lonE: lon0 + h / kmLon, latN: lat0 + h / KM_PER_DEG, latS: lat0 - h / KM_PER_DEG },
      image: { x0, y0: x0, x1: x0 + 2 * h, y1: x0 + 2 * h },
    };
  }
  const meta: SiteMeta = { frame, levels: specs, suit };
  const { toKm, toLonLat } = makeProjection(meta);

  onProgress('Loading elevation…');
  const zooms = await ensureDem(tileUrl(DEM_FILE));
  const elev = {} as Record<LevelKey, Float32Array>;
  await Promise.all(LEVELS.map(async (L) => {
    const d = await sampleDem(specs[L.key], lat0, toLonLat, zooms);
    elev[L.key] = d.elev;
    specs[L.key].source = d.source;
  }));

  onProgress('Loading imagery…');
  const regions: Region[] = await fetch(`${import.meta.env.BASE_URL}data/regions.generated.json`).then((r) => (r.ok ? r.json() : []), () => []);
  const detail = (await Promise.all(regions.flatMap((r) => [
    r.hiriseUrl && r.hiriseBbox ? rasterSrc(r.hiriseUrl, { label: `HiRISE orthoimage 25 cm (${r.name})`, grey: true, mPerPx: 0.25, fromZoom: (r.hiriseMinZoom ?? 13) - 1, bbox: r.hiriseBbox }) : null,
    r.imageryUrl ? rasterSrc(r.imageryUrl, { label: `CTX mosaic 5 m (${r.name})`, grey: true, mPerPx: 5, fromZoom: r.imageryMinZoom - 1, bbox: r.bbox }) : null,
  ]))).filter((s): s is RasterSrc => !!s).sort((a, b) => b.fromZoom - a.fromZoom); // HiRISE before CTX
  const viking = await rasterSrc(VIKING_FILE, { label: 'Viking MDIM 2.1 colour mosaic, 232 m', grey: false, mPerPx: VIKING_M_PER_PX, fromZoom: 0 });
  const used = new Set<string>();
  const images = {} as SiteImages;
  const composed = {} as Record<LevelKey, ReturnType<typeof compose>>;
  for (const L of LEVELS) {
    const spec = specs[L.key];
    const mpp = ((spec.image.x1 - spec.image.x0) * 1000) / L.tex;
    const wantZ = Math.ceil(Math.log2((CIRCUMFERENCE_M * Math.cos((lat0 * Math.PI) / 180)) / (256 * mpp)));
    const sets = (await Promise.all([...detail, ...(viking ? [viking] : [])].map((s) => loadTiles(s, spec.bbox, s === viking ? Math.max(wantZ, 0) : wantZ)))).filter((s): s is TileSet => !!s);
    // Viking must stay last for compose(); if it failed to load, the detail sets are used untinted.
    if (!viking || sets[sets.length - 1]?.src !== viking) sets.push({ z: 0, size: 256, r: { x0: 0, x1: -1, y0: 0, y1: -1 }, w: 0, tiles: [], src: { label: '', grey: false, fromZoom: 0, mPerPx: VIKING_M_PER_PX } as RasterSrc });
    composed[L.key] = compose(spec, L.tex, sets, used, mpp);
    await breathe();
  }
  // Indira's colour correction: one tone match per source (shared by all levels), one stretch (from the wide level), Mars ramp.
  gradeLevels(LEVELS.map((L) => composed[L.key].pic), LEVELS.findIndex((L) => L.key === 'wide'));
  for (const L of LEVELS) {
    const c = composed[L.key];
    c.ctx.putImageData(c.out, 0, 0);
    images[L.key] = c.canvas;
  }
  used.delete('');

  onProgress('Measuring slopes and sky exposure…');
  await breathe();
  const grids = {} as Record<LevelKey, Grid>;
  let horizon: Grid | undefined;
  for (const L of LEVELS) {
    grids[L.key] = horizon = deriveGrid(L.key, specs[L.key], elev[L.key], horizon);
    await breathe();
  }
  const levels = LEVELS.map((L) => grids[L.key]);
  const svMin = Math.min(...levels.map((g) => g.skyView.reduce((a, b) => Math.min(a, b), 1)));
  const svMax = Math.max(...levels.map((g) => g.skyView.reduce((a, b) => Math.max(a, b), 0)));
  const site: Site = { meta, ...grids, levels, baseH: Math.min(...levels.map((g) => g.minH)), svMin, svMax };
  const classes = slopeClasses(suit.maxWalkSlopeDeg, suit.noGoSlopeDeg);
  const per = <T,>(fn: (g: Grid) => T) => ({ outer: fn(grids.outer), wide: fn(grids.wide), region: fn(grids.region), core: fn(grids.core) });

  return {
    data: { site, textures: { walk: per((g) => buildWalkOverlay(g, classes)), radiation: per((g) => buildRadiationOverlay(g, [svMin, svMax])) } },
    images,
    toKm: (lon, lat) => toKm(normalizeLon(lon), lat),
    toLonLat,
    refs: {
      elevation: [...LEVELS].reverse().map((L) => ({ level: L.key, source: specs[L.key].source, cellM: specs[L.key].cell * 1000 })),
      imagery: [...used],
    },
    coreWidthKm: half * 2,
  };
}
