import type { SiteData } from './siteData'
import { SITEPACK_URL, type LevelKey, type SiteMeta } from './sitepack'

let pending: Promise<SiteData> | null = null

/** Build the site in a Web Worker (falls back to the main thread if workers are unavailable). */
export function loadSite(): Promise<SiteData> {
  pending ??= new Promise<SiteData>((resolve, reject) => {
    const fallback = () => import('./siteData').then((m) => m.buildSiteData()).then(resolve, reject)
    try {
      const worker = new Worker(new URL('./site.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<{ data?: SiteData; error?: string }>) => {
        worker.terminate()
        if (e.data.data) resolve(e.data.data)
        else reject(new Error(e.data.error))
      }
      worker.onerror = (e) => {
        e.preventDefault()
        worker.terminate()
        fallback()
      }
    } catch {
      fallback()
    }
  })
  return pending
}

function loadImage(file: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Could not load ${file}`))
    img.src = SITEPACK_URL + file
  })
}

export type SiteImages = Record<LevelKey, HTMLImageElement>

/** One image per level: Robbins CTX mosaic (wide, region) and HiRISE orthomosaic (core). */
export async function loadImagery(meta: SiteMeta): Promise<SiteImages> {
  const [outer, wide, region, core] = await Promise.all((['outer', 'wide', 'region', 'core'] as const).map((k) => loadImage(meta.levels[k].image.file)))
  return { outer, wide, region, core }
}
