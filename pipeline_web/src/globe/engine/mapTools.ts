import { Vector3 } from 'three'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'

/**
 * Map tools on the surface: a scale bar, finding the ground under the cursor, and routes draped on the relief.
 * Pure maths (three's Vector3 only), so it is unit-tested without WebGL.
 */

const DEG = Math.PI / 180
const METRES_PER_RADIAN = MARS_RADIUS_KM * 1000

export interface LatLon {
  lat: number
  lon: number
}

/** A point on the ground with its real height in metres (no exaggeration). */
export interface GroundPoint extends LatLon {
  metres: number
}

/** Inverse of `latLonToVector3`. */
export function vector3ToLatLon(p: Vector3): LatLon {
  const r = p.length()
  return { lat: Math.asin(Math.max(-1, Math.min(1, p.y / r))) / DEG, lon: Math.atan2(-p.z, p.x) / DEG }
}

/** The longest 1, 2 or 5 times a power of ten that fits in `maxPx` at `metresPerPixel`. */
export function scaleBar(metresPerPixel: number, maxPx: number): { px: number; metres: number; label: string } | null {
  if (!(metresPerPixel > 0) || !Number.isFinite(metresPerPixel) || !(maxPx > 0)) return null
  const maxMetres = metresPerPixel * maxPx
  let best = 0
  for (let power = Math.floor(Math.log10(maxMetres)) - 1; power <= Math.ceil(Math.log10(maxMetres)); power++) {
    for (const m of [1, 2, 5]) {
      const metres = m * 10 ** power
      if (metres <= maxMetres * (1 + 1e-9) && metres > best) best = metres
    }
  }
  if (best === 0) return null
  return { px: Math.round(best / metresPerPixel), metres: best, label: best < 1000 ? `${best} m` : `${best / 1000} km` }
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`
  if (metres < 100_000) return `${(metres / 1000).toFixed(1)} km`
  return `${Math.round(metres / 1000)} km`
}

const thousands = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/** Height above the Mars datum, with a true minus sign. */
export function formatAltitude(metres: number): string {
  const text = thousands.format(Math.abs(Math.round(metres)))
  return `${metres < -0.5 ? '−' : ''}${text} m`
}

const MARCH_STEPS = 2000
const BISECT_STEPS = 30

/**
 * Where a ray from `origin` along unit `dir` first meets the ground. `heightAt` gives ground height in world units
 * above MARS_RADIUS (exaggerated as drawn), or null off the map. Marches in small fixed steps up to the horizon, then
 * bisects. Returns null for a ray into the sky or over unknown ground.
 */
export function pickGround(origin: Vector3, dir: Vector3, heightAt: (lat: number, lon: number) => number | null): LatLon | null {
  const altitude = Math.max(1e-6, origin.length() - MARS_RADIUS)
  const horizon = Math.sqrt(2 * altitude * MARS_RADIUS + altitude * altitude)
  const maxDistance = horizon * 1.5 + 0.01
  const step = maxDistance / MARCH_STEPS
  const p = new Vector3()
  const below = (t: number): boolean | null => {
    p.copy(origin).addScaledVector(dir, t)
    const { lat, lon } = vector3ToLatLon(p)
    const h = heightAt(lat, lon)
    return h === null ? null : p.length() <= MARS_RADIUS + h
  }
  let previous = 0
  for (let i = 1; i <= MARCH_STEPS; i++) {
    const t = i * step
    const hit = below(t)
    if (hit === true) {
      let lo = previous
      let hi = t
      for (let k = 0; k < BISECT_STEPS; k++) {
        const mid = (lo + hi) / 2
        if (below(mid)) hi = mid
        else lo = mid
      }
      return vector3ToLatLon(p.copy(origin).addScaledVector(dir, hi))
    }
    previous = t
  }
  return null
}

/**
 * Points along a route, at most `maxStepDeg` apart, each with its ground height in metres (0 where unknown), so a line
 * through them follows the relief. Waypoints are kept exactly.
 */
export function drapePath(waypoints: LatLon[], metresAt: (lat: number, lon: number) => number | null, maxStepDeg: number): GroundPoint[] {
  const at = (lat: number, lon: number): GroundPoint => ({ lat, lon, metres: metresAt(lat, lon) ?? 0 })
  if (waypoints.length === 0) return []
  const out: GroundPoint[] = [at(waypoints[0].lat, waypoints[0].lon)]
  for (let w = 1; w < waypoints.length; w++) {
    const a = waypoints[w - 1]
    const b = waypoints[w]
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(b.lat - a.lat), Math.abs(b.lon - a.lon)) / maxStepDeg - 1e-9))
    for (let i = 1; i <= n; i++) {
      const f = i / n
      out.push(i === n ? at(b.lat, b.lon) : at(a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f))
    }
  }
  return out
}

/** Length along the ground (slopes included) and total climb and descent, in metres. */
export function pathStats(points: GroundPoint[]): { metres: number; ascent: number; descent: number } {
  let metres = 0
  let ascent = 0
  let descent = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const dLat = (b.lat - a.lat) * DEG
    const dLon = (b.lon - a.lon) * DEG
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2
    const flat = 2 * Math.asin(Math.min(1, Math.sqrt(h))) * METRES_PER_RADIAN
    const rise = b.metres - a.metres
    metres += Math.hypot(flat, rise)
    if (rise > 0) ascent += rise
    else descent -= rise
  }
  return { metres, ascent, descent }
}
