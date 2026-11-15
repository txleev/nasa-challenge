// Shape of a 3D site: four nested elevation grids (coarse -> fine) in one local km frame.
// Originally the Jezero-only site pack of frontend/; here sites are built on the fly from the map's DEM and
// imagery tiles (tripSite.ts), so any trip on Mars gets one.
import type { Grid, Site } from './terrain'
import type { Raster } from './textures'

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
  source: string
  bbox: BBox
  /** Image covering the level; corners in frame km. */
  image: { x0: number; y0: number; x1: number; y1: number }
  /** Close-zoom image tiles (unused for generated sites). */
  tiles?: { dir: string; px: number; km: number; x0: number; y0: number; nx: number; ny: number }
}

export interface Suit {
  maxWalkSlopeDeg: number
  noGoSlopeDeg: number
  evaMaxHours: number
}

export interface SiteMeta {
  frame: { lonW: number; lonE: number; latN: number; latS: number; latRef: number; kmPerDegLon: number; kmPerDegLat: number; width_km: number; height_km: number }
  /** Coarse -> fine; the finest level covering a point wins. */
  levels: Record<LevelKey, GridSpec>
  suit: Suit
}

export type SiteImages = Record<LevelKey, TexImageSource>
export interface SiteTextures {
  walk: Record<LevelKey, Raster>
  radiation: Record<LevelKey, Raster>
}
export interface SiteData {
  site: Site
  textures: SiteTextures
}
export type { Grid, Site }

export const SITEPACK_URL = ''

/** Map frame helpers: x = km east, y = km south of the frame's north-west corner. */
export function makeProjection(meta: SiteMeta) {
  const f = meta.frame
  return {
    toKm: (lon: number, lat: number) => ({ x: (lon - f.lonW) * f.kmPerDegLon, y: (f.latN - lat) * f.kmPerDegLat }),
    toLonLat: (x: number, y: number) => ({ lon: f.lonW + x / f.kmPerDegLon, lat: f.latN - y / f.kmPerDegLat }),
  }
}
