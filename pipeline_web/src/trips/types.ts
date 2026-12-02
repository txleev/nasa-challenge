import type { TravelMode } from './modes';

export interface TripPoint {
  lon: number;
  lat: number;
  name?: string;
  /** Time gap at this stop before moving on (work, rest), hours. */
  stayHours?: number;
  /** What the crew should do or check here (free text; context for the AI, never a measurement). */
  note?: string;
}

export interface Trip {
  id: string;
  name: string;
  /** planned = made in the trip planner; past = a real mission (read-only). */
  kind: 'planned' | 'past';
  mode: TravelMode;
  waypoints: TripPoint[];
  /** Past missions: the real driven path, [lon, lat][]. Planned trips are routed over the terrain in the 3D view. */
  path?: [number, number][];
  notes?: string;
  /** Where the data of a past mission comes from. */
  source?: { title: string; url: string };
  /** Short line under the name (dates, status). */
  subtitle?: string;
  savedAt?: string;
  /** When the trip starts: Earth date (UTC, YYYY-MM-DD) and local Mars time at the start (LMST hours). Default: today, 08:00. */
  start?: { date: string; lmst: number };
}

export const newTripId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
