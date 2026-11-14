import { Quaternion, Vector3 } from 'three'
import type { Location } from '../data/locations'
import { latLonToVector3, surfaceFrame } from '../lib/geo'
import { MARS_RADIUS } from './constants'

const DEG = Math.PI / 180
const ORBIT_DISTANCE = 3.2

export interface Pose {
  position: Vector3
  target: Vector3
}

export interface Flight {
  from: Pose
  to: Pose
  /** Seconds. Zero means an instant cut. */
  duration: number
}

export const DEFAULT_ORBIT_POSE: Pose = {
  position: new Vector3(0.6, 0.9, 1).normalize().multiplyScalar(ORBIT_DISTANCE),
  target: new Vector3(),
}

export function orbitPoseAbove(loc: Location): Pose {
  const { up } = surfaceFrame(loc.lat, loc.lon)
  return { position: up.multiplyScalar(ORBIT_DISTANCE), target: new Vector3() }
}

/** Camera behind the location (toward the south) and above it, looking at it. */
export function surfacePose(loc: Location, centerHeight: number): Pose {
  const { up, north } = surfaceFrame(loc.lat, loc.lon)
  const span = loc.spanDeg * DEG
  const target = latLonToVector3(loc.lat, loc.lon, MARS_RADIUS + centerHeight)
  const position = target.clone().addScaledVector(up, 0.55 * span).addScaledVector(north, -0.9 * span)
  return { position, target }
}

export function flightDuration(spanDeg: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0
  return Math.min(3.5, Math.max(2, 2 + (spanDeg / 32) * 1.5))
}

export function createFlight(from: Pose, to: Pose, duration: number): Flight {
  return { from, to, duration }
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

const clonePose = (p: Pose): Pose => ({ position: p.position.clone(), target: p.target.clone() })

/** Rotate unit vector `a` toward unit vector `b` along the great circle, by fraction t. */
function slerpDirection(a: Vector3, b: Vector3, t: number): Vector3 {
  const dot = Math.max(-1, Math.min(1, a.dot(b)))
  if (dot > 1 - 1e-9) return a.clone()
  let axis = a.clone().cross(b)
  if (axis.lengthSq() < 1e-12) {
    // Opposite directions: the cross product is undefined, so pick any axis perpendicular to a.
    axis = a.clone().cross(new Vector3(0, 1, 0))
    if (axis.lengthSq() < 1e-12) axis = a.clone().cross(new Vector3(1, 0, 0))
  }
  const q = new Quaternion().setFromAxisAngle(axis.normalize(), Math.acos(dot) * t)
  return a.clone().applyQuaternion(q)
}

export function sampleFlight(flight: Flight, elapsedS: number): { pose: Pose; done: boolean } {
  const { from, to, duration } = flight
  if (duration <= 0) return { pose: clonePose(to), done: true }
  const done = elapsedS >= duration
  const e = easeInOutCubic(Math.max(0, Math.min(1, elapsedS / duration)))

  const d0 = from.position.length()
  const d1 = to.position.length()
  const distance = Math.exp(Math.log(d0) + (Math.log(d1) - Math.log(d0)) * e)
  const direction = slerpDirection(from.position.clone().normalize(), to.position.clone().normalize(), e)

  return {
    pose: { position: direction.multiplyScalar(distance), target: from.target.clone().lerp(to.target, e) },
    done,
  }
}

export function isClick(down: { x: number; y: number }, up: { x: number; y: number }, thresholdPx = 5): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= thresholdPx
}
