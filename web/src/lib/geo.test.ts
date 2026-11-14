import { Vector3 } from 'three'
import { formatCoords, kmToDeg, latLonToVector3, surfaceFrame } from './geo'

it('maps lat/lon to axes', () => {
  expect(latLonToVector3(0, 0, 1)).toBeCloseToVec(new Vector3(1, 0, 0))
  expect(latLonToVector3(90, 0, 1)).toBeCloseToVec(new Vector3(0, 1, 0))
  expect(latLonToVector3(0, 90, 1)).toBeCloseToVec(new Vector3(0, 0, -1))
  expect(latLonToVector3(18.65, -133.8, 3.5).length()).toBeCloseTo(3.5)
})

it('surfaceFrame is orthonormal with east x north = up', () => {
  const f = surfaceFrame(18.65, -133.8)
  expect(f.up.dot(f.east)).toBeCloseTo(0)
  expect(f.up.dot(f.north)).toBeCloseTo(0)
  expect(f.east.length()).toBeCloseTo(1)
  expect(f.north.length()).toBeCloseTo(1)
  expect(f.east.clone().cross(f.north)).toBeCloseToVec(f.up)
})

it('formats coordinates', () => {
  expect(formatCoords(18.65, -133.8)).toBe('18.65° N, 133.80° W')
  expect(formatCoords(-14, -59)).toBe('14.00° S, 59.00° W')
})

it('converts kilometres on the surface to degrees of arc', () => {
  expect(kmToDeg(59.158)).toBeCloseTo(1, 3)
  expect(kmToDeg(0)).toBe(0)
})
