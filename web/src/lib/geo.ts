import { Vector3 } from 'three'
import { MARS_RADIUS_KM } from '../engine/constants'

const DEG = Math.PI / 180

/** Longitude is east-positive. +Y is the north pole; lon 0 faces +X; lon 90 E faces -Z. */
export function latLonToVector3(latDeg: number, lonDeg: number, radius: number): Vector3 {
  const phi = latDeg * DEG
  const lambda = lonDeg * DEG
  return new Vector3(
    radius * Math.cos(phi) * Math.cos(lambda),
    radius * Math.sin(phi),
    -radius * Math.cos(phi) * Math.sin(lambda),
  )
}

/** Local tangent frame at a surface point. east x north = up. */
export function surfaceFrame(latDeg: number, lonDeg: number): { up: Vector3; east: Vector3; north: Vector3 } {
  const phi = latDeg * DEG
  const lambda = lonDeg * DEG
  const up = latLonToVector3(latDeg, lonDeg, 1)
  const north = new Vector3(-Math.sin(phi) * Math.cos(lambda), Math.cos(phi), Math.sin(phi) * Math.sin(lambda))
  const east = north.clone().cross(up)
  return { up, east, north }
}

export function formatCoords(latDeg: number, lonDeg: number): string {
  const ns = latDeg >= 0 ? 'N' : 'S'
  const ew = lonDeg >= 0 ? 'E' : 'W'
  return `${Math.abs(latDeg).toFixed(2)}° ${ns}, ${Math.abs(lonDeg).toFixed(2)}° ${ew}`
}

/** Degrees of arc along the surface that span `km` kilometres. */
export function kmToDeg(km: number): number {
  return km / ((2 * Math.PI * MARS_RADIUS_KM) / 360)
}
