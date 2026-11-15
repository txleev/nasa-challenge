// Mars constants and conversions. MapLibre thinks it is drawing Earth (WGS84 sphere, R = 6378137 m);
// we feed it Mars lon/lat, so every horizontal distance on screen is EARTH/MARS ≈ 1.878× too large.
import { distance as turfDistance } from '@turf/turf';

export const MARS_RADIUS_M = 3_396_190;
export const MARS_RADIUS_KM = 3396.19;
/** Radius MapLibre's Web Mercator maths assumes. */
export const EARTH_MERCATOR_RADIUS_M = 6_378_137;
/** turf's mean Earth radius (km). */
export const TURF_EARTH_RADIUS_KM = 6371.0088;
/** Terrain exaggeration that restores true Mars proportions (≈1.878). */
export const MARS_EXAGGERATION = EARTH_MERCATOR_RADIUS_M / MARS_RADIUS_M;
export const MARS_CIRCUMFERENCE_KM = 2 * Math.PI * MARS_RADIUS_KM;

export type LngLatTuple = [number, number];

/** Normalise any longitude (e.g. USGS 0..360°E) to -180..180. */
export function normalizeLon(lon: number): number {
  const l = ((((lon + 180) % 360) + 360) % 360) - 180;
  return l === -180 && lon > 0 ? 180 : l;
}

/** Great-circle distance on the Mars sphere (haversine), km. */
export function marsDistanceKm(a: LngLatTuple, b: LngLatTuple): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * MARS_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Same as marsDistanceKm but via turf (Earth radius) rescaled to Mars. */
export function marsDistanceKmTurf(a: LngLatTuple, b: LngLatTuple): number {
  return turfDistance(a, b, { units: 'kilometers' }) * (MARS_RADIUS_KM / TURF_EARTH_RADIUS_KM);
}

/** Convert a length MapLibre reports in "Earth metres" to real Mars metres. */
export function earthFrameToMarsMeters(m: number): number {
  return m / MARS_EXAGGERATION;
}

/** queryTerrainElevation() returns metres × exaggeration; undo that. */
export function terrainToMarsElevation(raw: number | null | undefined, exaggeration: number): number | null {
  if (raw == null || !Number.isFinite(raw) || exaggeration <= 0) return null;
  return raw / exaggeration;
}

/** Real Mars metres per CSS pixel at a latitude/zoom (MapLibre world = 512·2^z px). */
export function marsMetersPerPixel(lat: number, zoom: number): number {
  return (2 * Math.PI * MARS_RADIUS_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** Zoom at which a feature of `diameterKm` is about `px` pixels wide at the equator. */
export function zoomForDiameter(diameterKm: number, px = 400): number {
  if (!(diameterKm > 0)) return 10;
  const z = Math.log2((px * MARS_CIRCUMFERENCE_KM) / (512 * diameterKm));
  return Math.max(1, Math.min(15, z));
}

/** Minimum zoom at which a label for a feature of this diameter appears (big features first). */
export function labelMinZoom(diameterKm: number): number {
  if (!(diameterKm > 0)) return 8;
  return Math.max(0, Math.min(13, Math.round(zoomForDiameter(diameterKm, 150))));
}

/** Pick a round scale-bar length ≤ maxMeters. */
export function niceScale(maxMeters: number): { meters: number; label: string } {
  if (!(maxMeters > 0)) return { meters: 0, label: '' };
  const pow = 10 ** Math.floor(Math.log10(maxMeters));
  const d = maxMeters / pow;
  const step = d >= 5 ? 5 : d >= 2 ? 2 : 1;
  const meters = step * pow;
  return { meters, label: meters >= 1000 ? `${meters / 1000} km` : `${meters} m` };
}

export function formatLat(lat: number): string {
  return `${Math.abs(lat).toFixed(3)}°${lat >= 0 ? 'N' : 'S'}`;
}

/** Mars convention for the readout: east-positive longitude, also shown as 0..360°E. */
export function formatLon(lon: number): string {
  const e = ((lon % 360) + 360) % 360;
  return `${lon.toFixed(3)}°E (${e.toFixed(2)}°E)`;
}

/** Flat Web Mercator: zoom at which the whole planet (512·2^z px square) is exactly `widthPx` wide. */
export function worldFitZoom(widthPx: number): number {
  return Math.max(0, Math.log2(widthPx / 512));
}

/** Does bbox [w, s, e, n] (grown by marginDeg) intersect the view [w, s, e, n]? Longitudes -180..180, no wrap. */
export function bboxIntersects(a: [number, number, number, number], view: [number, number, number, number], marginDeg = 0): boolean {
  return a[0] - marginDeg <= view[2] && a[2] + marginDeg >= view[0] && a[1] - marginDeg <= view[3] && a[3] + marginDeg >= view[1];
}

/** Web Mercator tile + pixel under lng/lat at zoom z for `size`-px tiles: { x, y, px, py } (px/py fractional). */
export function mercatorTilePixel(lng: number, lat: number, z: number, size = 512) {
  const n = 2 ** z;
  const φ = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  const gx = ((lng + 180) / 360) * n * size;
  const gy = ((1 - Math.log(Math.tan(φ) + 1 / Math.cos(φ)) / Math.PI) / 2) * n * size;
  const x = Math.min(n - 1, Math.floor(gx / size)), y = Math.min(n - 1, Math.floor(gy / size));
  return { x, y, px: gx - x * size, py: gy - y * size };
}
