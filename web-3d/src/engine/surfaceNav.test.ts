import { getLocation, LOCATIONS } from '../data/locations'
import { MARS_RADIUS } from './constants'
import { surfaceFrame } from '../lib/geo'
import { surfacePose } from './flight'
import {
  clipPlanes,
  initialNav,
  navLimits,
  panByPixels,
  poseForNav,
  rotateBy,
  smoothNav,
  zoomBy,
  zoomFloorAltitude,
  type NavLimits,
  type NavState,
} from './surfaceNav'

const JEZERO = getLocation('jezero')!
const DEG = Math.PI / 180

/** A real-data patch: 4096 px over the region, 12% edge fade. */
const limitsFor = (loc = JEZERO, metersPerPixel: number | null = (loc.regionKm * 1000) / 4096, edgeFade = 0.12): NavLimits =>
  navLimits(loc, { metersPerPixel, edgeFade })

describe('zoomFloorAltitude', () => {
  it('is about 0.00446 for an 80 km map at 4096 px and about 0.039 for 700 km', () => {
    expect(zoomFloorAltitude(80000 / 4096)).toBeCloseTo(0.00446, 4)
    expect(zoomFloorAltitude(700000 / 4096)).toBeCloseTo(0.039, 3)
  })
})

describe('navLimits', () => {
  it('pans over the region minus the faded edge and a margin, and zooms from a quarter of the pixel floor to 8x the start', () => {
    const l = limitsFor()
    const start = initialNav(JEZERO)
    expect(l.halfLatDeg).toBeCloseTo((0.5 - 0.12 - 0.03) * JEZERO.spanDeg, 9)
    expect(l.halfLonDeg).toBeCloseTo(l.halfLatDeg / Math.cos(JEZERO.lat * DEG), 9)
    expect(l.maxAltitude).toBeCloseTo(8 * start.altitude, 9)
    expect(l.minAltitude).toBeCloseTo(zoomFloorAltitude((JEZERO.regionKm * 1000) / 4096) / 4, 9)
    expect(l.minAltitude).toBeLessThan(start.altitude)
  })

  it('without imagery resolution (procedural) zooms in to a sixth of the start', () => {
    const l = limitsFor(JEZERO, null, 0.22)
    expect(l.minAltitude).toBeCloseTo(initialNav(JEZERO).altitude / 6, 9)
  })

  it('never lets the floor rise above the start, for every location', () => {
    for (const loc of LOCATIONS) {
      for (const size of [1024, 2048, 4096]) {
        const l = limitsFor(loc, (loc.regionKm * 1000) / size)
        expect(l.minAltitude).toBeLessThanOrEqual(initialNav(loc).altitude)
      }
    }
  })
})

describe('panByPixels', () => {
  const l = limitsFor()
  const s = initialNav(JEZERO)

  it('dragging right moves the centre west and leaves latitude alone', () => {
    const out = panByPixels(s, l, 100, 0, 900)
    expect(out.lon).toBeLessThan(s.lon)
    expect(out.lat).toBeCloseTo(s.lat, 12)
  })

  it('dragging down moves the centre north and leaves longitude alone', () => {
    const out = panByPixels(s, l, 0, 100, 900)
    expect(out.lat).toBeGreaterThan(s.lat)
    expect(out.lon).toBeCloseTo(s.lon, 12)
  })

  it('doubling the altitude doubles the ground movement', () => {
    const near = panByPixels({ ...s, altitude: 0.002 }, l, 0, 40, 900)
    const far = panByPixels({ ...s, altitude: 0.004 }, l, 0, 40, 900)
    expect((far.lat - s.lat) / (near.lat - s.lat)).toBeCloseTo(2, 9)
  })

  it('moves the ground by the same distance as the pointer, so a grabbed feature follows the cursor', () => {
    const alt = 0.003
    const dist = alt * Math.sqrt(1 + (0.9 / 0.55) ** 2) // camera to target
    const pixelWorld = (2 * dist * Math.tan(20 * DEG)) / 900
    const out = panByPixels({ ...s, altitude: alt }, l, 30, 0, 900)
    const movedRad = (s.lon - out.lon) * DEG * Math.cos(s.lat * DEG)
    expect(movedRad).toBeCloseTo(30 * pixelWorld, 9)
  })

  it('a huge drag ends exactly at the limit, never beyond', () => {
    const out = panByPixels(s, l, -1e9, -1e9, 900)
    expect(out.lon).toBeCloseTo(s.lon + l.halfLonDeg, 9)
    expect(out.lat).toBeCloseTo(s.lat - l.halfLatDeg, 9)
    const back = panByPixels(out, l, 1e9, 1e9, 900)
    expect(back.lon).toBeCloseTo(s.lon - l.halfLonDeg, 9)
    expect(back.lat).toBeCloseTo(s.lat + l.halfLatDeg, 9)
  })

  it('returns the state unchanged for a zero viewport, NaN or infinite deltas', () => {
    expect(panByPixels(s, l, 10, 10, 0)).toEqual(s)
    expect(panByPixels(s, l, NaN, 10, 900)).toEqual(s)
    expect(panByPixels(s, l, 10, Infinity, 900)).toEqual(s)
    expect(panByPixels(s, l, 10, 10, NaN)).toEqual(s)
  })
})

describe('zoomBy', () => {
  const l = limitsFor()
  const s = initialNav(JEZERO)

  it('stays within the altitude limits for extreme factors', () => {
    expect(zoomBy(s, l, 1e-6).altitude).toBeCloseTo(l.minAltitude, 12)
    expect(zoomBy(s, l, 1e6).altitude).toBeCloseTo(l.maxAltitude, 12)
  })

  it('scales the altitude by the factor inside the limits', () => {
    expect(zoomBy(s, l, 0.8).altitude).toBeCloseTo(s.altitude * 0.8, 12)
  })

  it('returns the state unchanged for NaN, zero or negative factors', () => {
    expect(zoomBy(s, l, NaN)).toEqual(s)
    expect(zoomBy(s, l, 0)).toEqual(s)
    expect(zoomBy(s, l, -2)).toEqual(s)
  })
})

describe('smoothNav', () => {
  const from: NavState = { lat: 18, lon: 77, altitude: 0.005, heading: 0 }
  const to: NavState = { lat: 18.2, lon: 77.3, altitude: 0.0025, heading: 0 }

  it('converges to the target without overshoot', () => {
    let shown = from
    let previous = Infinity
    for (let i = 0; i < 200; i++) {
      shown = smoothNav(shown, to, 1 / 60, false)
      const gap = Math.abs(shown.lat - to.lat) + Math.abs(shown.lon - to.lon) + Math.abs(shown.altitude - to.altitude) * 1000
      expect(gap).toBeLessThanOrEqual(previous)
      expect(shown.lat).toBeLessThanOrEqual(to.lat)
      expect(shown.lon).toBeLessThanOrEqual(to.lon)
      expect(shown.altitude).toBeGreaterThanOrEqual(to.altitude - 1e-12)
      previous = gap
    }
    expect(shown.lat).toBeCloseTo(to.lat, 3)
    expect(shown.altitude).toBeCloseTo(to.altitude, 5)
  })

  it('jumps to the target when reduced motion is on', () => {
    expect(smoothNav(from, to, 1 / 60, true)).toEqual(to)
  })

  it('a long frame (tab was hidden) lands on the target, not beyond', () => {
    const out = smoothNav(from, to, 30, false)
    expect(out.lat).toBeCloseTo(to.lat, 6)
  })

  it('ignores a NaN or negative time step', () => {
    expect(smoothNav(from, to, NaN, false)).toEqual(from)
    expect(smoothNav(from, to, -1, false)).toEqual(from)
  })
})

describe('poseForNav', () => {
  it('at the initial navigation equals the old surface pose, for every location', () => {
    for (const loc of LOCATIONS) {
      const a = poseForNav(initialNav(loc), 0.001)
      const b = surfacePose(loc, 0.001)
      expect(a.position).toBeCloseToVec(b.position)
      expect(a.target).toBeCloseToVec(b.target)
    }
  })

  it('keeps the camera above the ground at the target', () => {
    for (const loc of LOCATIONS) {
      const ground = 0.0004
      const p = poseForNav(initialNav(loc), ground)
      expect(p.position.length()).toBeGreaterThan(MARS_RADIUS + ground)
      expect(p.target.length()).toBeCloseTo(MARS_RADIUS + ground, 9)
    }
  })
})

describe('clipPlanes', () => {
  it('keeps the orbit values above distance 1.6', () => {
    expect(clipPlanes(3.2)).toEqual({ near: 0.01, far: 200 })
  })

  it('tightens near plane in proportion to the distance when close', () => {
    const { near, far } = clipPlanes(0.0086)
    expect(near).toBeCloseTo(0.000172, 6)
    expect(far).toBe(200) // the stars sit 80 away, so the far plane stays out past them
  })

  it('keeps near below the distance for every distance, so the target is never clipped', () => {
    for (const d of [1e-7, 1e-5, 1e-4, 1e-3, 0.0086, 0.3, 1.59, 1.6, 1.61, 3.2, 50]) {
      const { near, far } = clipPlanes(d)
      expect(near).toBeLessThan(d)
      expect(near).toBeGreaterThan(0)
      expect(far).toBeGreaterThan(d)
    }
  })

  it('falls back to the orbit values for NaN', () => {
    expect(clipPlanes(NaN)).toEqual({ near: 0.01, far: 200 })
  })
})


describe('spinning (heading)', () => {
  const l = limitsFor()
  const s = initialNav(JEZERO)

  it('starts looking north', () => {
    expect(s.heading).toBe(0)
  })

  it('rotateBy turns the heading and keeps it within -pi..pi', () => {
    expect(rotateBy(s, 0.5).heading).toBeCloseTo(0.5, 12)
    expect(rotateBy({ ...s, heading: 3 }, 0.5).heading).toBeCloseTo(3.5 - 2 * Math.PI, 12)
    expect(rotateBy({ ...s, heading: -3 }, -0.5).heading).toBeCloseTo(-3.5 + 2 * Math.PI, 12)
    expect(rotateBy(s, Number.NaN)).toEqual(s)
  })

  it('rotateBy keeps the centre and altitude', () => {
    const r = rotateBy(s, 1)
    expect([r.lat, r.lon, r.altitude]).toEqual([s.lat, s.lon, s.altitude])
  })

  it('heading east puts the camera west of the centre, looking east', () => {
    const pose = poseForNav({ ...s, heading: Math.PI / 2 }, 0)
    const { east, north } = surfaceFrame(s.lat, s.lon)
    const look = pose.target.clone().sub(pose.position)
    expect(look.dot(east)).toBeGreaterThan(0)
    expect(Math.abs(look.dot(north))).toBeLessThan(1e-9 + Math.abs(look.dot(east)) * 1e-6)
  })

  it('dragging right moves the view the other way when facing south', () => {
    const north = panByPixels(s, l, 40, 0, 900)
    const south = panByPixels({ ...s, heading: Math.PI }, l, 40, 0, 900)
    expect(north.lon).toBeLessThan(s.lon)
    expect(south.lon).toBeGreaterThan(s.lon)
    expect(south.lat).toBeCloseTo(s.lat, 9)
  })

  it('dragging down moves the centre forward, so facing east it moves east', () => {
    const r = panByPixels({ ...s, heading: Math.PI / 2 }, l, 0, 40, 900)
    expect(r.lon).toBeGreaterThan(s.lon)
    expect(r.lat).toBeCloseTo(s.lat, 9)
  })

  it('smoothNav turns the short way across the -pi/pi seam', () => {
    const shown = smoothNav({ ...s, heading: 3.1 }, { ...s, heading: -3.1 }, 1 / 60, false)
    expect(shown.heading > 3.1 || shown.heading < -3.1).toBe(true)
  })
})

describe('ground under the camera', () => {
  it('lifts the camera when the ground behind the centre is higher than the camera would be', () => {
    const s = { ...initialNav(JEZERO), altitude: 0.0005 }
    const flat = poseForNav(s, 0)
    const ridge = poseForNav(s, 0, () => 0.001)
    const r = (p: { position: { length(): number } }) => p.position.length()
    expect(r(ridge)).toBeGreaterThan(MARS_RADIUS + 0.001)
    expect(r(ridge)).toBeGreaterThan(r(flat))
  })

  it('leaves the camera alone when the ground behind is low', () => {
    const s = initialNav(JEZERO)
    expect(poseForNav(s, 0, () => -0.01).position.distanceTo(poseForNav(s, 0).position)).toBeLessThan(1e-12)
  })
})

describe('panning over the outer ring', () => {
  it('lets the view centre roam the whole ring, short of its faded edge', () => {
    const ringSpan = JEZERO.spanDeg * 4
    const l = navLimits(JEZERO, { metersPerPixel: 7.3, edgeFade: 0.2, outer: { latSpanDeg: ringSpan, edgeFade: 0.2 } })
    expect(l.halfLatDeg).toBeCloseTo((0.5 - 0.2 - 0.03) * ringSpan, 9)
    expect(l.halfLatDeg).toBeGreaterThan(JEZERO.spanDeg)
  })
})
