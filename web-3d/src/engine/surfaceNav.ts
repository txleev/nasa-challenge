import type { Location } from '../data/locations'
import { latLonToVector3, surfaceFrame } from '../lib/geo'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'
import type { Pose } from './flight'

/**
 * Pan, zoom and spin on a surface map. The camera looks at the centre of the view, tilted down at a fixed angle, from
 * the direction `heading` (0 = looking north, growing clockwise toward east). Pure maths, no three.js scene, so it is unit-tested without WebGL.
 */

const DEG = Math.PI / 180
const FOV_DEG = 40
const REFERENCE_HEIGHT_PX = 1080
/** The camera sits `UP` above and `BACK` south of the view centre, in the same ratio as the original surface pose. */
const UP = 0.55
const BACK = 0.9
const TILT_SCALE = Math.sqrt(1 + (BACK / UP) ** 2) // camera-to-target distance per unit of altitude
const SIN_PITCH = UP / Math.sqrt(UP * UP + BACK * BACK)
/** Pan range keeps this much of the region (as a fraction of its width) in reserve beyond the faded edge. */
const EDGE_MARGIN = 0.03
const SMOOTHING_PER_SECOND = 10
/** Zoom may go this many times below the altitude where one screen pixel meets one photo pixel (the photo softens). */
const ZOOM_PAST_PIXEL = 4
/** Zoom out to this many times the starting altitude, so the outer ring, the horizon and space come into view. */
const MAX_ZOOM_OUT = 8
/** Without photo resolution (procedural surface), zoom in to this fraction of the starting altitude. */
const PROCEDURAL_ZOOM_IN = 1 / 6
/** The camera keeps at least this fraction of its altitude above the ground beneath it. */
const CAMERA_CLEARANCE = 0.3

export interface NavState {
  /** Centre of the view in degrees. */
  lat: number
  lon: number
  /** Height of the camera above the ground at the centre, in world units (planet radius = 1). */
  altitude: number
  /** Direction the camera looks, in radians: 0 north, pi/2 east. Kept within -pi..pi. */
  heading: number
}

export interface NavLimits {
  lat0: number
  lon0: number
  halfLatDeg: number
  halfLonDeg: number
  minAltitude: number
  maxAltitude: number
}

/** What navigation needs to know about the patch on screen (a `TerrainPatch` satisfies it). */
export interface NavTerrain {
  /** Ground size of one imagery pixel in metres; `null` when the patch has no imagery (procedural). */
  metersPerPixel: number | null
  /** Fraction of the patch width faded out at each edge. */
  edgeFade: number
  /** A wider surface around the patch (the outer ring): panning may roam it instead of stopping at the patch. */
  outer?: { latSpanDeg: number; edgeFade: number }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function initialNav(loc: Location): NavState {
  return { lat: loc.lat, lon: loc.lon, altitude: UP * loc.spanDeg * DEG, heading: 0 }
}

/** Altitude at which one screen pixel (40 degree field of view, 1080 px tall) covers `metersPerPixel` of ground. */
export function zoomFloorAltitude(metersPerPixel: number): number {
  const pixelWorld = metersPerPixel / (MARS_RADIUS_KM * 1000)
  const distance = (pixelWorld * REFERENCE_HEIGHT_PX) / (2 * Math.tan((FOV_DEG / 2) * DEG))
  return distance / TILT_SCALE
}

export function navLimits(loc: Location, terrain: NavTerrain): NavLimits {
  const start = initialNav(loc).altitude
  const halfLatDeg = terrain.outer
    ? (0.5 - terrain.outer.edgeFade - EDGE_MARGIN) * terrain.outer.latSpanDeg
    : (0.5 - terrain.edgeFade - EDGE_MARGIN) * loc.spanDeg
  const floor =
    terrain.metersPerPixel === null ? start * PROCEDURAL_ZOOM_IN : zoomFloorAltitude(terrain.metersPerPixel) / ZOOM_PAST_PIXEL
  return {
    lat0: loc.lat,
    lon0: loc.lon,
    halfLatDeg,
    halfLonDeg: halfLatDeg / Math.max(0.05, Math.cos(loc.lat * DEG)),
    minAltitude: Math.min(floor, start),
    maxAltitude: MAX_ZOOM_OUT * start,
  }
}

/** Angle in -pi..pi. */
const wrapAngle = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI))

const clampToRegion = (s: NavState, l: NavLimits): NavState => ({
  ...s,
  lat: clamp(s.lat, l.lat0 - l.halfLatDeg, l.lat0 + l.halfLatDeg),
  lon: clamp(s.lon, l.lon0 - l.halfLonDeg, l.lon0 + l.halfLonDeg),
  altitude: clamp(s.altitude, l.minAltitude, l.maxAltitude),
})

/**
 * Drag by screen pixels. The ground moves with the pointer: drag right and the centre moves to the viewer's left,
 * drag down and it moves forward (north when the heading is 0). Screen-vertical movement is stretched by
 * 1 / sin(pitch) because the ground is seen at a slant.
 */
export function panByPixels(s: NavState, l: NavLimits, dxPx: number, dyPx: number, viewportHeightPx: number): NavState {
  if (!(viewportHeightPx > 0) || !Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return s
  const distance = s.altitude * TILT_SCALE
  const worldPerPixel = (2 * distance * Math.tan((FOV_DEG / 2) * DEG)) / viewportHeightPx
  const rightRad = (-dxPx * worldPerPixel) / MARS_RADIUS
  const forwardRad = (dyPx * worldPerPixel) / (SIN_PITCH * MARS_RADIUS)
  const sin = Math.sin(s.heading)
  const cos = Math.cos(s.heading)
  const northRad = forwardRad * cos - rightRad * sin
  const eastRad = forwardRad * sin + rightRad * cos
  const cosLat = Math.max(0.05, Math.cos(s.lat * DEG))
  return clampToRegion({ ...s, lat: s.lat + northRad / DEG, lon: s.lon + eastRad / cosLat / DEG }, l)
}

export function zoomBy(s: NavState, l: NavLimits, factor: number): NavState {
  if (!Number.isFinite(factor) || factor <= 0) return s
  return clampToRegion({ ...s, altitude: s.altitude * factor }, l)
}

/** Spin the view about its centre. */
export function rotateBy(s: NavState, radians: number): NavState {
  if (!Number.isFinite(radians)) return s
  return { ...s, heading: wrapAngle(s.heading + radians) }
}

/** Ease the shown view toward the target. Never overshoots, whatever the frame time. */
export function smoothNav(shown: NavState, target: NavState, dtS: number, reducedMotion: boolean): NavState {
  if (reducedMotion) return { ...target }
  if (!Number.isFinite(dtS) || dtS < 0) return shown
  const k = 1 - Math.exp(-SMOOTHING_PER_SECOND * dtS)
  return {
    lat: shown.lat + (target.lat - shown.lat) * k,
    lon: shown.lon + (target.lon - shown.lon) * k,
    // Zoom feels even when it eases in log space.
    altitude: Math.exp(Math.log(shown.altitude) + (Math.log(target.altitude) - Math.log(shown.altitude)) * k),
    // The short way round, so a turn across south does not spin all the way back.
    heading: wrapAngle(shown.heading + wrapAngle(target.heading - shown.heading) * k),
  }
}

/**
 * Camera behind the view centre (opposite the heading) and above it, looking at the ground at the centre.
 * `groundAt` (world-unit height at a lat/lon, or null off the map) lifts the camera when the ground behind the centre,
 * under the camera, would come too close, for example behind a crater rim when zoomed in.
 */
export function poseForNav(s: NavState, groundHeight: number, groundAt?: (lat: number, lon: number) => number | null): Pose {
  const { up, north, east } = surfaceFrame(s.lat, s.lon)
  const forward = north.clone().multiplyScalar(Math.cos(s.heading)).addScaledVector(east, Math.sin(s.heading))
  const back = (s.altitude * BACK) / UP
  const target = latLonToVector3(s.lat, s.lon, MARS_RADIUS + groundHeight)
  const position = target.clone().addScaledVector(up, s.altitude).addScaledVector(forward, -back)
  if (groundAt) {
    const backRad = back / MARS_RADIUS
    const cosLat = Math.max(0.05, Math.cos(s.lat * DEG))
    const below = groundAt(s.lat - (backRad * Math.cos(s.heading)) / DEG, s.lon - (backRad * Math.sin(s.heading)) / cosLat / DEG)
    const lift = below === null ? 0 : below + CAMERA_CLEARANCE * s.altitude - (groundHeight + s.altitude)
    if (lift > 0) position.addScaledVector(up, lift)
  }
  return { position, target }
}

/**
 * Camera clip planes for a camera `cameraToTarget` from what it is looking at: a tight near plane close to the ground
 * and the orbit values above distance 1.6. The far plane stays at 200 because the stars sit 80 away.
 */
export function clipPlanes(cameraToTarget: number): { near: number; far: number } {
  if (!Number.isFinite(cameraToTarget) || cameraToTarget > 1.6) return { near: 0.01, far: 200 }
  const near = Math.min(clamp(cameraToTarget * 0.02, 1e-4, 0.01), cameraToTarget * 0.5)
  return { near, far: 200 }
}
