export type FeatureKind = 'volcano' | 'canyon' | 'crater' | 'basin'

export interface Location {
  id: string
  name: string
  kind: FeatureKind
  /** Degrees, north-positive. */
  lat: number
  /** Degrees, east-positive. */
  lon: number
  /** Width of the surface patch in degrees. */
  spanDeg: number
  tagline: string
  facts: { label: string; value: string }[]
}

// Coordinates are approximate. Facts and taglines are draft copy: verify before sharing.
export const LOCATIONS: readonly Location[] = [
  {
    id: 'olympus-mons',
    name: 'Olympus Mons',
    kind: 'volcano',
    lat: 18.65,
    lon: -133.8,
    spanDeg: 12,
    tagline: 'The tallest volcano known in the solar system.',
    facts: [
      { label: 'Height', value: 'About 22 km' },
      { label: 'Width', value: 'About 600 km' },
    ],
  },
  {
    id: 'valles-marineris',
    name: 'Valles Marineris',
    kind: 'canyon',
    lat: -14.0,
    lon: -59.0,
    spanDeg: 28,
    tagline: 'A canyon system that would span a continent.',
    facts: [
      { label: 'Length', value: 'About 4,000 km' },
      { label: 'Depth', value: 'Up to 7 km' },
    ],
  },
  {
    id: 'jezero',
    name: 'Jezero Crater',
    kind: 'crater',
    lat: 18.4,
    lon: 77.5,
    spanDeg: 4,
    tagline: 'An ancient lake bed with a river delta.',
    facts: [
      { label: 'Diameter', value: 'About 45 km' },
      { label: 'Visit', value: 'Perseverance landed here in February 2021' },
    ],
  },
  {
    id: 'gale',
    name: 'Gale Crater',
    kind: 'crater',
    lat: -5.4,
    lon: 137.8,
    spanDeg: 5,
    tagline: 'A crater with a mountain at its center.',
    facts: [
      { label: 'Diameter', value: 'About 154 km' },
      { label: 'Visit', value: 'Curiosity landed here in August 2012' },
    ],
  },
  {
    id: 'hellas',
    name: 'Hellas Planitia',
    kind: 'basin',
    lat: -42.7,
    lon: 70.0,
    spanDeg: 32,
    tagline: 'One of the largest impact basins in the solar system.',
    facts: [
      { label: 'Width', value: 'About 2,300 km' },
      { label: 'Depth', value: 'About 7 km' },
    ],
  },
  {
    id: 'elysium-mons',
    name: 'Elysium Mons',
    kind: 'volcano',
    lat: 25.0,
    lon: 147.2,
    spanDeg: 10,
    tagline: 'The main peak of the Elysium volcanic region.',
    facts: [
      { label: 'Height', value: 'About 12 km' },
      { label: 'Width', value: 'About 240 km' },
    ],
  },
]

export function getLocation(id: string): Location | undefined {
  return LOCATIONS.find((l) => l.id === id)
}
