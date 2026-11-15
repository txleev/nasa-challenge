import { kmToDeg } from '../lib/geo'
import gazetteer from './gazetteer.json'
import { getLocation, LOCATIONS } from './locations'

it('has the three sites, in order, with unique ids', () => {
  expect(LOCATIONS.map((l) => l.id)).toEqual(['olympus-mons', 'jezero', 'gale'])
  for (const l of LOCATIONS) {
    expect(Math.abs(l.lat)).toBeLessThanOrEqual(90)
    expect(Math.abs(l.lon)).toBeLessThanOrEqual(180)
    expect(l.facts.length).toBeGreaterThanOrEqual(2)
  }
  expect(getLocation('jezero')?.name).toBe('Jezero Crater')
  expect(getLocation('nope')).toBeUndefined()
})

it('takes every coordinate from the Gazetteer file unless an anchor with a reason overrides it', () => {
  for (const l of LOCATIONS) {
    const entry = gazetteer.features[l.id as keyof typeof gazetteer.features]
    expect(l.gazetteerId).toBe(entry.featureId)
    if (l.anchor) {
      expect(l.anchor.reason.length).toBeGreaterThan(10)
      expect([l.lat, l.lon]).toEqual([l.anchor.lat, l.anchor.lon])
    } else {
      expect([l.lat, l.lon]).toEqual([entry.lat, entry.lon])
    }
  }
})

it('derives the span in degrees from the region width in kilometres', () => {
  for (const l of LOCATIONS) expect(l.spanDeg).toBeCloseTo(kmToDeg(l.regionKm), 9)
  expect(LOCATIONS.map((l) => l.regionKm)).toEqual([700, 30, 200])
  expect(kmToDeg(700)).toBeCloseTo(11.83, 2)
})

it('keeps Olympus Mons on its real longitude, west of the prime meridian', () => {
  expect(getLocation('olympus-mons')!.lon).toBeCloseTo(-133.8025, 4)
})

it('has dropped the places that are out of scope', () => {
  for (const id of ['hellas', 'valles-marineris', 'elysium-mons']) expect(getLocation(id)).toBeUndefined()
})
