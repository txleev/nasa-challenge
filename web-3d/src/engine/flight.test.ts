import { Vector3 } from 'three'
import { getLocation, LOCATIONS } from '../data/locations'
import { surfaceFrame } from '../lib/geo'
import { MARS_RADIUS } from './constants'
import {
  createFlight,
  DEFAULT_ORBIT_POSE,
  flightDuration,
  isClick,
  orbitPoseAbove,
  sampleFlight,
  surfacePose,
  type Pose,
} from './flight'

const JEZERO = getLocation('jezero')!
const GALE = getLocation('gale')!
const finite = (v: Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
const pose = (x: number, y: number, z: number): Pose => ({ position: new Vector3(x, y, z), target: new Vector3() })

it('starts at from, ends at to, done only at the end', () => {
  const f = createFlight(DEFAULT_ORBIT_POSE, surfacePose(JEZERO, 0.01), 3)
  expect(sampleFlight(f, 0).pose.position).toBeCloseToVec(f.from.position)
  expect(sampleFlight(f, 1.5).done).toBe(false)
  const end = sampleFlight(f, 3)
  expect(end.done).toBe(true)
  expect(end.pose.position).toBeCloseToVec(f.to.position)
  expect(end.pose.target).toBeCloseToVec(f.to.target)
})

it('zero duration is an instant cut to the destination', () => {
  const to = surfacePose(JEZERO, 0)
  const out = sampleFlight(createFlight(DEFAULT_ORBIT_POSE, to, 0), 0)
  expect(out.done).toBe(true)
  expect(out.pose.position).toBeCloseToVec(to.position)
})

it('never dips inside Mars, descending or ascending, for every location', () => {
  for (const loc of LOCATIONS) {
    const down = surfacePose(loc, 0.02)
    for (const f of [createFlight(DEFAULT_ORBIT_POSE, down, 3), createFlight(down, orbitPoseAbove(loc), 3)]) {
      for (let i = 0; i <= 20; i++) {
        const { position } = sampleFlight(f, (3 * i) / 20).pose
        expect(finite(position)).toBe(true)
        expect(position.length()).toBeGreaterThan(MARS_RADIUS * 1.02)
      }
    }
  }
})

it('survives opposite sides: from (0,0,-3) to (0,0,3) is finite and above the surface', () => {
  const f = createFlight(pose(0, 0, -3), pose(0, 0, 3), 3)
  for (let i = 0; i <= 20; i++) {
    const { position, target } = sampleFlight(f, (3 * i) / 20).pose
    expect(finite(position) && finite(target)).toBe(true)
    expect(position.length()).toBeGreaterThan(MARS_RADIUS * 1.02)
  }
})

it('survives the same direction at different distances', () => {
  const f = createFlight(pose(0, 0, 3), pose(0, 0, 1.5), 3)
  for (let i = 0; i <= 10; i++) expect(finite(sampleFlight(f, (3 * i) / 10).pose.position)).toBe(true)
})

it('retargeting from a mid-flight pose starts exactly there', () => {
  const mid = sampleFlight(createFlight(DEFAULT_ORBIT_POSE, surfacePose(JEZERO, 0), 3), 1.2).pose
  const back = createFlight(mid, DEFAULT_ORBIT_POSE, 3)
  expect(sampleFlight(back, 0).pose.position).toBeCloseToVec(mid.position)
})

it('flight durations stay within 2 to 3.5 s, grow with span, and are 0 under reduced motion', () => {
  for (const l of LOCATIONS) {
    const t = flightDuration(l.spanDeg, false)
    expect(t).toBeGreaterThanOrEqual(2)
    expect(t).toBeLessThanOrEqual(3.5)
  }
  expect(flightDuration(32, false)).toBeGreaterThan(flightDuration(4, false))
  expect(flightDuration(28, true)).toBe(0)
})

it('orbitPoseAbove sits 2.55 out along the location direction, looking at the centre', () => {
  const p = orbitPoseAbove(JEZERO)
  expect(p.position.length()).toBeCloseTo(2.55)
  expect(p.position.clone().normalize()).toBeCloseToVec(surfaceFrame(JEZERO.lat, JEZERO.lon).up)
  expect(p.target.length()).toBeCloseTo(0)
  expect(DEFAULT_ORBIT_POSE.position.length()).toBeCloseTo(2.55)
})

it('surfacePose camera is above the surface and looks at the location', () => {
  for (const l of LOCATIONS) {
    const p = surfacePose(l, 0.01)
    expect(p.position.length()).toBeGreaterThan(MARS_RADIUS)
    expect(p.target.length()).toBeCloseTo(MARS_RADIUS + 0.01)
    const { up, north } = surfaceFrame(l.lat, l.lon)
    const offset = p.position.clone().sub(p.target)
    expect(offset.dot(up)).toBeGreaterThan(0) // above
    expect(offset.dot(north)).toBeLessThan(0) // behind, toward the south
  }
})

it('isClick tells a click from a drag', () => {
  expect(isClick({ x: 10, y: 10 }, { x: 12, y: 11 })).toBe(true)
  expect(isClick({ x: 10, y: 10 }, { x: 40, y: 10 })).toBe(false)
  expect(isClick({ x: 10, y: 10 }, { x: 10, y: 16 }, 10)).toBe(true)
})

it('lifts a flight between two near-surface poses so it swoops instead of skimming the bare globe', () => {
  // Jezero to Gale is about 60 degrees of arc. Both ends sit close to the surface by construction (Jezero's
  // 32 km map puts the camera under 1% above it), and the easing is slow there, so the check is on the middle.
  const f = createFlight(surfacePose(JEZERO, 0), surfacePose(GALE, 0), 2.2)
  expect(sampleFlight(f, 1.1).pose.position.length()).toBeGreaterThanOrEqual(1.3)
  for (let i = 4; i <= 16; i++) {
    expect(sampleFlight(f, (2.2 * i) / 20).pose.position.length()).toBeGreaterThan(MARS_RADIUS * 1.02)
  }
})

it('leaves descents from orbit unchanged: the camera never rises above where it started', () => {
  const f = createFlight(DEFAULT_ORBIT_POSE, surfacePose(JEZERO, 0), 3)
  const start = f.from.position.length()
  for (let i = 0; i <= 20; i++) {
    expect(sampleFlight(f, (3 * i) / 20).pose.position.length()).toBeLessThanOrEqual(start * 1.001)
  }
})
