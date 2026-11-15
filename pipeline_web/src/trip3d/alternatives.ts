// A safer version of a risky trip: keep as many of the set stops as can be reached under the travel mode's no-go
// slope, in the same order. Greedy: from the last reached stop, try the next one; if no passable way exists,
// skip it and try the one after. Uses the same A* router as the trip itself.
import { MODES } from '../trips/modes';
import type { Trip } from '../trips/types';
import { planRoute } from './lib/route';
import type { TripSite } from './tripSite';

export interface SaferPlan {
  trip: Trip;
  kept: number;
  total: number;
  skipped: string[];
}

export function saferPlan(trip: Trip, built: TripSite): SaferPlan | null {
  if (trip.kind !== 'planned' || trip.waypoints.length < 3) return null;
  const site = built.data.site;
  const pace = MODES[trip.mode].paceKmh;
  const pts = trip.waypoints.map((w) => built.toKm(w.lon, w.lat));
  const name = (i: number) => trip.waypoints[i].name || (i === 0 ? 'Start' : `Stop ${i}`);
  const keep = [0];
  const skipped: string[] = [];
  for (let i = 1; i < pts.length; i++) {
    const from = keep[keep.length - 1];
    if (planRoute(site, pts[from], pts[i], pace).ok) keep.push(i);
    else skipped.push(name(i));
  }
  if (!skipped.length || keep.length < 2) return null;
  return {
    // Names are kept so the stops read the same; the start's stay and the trip's start time carry over.
    trip: { ...trip, id: trip.id, savedAt: undefined, waypoints: keep.map((i) => ({ ...trip.waypoints[i], name: name(i) })) },
    kept: keep.length,
    total: pts.length,
    skipped,
  };
}
