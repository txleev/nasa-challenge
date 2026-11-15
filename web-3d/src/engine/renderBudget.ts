/**
 * Keeping the frame inside its budget. The surface is limited by how many pixels the GPU fills, not by JavaScript, so
 * the saving is to skip what is hidden.
 */

export interface Region {
  lat0: number
  lon0: number
  latSpanDeg: number
  lonSpanDeg: number
}

/**
 * Whether the ground under every corner of the view lies in the fully opaque part of a map (at least `fade` of its width
 * from its edge, plus `margin`). A corner that sees sky is `null`. When true, nothing behind the map can show: not the
 * globe, not the sky.
 */
export function viewCovered(corners: ({ lat: number; lon: number } | null)[], region: Region, fade: number, margin = 0.02): boolean {
  return corners.every((c) => {
    if (!c) return false
    const u = (c.lon - region.lon0) / region.lonSpanDeg + 0.5
    const v = (c.lat - region.lat0) / region.latSpanDeg + 0.5
    return Math.min(u, 1 - u, v, 1 - v) >= fade + margin
  })
}

/** How many indices of a ring to draw: only the open ones while the layer inside is fully opaque. */
export function ringDrawCount(openIndexCount: number | undefined, opacity: number): number {
  return openIndexCount !== undefined && opacity >= 0.999 ? openIndexCount : Infinity
}
