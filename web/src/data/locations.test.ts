import { getLocation, LOCATIONS } from './locations'

it('has six valid, uniquely identified locations', () => {
  expect(LOCATIONS).toHaveLength(6)
  expect(new Set(LOCATIONS.map((l) => l.id)).size).toBe(6)
  for (const l of LOCATIONS) {
    expect(Math.abs(l.lat)).toBeLessThanOrEqual(90)
    expect(Math.abs(l.lon)).toBeLessThanOrEqual(180)
    expect(l.spanDeg).toBeGreaterThan(0)
    expect(l.facts.length).toBeGreaterThanOrEqual(2)
  }
  expect(getLocation('jezero')?.name).toBe('Jezero Crater')
  expect(getLocation('nope')).toBeUndefined()
})
