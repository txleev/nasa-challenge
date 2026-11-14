import { kmToDeg } from '../lib/geo'
import gazetteer from './gazetteer.json'

export type FeatureKind = 'volcano' | 'crater'

export interface Location {
  id: string
  name: string
  kind: FeatureKind
  /** Degrees, north-positive. From the Gazetteer file unless `anchor` overrides it. */
  lat: number
  /** Degrees, east-positive. From the Gazetteer file unless `anchor` overrides it. */
  lon: number
  /** USGS Gazetteer of Planetary Nomenclature feature id. */
  gazetteerId: number | null
  /** Width of the surface map in kilometres. */
  regionKm: number
  /** Width of the surface patch in degrees of arc, derived from `regionKm`. */
  spanDeg: number
  /** Replaces the Gazetteer point when the data map does not centre on the feature. */
  anchor?: { lat: number; lon: number; reason: string }
  tagline: string
  facts: { label: string; value: string }[]
}

type Draft = Omit<Location, 'lat' | 'lon' | 'gazetteerId' | 'spanDeg'>

function build(draft: Draft): Location {
  const entry = gazetteer.features[draft.id as keyof typeof gazetteer.features]
  const point = draft.anchor ?? entry
  return {
    ...draft,
    lat: point.lat,
    lon: 'lon' in point ? point.lon : entry.lon,
    gazetteerId: entry.featureId,
    spanDeg: kmToDeg(draft.regionKm),
  }
}

// Coordinates come from the Gazetteer (see tools/fetch_locations.py). Facts and taglines are draft copy: verify before sharing.
export const LOCATIONS: readonly Location[] = (
  [
    {
      id: 'olympus-mons',
      name: 'Olympus Mons',
      kind: 'volcano',
      regionKm: 700,
      tagline: 'The tallest volcano known in the solar system.',
      facts: [
        { label: 'Height', value: 'About 22 km' },
        { label: 'Width', value: 'About 610 km' },
      ],
    },
    {
      id: 'jezero',
      name: 'Jezero Crater',
      kind: 'crater',
      regionKm: 30,
      anchor: {
        lat: 18.466,
        lon: 77.4295,
        reason: 'The 6 m CTX map covers about 30 x 30 km and its east edge is at the crater centre, so the view lands on the map centre.',
      },
      tagline: 'An ancient lake bed with a river delta.',
      facts: [
        { label: 'Diameter', value: 'About 48 km' },
        { label: 'Visit', value: 'Perseverance landed here in February 2021' },
      ],
    },
    {
      id: 'gale',
      name: 'Gale Crater',
      kind: 'crater',
      regionKm: 200,
      tagline: 'A crater with a mountain at its center.',
      facts: [
        { label: 'Diameter', value: 'About 154 km' },
        { label: 'Visit', value: 'Curiosity landed here in August 2012' },
      ],
    },
  ] satisfies Draft[]
).map(build)

export function getLocation(id: string): Location | undefined {
  return LOCATIONS.find((l) => l.id === id)
}
