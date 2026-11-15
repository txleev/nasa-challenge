// Turns a trip into a line over the 3D terrain plus its numbers. Planned trips: each leg is routed around slopes
// that are too steep for the travel mode (A* from frontend's route.ts). Past missions: the real path is measured.
import { MODES } from '../trips/modes';
import type { Trip } from '../trips/types';
import { measurePath, planRoute, type ProfileSample, type RouteMetrics, type XY } from './lib/route';
import type { Site } from './lib/terrain';

export interface LegSummary {
  from: string;
  to: string;
  km: number;
  hours: number;
  maxSlope: number;
  /** No passable way was found: drawn straight, numbers ignore the slope limit. */
  blocked: boolean;
}

export interface TripRoute {
  points: XY[];
  /** The routed line of each leg (same order as legs). */
  legPoints: XY[][];
  legs: LegSummary[];
  distanceKm: number;
  surfaceKm: number;
  climbM: number;
  descentM: number;
  maxSlope: number;
  overSoftShare: number;
  hours: number;
  sols: number;
  /** One-way galactic cosmic ray dose over the moving time, microsieverts. */
  doseUsv: number;
  profile: ProfileSample[];
}

export function routeTrip(site: Site, trip: Trip, toKm: (lon: number, lat: number) => XY): TripRoute | null {
  const mode = MODES[trip.mode];
  const wp = trip.waypoints.map((w) => toKm(w.lon, w.lat));
  const name = (i: number) => trip.waypoints[i]?.name || (i === 0 ? 'Start' : `Stop ${i}`);
  const parts: { m: RouteMetrics; pts: XY[]; leg: LegSummary }[] = [];

  if (trip.path && trip.path.length > 1) {
    const pts = trip.path.map(([lon, lat]) => toKm(lon, lat));
    const m = measurePath(site, pts, mode.paceKmh);
    parts.push({ m, pts, leg: { from: name(0), to: trip.waypoints.at(-1)?.name || 'End', km: m.distanceKm, hours: m.oneWayHours, maxSlope: m.maxSlope, blocked: false } });
  } else {
    for (let i = 1; i < wp.length; i++) {
      const r = planRoute(site, wp[i - 1], wp[i], mode.paceKmh);
      const pts = r.ok ? r.points : [wp[i - 1], wp[i]];
      const m = r.ok ? r.metrics : measurePath(site, pts, mode.paceKmh);
      parts.push({ m, pts, leg: { from: name(i - 1), to: name(i), km: m.distanceKm, hours: m.oneWayHours, maxSlope: m.maxSlope, blocked: !r.ok } });
    }
  }
  if (!parts.length) return null;

  const sum = (f: (m: RouteMetrics) => number) => parts.reduce((a, p) => a + f(p.m), 0);
  const distanceKm = sum((m) => m.distanceKm);
  const hours = sum((m) => m.oneWayHours);
  let offset = 0;
  const profile: ProfileSample[] = [];
  for (const p of parts) {
    for (const s of p.m.profile) profile.push({ ...s, d: s.d + offset });
    offset += p.m.distanceKm;
  }
  return {
    points: parts.flatMap((p) => p.pts),
    legPoints: parts.map((p) => p.pts),
    legs: parts.map((p) => p.leg),
    distanceKm,
    surfaceKm: sum((m) => m.surfaceKm),
    climbM: sum((m) => m.climbM),
    descentM: sum((m) => m.descentM),
    maxSlope: Math.max(...parts.map((p) => p.m.maxSlope)),
    overSoftShare: sum((m) => m.overSoftShare * m.distanceKm) / Math.max(distanceKm, 1e-9),
    hours,
    sols: hours / mode.hoursPerSol,
    doseUsv: sum((m) => m.roundTripDoseUsv) / 2,
    profile,
  };
}
