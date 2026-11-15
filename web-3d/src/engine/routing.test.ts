import { MARS_RADIUS_KM } from './constants'
import { formatDuration, planRoute, TRAVEL_MODES } from './routing'

const M_PER_DEG = ((Math.PI / 180) * MARS_RADIUS_KM * 1000)
const flat = () => 0

describe('planRoute', () => {
  it('goes straight across flat ground, with distance and time from the mode speed', () => {
    const plan = planRoute([{ lat: 0, lon: 0 }, { lat: 0, lon: 0.2 }], flat, 'rover')
    expect(plan.legs).toHaveLength(1)
    const leg = plan.legs[0]
    expect(leg.blocked).toBe(false)
    for (const p of leg.points) expect(Math.abs(p.lat)).toBeLessThan(1e-9) // every point on the straight line
    expect(leg.metres).toBeCloseTo(0.2 * M_PER_DEG, -1)
    expect(leg.seconds).toBeCloseTo((leg.metres / 1000 / TRAVEL_MODES.rover.speedKmh(0)) * 3600, -1)
  })

  it('finds the gap in a wall instead of climbing it', () => {
    // A cliff 5 km high along lon 0.5, open only between lat 0.85 and 0.95.
    const wall = (lat: number, lon: number) => (Math.abs(lon - 0.5) < 0.03 && !(lat > 0.85 && lat < 0.95) ? 5000 : 0)
    const plan = planRoute([{ lat: 0.5, lon: 0.2 }, { lat: 0.5, lon: 0.8 }], wall, 'foot')
    const leg = plan.legs[0]
    expect(leg.blocked).toBe(false)
    const crossing = leg.points.find((p, i) => i > 0 && leg.points[i - 1].lon < 0.5 && p.lon >= 0.5)!
    expect(crossing.lat).toBeGreaterThan(0.83)
    expect(leg.maxSlopeDeg).toBeLessThanOrEqual(TRAVEL_MODES.foot.maxSlopeDeg + 1e-9)
  })

  it('goes round a steep mountain rather than over it', () => {
    // A cone 6 km high and about 18 km across, centred between the two points.
    const cone = (lat: number, lon: number) => Math.max(0, 6000 - Math.hypot(lat, lon - 0.5) * M_PER_DEG * 0.6)
    const plan = planRoute([{ lat: 0, lon: 0.3 }, { lat: 0, lon: 0.7 }], cone, 'rover')
    const leg = plan.legs[0]
    expect(leg.blocked).toBe(false)
    const highest = Math.max(...leg.points.map((p) => p.metres))
    expect(highest).toBeLessThan(5000)
    expect(leg.metres).toBeGreaterThan(0.4 * M_PER_DEG)
  })

  it('says so when no route keeps under the slope limit, and falls back to a straight line', () => {
    // The destination sits in a pit ringed by cliffs.
    const pit = (lat: number, lon: number) => {
      const r = Math.hypot(lat, lon - 0.6)
      return r > 0.05 && r < 0.08 ? 8000 : 0
    }
    const plan = planRoute([{ lat: 0, lon: 0.2 }, { lat: 0, lon: 0.6 }], pit, 'foot')
    expect(plan.legs[0].blocked).toBe(true)
    expect(plan.legs[0].points).toHaveLength(2)
    expect(plan.blocked).toBe(true)
  })

  it('treats ground with no data as impassable but still answers', () => {
    const plan = planRoute([{ lat: 0, lon: 0 }, { lat: 0, lon: 0.1 }], () => null, 'foot')
    expect(plan.legs[0].blocked).toBe(true)
  })

  it('adds up the legs', () => {
    const plan = planRoute([{ lat: 0, lon: 0 }, { lat: 0, lon: 0.1 }, { lat: 0.1, lon: 0.1 }], flat, 'foot')
    expect(plan.legs).toHaveLength(2)
    expect(plan.metres).toBeCloseTo(plan.legs[0].metres + plan.legs[1].metres, 6)
    expect(plan.seconds).toBeCloseTo(plan.legs[0].seconds + plan.legs[1].seconds, 6)
  })

  it('has nothing to plan for fewer than two waypoints', () => {
    expect(planRoute([{ lat: 0, lon: 0 }], flat, 'foot').legs).toEqual([])
  })
})

describe('travel modes', () => {
  it('walk slower uphill than downhill, and fastest on a gentle descent', () => {
    const v = TRAVEL_MODES.foot.speedKmh
    expect(v(0.2)).toBeLessThan(v(-0.2))
    expect(v(-0.05)).toBeGreaterThan(v(0))
  })

  it('never go faster than their stated top speed', () => {
    for (const mode of Object.values(TRAVEL_MODES)) {
      for (const s of [-0.5, -0.1, -0.05, 0, 0.1, 0.5]) expect(mode.speedKmh(s)).toBeLessThanOrEqual(mode.topSpeedKmh + 1e-9)
    }
  })
})

describe('formatDuration', () => {
  it('reads as minutes, hours, then sols of moving time', () => {
    expect(formatDuration(45 * 60, 8)).toBe('45 min')
    expect(formatDuration(3 * 3600 + 20 * 60, 8)).toBe('3 h 20 min')
    expect(formatDuration(20 * 3600, 8)).toBe('20 h (about 3 sols)')
    expect(formatDuration(5 * 3600, 4)).toBe('5 h (about 2 sols)')
  })
})
