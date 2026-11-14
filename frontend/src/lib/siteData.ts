import { fetchF32, fetchJson, type LevelKey, type SiteMeta } from './sitepack'
import { deriveGrid, type Site } from './terrain'
import { buildRadiationOverlay, buildWalkOverlay, slopeClasses, type Raster } from './textures'

export interface SiteTextures {
  walk: Record<LevelKey, Raster>
  radiation: Record<LevelKey, Raster>
}

export interface SiteData {
  site: Site
  textures: SiteTextures
}

/** Load the real elevation grids and derive slope, sky-view and overlays (heavy: run in a worker). */
export async function buildSiteData(): Promise<SiteData> {
  const meta = await fetchJson<SiteMeta>('meta.json')
  const L = meta.levels
  const [outerElev, wideElev, regionElev, coreElev] = await Promise.all([L.outer, L.wide, L.region, L.core].map((l) => fetchF32(l.file)))
  const outer = deriveGrid('outer', L.outer, outerElev)
  const wide = deriveGrid('wide', L.wide, wideElev, outer)
  const region = deriveGrid('region', L.region, regionElev, wide)
  const core = deriveGrid('core', L.core, coreElev, region)
  const levels = [outer, wide, region, core]
  const svMin = Math.min(...levels.map((g) => g.skyView.reduce((a, b) => Math.min(a, b), 1)))
  const svMax = Math.max(...levels.map((g) => g.skyView.reduce((a, b) => Math.max(a, b), 0)))
  const site: Site = { meta, outer, wide, region, core, levels, baseH: Math.min(...levels.map((g) => g.minH)), svMin, svMax }
  const classes = slopeClasses(meta.suit.maxWalkSlopeDeg, meta.suit.noGoSlopeDeg)
  const per = (fn: (g: (typeof levels)[number]) => Raster) => ({ outer: fn(outer), wide: fn(wide), region: fn(region), core: fn(core) })
  return {
    site,
    textures: {
      walk: per((g) => buildWalkOverlay(g, classes)),
      radiation: per((g) => buildRadiationOverlay(g, [svMin, svMax])),
    },
  }
}

export function transferables(d: SiteData): Transferable[] {
  const { site, textures } = d
  const grids = site.levels.flatMap((g) => [g.elev, g.slope, g.skyView])
  const rasters = [...Object.values(textures.walk), ...Object.values(textures.radiation)]
  return [...grids, ...rasters.map((r) => r.data)].map((a) => a.buffer)
}
