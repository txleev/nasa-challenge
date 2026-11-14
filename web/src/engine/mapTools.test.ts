import { Vector3 } from 'three'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS, MARS_RADIUS_KM } from './constants'
import { drapePath, formatAltitude, formatDistance, pathStats, pickGround, scaleBar, vector3ToLatLon } from './mapTools'

describe('scaleBar', () => {
  it('picks the longest 1-2-5 distance that fits', () => {
    expect(scaleBar(10, 120)).toEqual({ px: 100, metres: 1000, label: '1 km' })
    expect(scaleBar(10, 99)).toEqual({ px: 50, metres: 500, label: '500 m' })
    expect(scaleBar(400, 120)).toEqual({ px: 50, metres: 20000, label: '20 km' })
  })

  it('returns null for nonsense', () => {
    expect(scaleBar(0, 120)).toBeNull()
    expect(scaleBar(Number.NaN, 120)).toBeNull()
  })
})

describe('format', () => {
  it('writes distances and altitudes the way a map would', () => {
    expect(formatDistance(850)).toBe('850 m')
    expect(formatDistance(12_345)).toBe('12.3 km')
    expect(formatDistance(250_000)).toBe('250 km')
    expect(formatAltitude(-2604.4)).toBe('−2,604 m')
    expect(formatAltitude(21_205)).toBe('21,205 m')
  })
})

describe('vector3ToLatLon', () => {
  it('inverts latLonToVector3', () => {
    for (const [lat, lon] of [[18.4, 77.5], [-5.4, 137.8], [18.65, -133.8], [0, 179.9]]) {
      const r = vector3ToLatLon(latLonToVector3(lat, lon, 1.3))
      expect(r.lat).toBeCloseTo(lat, 9)
      expect(r.lon).toBeCloseTo(lon, 9)
    }
  })
})

describe('pickGround', () => {
  const lat0 = 18
  const lon0 = 77
  const flat = (h: number) => () => h
  const camera = latLonToVector3(lat0 - 0.5, lon0, MARS_RADIUS + 0.02)

  it('finds where a ray meets flat ground', () => {
    const target = latLonToVector3(lat0, lon0, MARS_RADIUS)
    const dir = target.clone().sub(camera).normalize()
    const hit = pickGround(camera, dir, flat(0))!
    expect(hit.lat).toBeCloseTo(lat0, 3)
    expect(hit.lon).toBeCloseTo(lon0, 3)
  })

  it('stops at a ridge in front of the target', () => {
    const target = latLonToVector3(lat0, lon0, MARS_RADIUS)
    const dir = target.clone().sub(camera).normalize()
    const ridge = (lat: number) => (lat > lat0 - 0.2 && lat < lat0 - 0.15 ? 0.015 : 0)
    const hit = pickGround(camera, dir, ridge)!
    expect(hit.lat).toBeLessThan(lat0 - 0.15)
  })

  it('misses when the ray points to the sky or the ground is unknown', () => {
    expect(pickGround(camera, camera.clone().normalize(), flat(0))).toBeNull()
    const dir = latLonToVector3(lat0, lon0, MARS_RADIUS).sub(camera).normalize()
    expect(pickGround(camera, dir, () => null)).toBeNull()
  })
})

describe('drapePath', () => {
  it('samples between waypoints so the line can follow the relief', () => {
    const pts = drapePath([{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }], (_lat, lon) => lon * 100, 0.1)
    expect(pts.length).toBe(11)
    expect(pts[0]).toEqual({ lat: 0, lon: 0, metres: 0 })
    expect(pts[5].metres).toBeCloseTo(50, 9)
    expect(pts[10]).toEqual({ lat: 0, lon: 1, metres: 100 })
  })

  it('keeps every waypoint and treats unknown ground as 0', () => {
    const pts = drapePath([{ lat: 0, lon: 0 }, { lat: 0.05, lon: 0 }, { lat: 0.05, lon: 0.05 }], () => null, 0.1)
    expect(pts.map((p) => [p.lat, p.lon])).toEqual([[0, 0], [0.05, 0], [0.05, 0.05]])
    expect(pts.every((p) => p.metres === 0)).toBe(true)
  })

  it('is empty for fewer than two points... except a single point stays', () => {
    expect(drapePath([], () => 0, 0.1)).toEqual([])
    expect(drapePath([{ lat: 1, lon: 2 }], () => 7, 0.1)).toEqual([{ lat: 1, lon: 2, metres: 7 }])
  })
})

describe('pathStats', () => {
  const kmPerDeg = (Math.PI / 180) * MARS_RADIUS_KM

  it('measures along the ground, climb and descent included', () => {
    const s = pathStats([
      { lat: 0, lon: 0, metres: 0 },
      { lat: 0, lon: 0.01, metres: 300 },
      { lat: 0, lon: 0.02, metres: 100 },
    ])
    const flatLeg = kmPerDeg * 0.01 * 1000
    expect(s.metres).toBeCloseTo(Math.hypot(flatLeg, 300) + Math.hypot(flatLeg, 200), 3)
    expect(s.ascent).toBe(300)
    expect(s.descent).toBe(200)
  })

  it('is zero for a single point', () => {
    expect(pathStats([{ lat: 0, lon: 0, metres: 5 }])).toEqual({ metres: 0, ascent: 0, descent: 0 })
  })
})

it('MARS_RADIUS stays the world unit these helpers assume', () => {
  expect(MARS_RADIUS).toBe(1)
  expect(new Vector3(1, 0, 0).length()).toBe(MARS_RADIUS)
})
