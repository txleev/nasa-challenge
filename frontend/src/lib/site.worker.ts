import { buildSiteData, transferables } from './siteData'

// Loads the site pack and derives slope / sky-view / overlays off the main thread.
buildSiteData().then(
  (data) => self.postMessage({ data }, { transfer: transferables(data) }),
  (e: unknown) => self.postMessage({ error: String(e) }),
)
