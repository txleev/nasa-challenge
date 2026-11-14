/** Shape of public/sitepack/meta.json, written by scripts/build-sitepack.mjs. */
export interface BBox {
  lonW: number
  lonE: number
  latN: number
  latS: number
}

export type LevelKey = 'outer' | 'wide' | 'region' | 'core'

export interface GridSpec {
  x0: number
  y0: number
  nx: number
  ny: number
  cell: number
  file: string
  source: string
  bbox: BBox
  /** Image covering the level; corners in frame km. */
  image: { file: string; x0: number; y0: number; x1: number; y1: number }
  /** Close-zoom image tiles (core only): `${dir}/${tx}_${ty}.jpg`, each `km` wide, from (x0, y0). */
  tiles?: { dir: string; px: number; km: number; x0: number; y0: number; nx: number; ny: number }
}

export interface SiteMeta {
  generated: string
  frame: {
    lonW: number
    lonE: number
    latN: number
    latS: number
    latRef: number
    kmPerDegLon: number
    kmPerDegLat: number
    width_km: number
    height_km: number
  }
  /** Coarse → fine; the finest level covering a point wins. */
  levels: Record<LevelKey, GridSpec>
  imageNote: string
  checks: Record<string, Record<string, unknown> | number>
  suit: { maxWalkSlopeDeg: number; noGoSlopeDeg: number; evaMaxHours: number }
  landing: { name: string; lon: number; lat: number; date: string }
  sources: Record<string, { title: string; url: string }>
}

export const SITEPACK_URL = `${import.meta.env.BASE_URL}sitepack/`

export async function fetchJson<T>(file: string): Promise<T> {
  const res = await fetch(SITEPACK_URL + file)
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`)
  return res.json() as Promise<T>
}

export async function fetchF32(file: string): Promise<Float32Array> {
  const res = await fetch(SITEPACK_URL + file)
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`)
  return new Float32Array(await res.arrayBuffer())
}

/** Map frame helpers: x = km east, y = km south of the frame's north-west corner. */
export function makeProjection(meta: SiteMeta) {
  const f = meta.frame
  return {
    toKm: (lon: number, lat: number) => ({ x: (lon - f.lonW) * f.kmPerDegLon, y: (f.latN - lat) * f.kmPerDegLat }),
    toLonLat: (x: number, y: number) => ({ lon: f.lonW + x / f.kmPerDegLon, lat: f.latN - y / f.kmPerDegLat }),
  }
}
