// How a trip is travelled. Speeds and slope limits are planning assumptions (stated in `assumption`), not mission figures.
import type { Suit } from '../trip3d/lib/sitepack';

export type TravelMode = 'foot' | 'rover' | 'robot';

export interface ModeSpec {
  label: string;
  /** Pace on flat, easy ground, km/h. */
  paceKmh: number;
  /** Moving hours in one sol, to turn hours into sols. */
  hoursPerSol: number;
  suit: Suit;
  assumption: string;
}

export const MODES: Record<TravelMode, ModeSpec> = {
  foot: {
    label: 'Astronaut on foot',
    paceKmh: 2,
    hoursPerSol: 6,
    suit: { maxWalkSlopeDeg: 20, noGoSlopeDeg: 30, evaMaxHours: 6 },
    assumption: '2 km/h on flat ground in a suit, slower on slopes; over 30° is no-go; one 6-hour EVA per sol.',
  },
  rover: {
    label: 'Crewed rover',
    paceKmh: 12,
    hoursPerSol: 10,
    suit: { maxWalkSlopeDeg: 15, noGoSlopeDeg: 25, evaMaxHours: 10 },
    assumption: '12 km/h on flat ground, slower on slopes; over 25° is no-go; 10 hours of driving per sol.',
  },
  robot: {
    label: 'Perseverance-style rover',
    paceKmh: 0.12,
    hoursPerSol: 4,
    suit: { maxWalkSlopeDeg: 20, noGoSlopeDeg: 30, evaMaxHours: 4 },
    assumption: 'About 120 m an hour (autonomous driving); over 30° is no-go; 4 hours of driving per sol.',
  },
};
