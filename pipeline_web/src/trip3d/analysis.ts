// Client side of the trip analysis: sends the measured facts to the analysis server (pipeline/analysis),
// which applies the risk rules and has an LLM (OpenRouter or Claude) explain them. The API key lives only on that server.
import type { ModeSpec, TravelMode } from '../trips/modes';
import type { Trip } from '../trips/types';
import type { TripRoute } from './tripRoute';
import type { TripSite } from './tripSite';
import { localAnalysis } from './localAnalysis';
import type { Schedule } from './schedule';

export type Band = 'Low' | 'Medium' | 'High';
export type Verdict = 'GO' | 'CAUTION' | 'NO-GO';

export interface Evidence { label: string; value: number; unit: string; source: string }
export interface Factor { id: string; title: string; likelihood: Band; rule: string; evidence: Evidence[] }

export interface Analysis {
  assessment: {
    score: number;
    verdict: Verdict;
    confidence: Band;
    factors: Factor[];
    top_factor_ids: string[];
    thresholds: Record<string, number>;
    references: Record<string, string>;
  };
  narrative: {
    headline: string;
    summary: string;
    factors: { factor_id: string; explanation: string }[];
    requirements: string[];
    unknowns: string[];
    next_steps: string[];
  };
  /** ai = written by the model and passed the fact check; template = automatic text from the rules. */
  source: 'ai' | 'template';
  model?: string;
  provider?: 'local' | 'openrouter' | 'anthropic';
  note: string;
  attempts: number;
  rejected: string[];
  generated: string;
}

export function tripFacts(trip: Trip, modeId: TravelMode, mode: ModeSpec, route: TripRoute, built: TripSite, sched?: Schedule | null) {
  const first = trip.waypoints[0];
  const short = (s: string, n: number) => s.slice(0, n);
  return {
    name: short(trip.name || 'Untitled trip', 120),
    kind: trip.kind,
    notes: short([
      trip.notes?.trim() ? `Trip: ${trip.notes.trim()}` : '',
      ...trip.waypoints.map((w, i) => (w.note?.trim() ? `At ${w.name || (i === 0 ? 'Start' : `Stop ${i}`)}: ${w.note.trim()}` : '')),
    ].filter(Boolean).join('\n'), 1500),
    lat: first.lat,
    lon: first.lon,
    waypoint_count: trip.waypoints.length,
    mode: {
      id: modeId, label: mode.label, pace_kmh: mode.paceKmh, hours_per_sol: mode.hoursPerSol,
      max_walk_slope_deg: mode.suit.maxWalkSlopeDeg, no_go_slope_deg: mode.suit.noGoSlopeDeg, eva_max_hours: mode.suit.evaMaxHours,
    },
    route: {
      distance_km: route.distanceKm, surface_km: route.surfaceKm, climb_m: route.climbM, descent_m: route.descentM,
      max_slope_deg: route.maxSlope, over_soft_share: Math.min(1, route.overSoftShare), moving_hours: route.hours,
      sols: route.sols, moving_dose_usv: route.doseUsv,
      legs: route.legs.slice(0, 50).map((l) => ({
        from_name: short(l.from, 80), to_name: short(l.to, 80), km: l.km, hours: l.hours, max_slope_deg: l.maxSlope, blocked: l.blocked,
      })),
    },
    data: {
      finest_elevation_cell_m: built.refs.elevation[0].cellM,
      elevation_sources: built.refs.elevation.slice(0, 8).map((e) => short(e.source, 200)),
      imagery_sources: built.refs.imagery.slice(0, 8).map((s) => short(s, 200)),
      core_width_km: built.coreWidthKm,
    },
    ...(sched && !sched.truncated ? {
      schedule: {
        start_ls: Math.round(sched.startLs * 10) / 10, elapsed_sols: sched.elapsedSols, nights_out: sched.nightsOut,
        stay_hours: sched.stayHours, wait_hours: sched.waitHours, daylight_hours: sched.daylightHours, dust_season: sched.dustSeason,
      },
    } : {}),
  };
}

const OFFLINE = 'The analysis server is not running (start it with: make analysis), so the automatic text from the same rules is shown.';

/** Always resolves (except on abort): the server's answer when it gives a usable one, else the same rules run in the browser. */
export async function requestAnalysis(facts: ReturnType<typeof tripFacts>, signal?: AbortSignal): Promise<Analysis> {
  let res: Response;
  try {
    res = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(facts), signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return localAnalysis(facts, OFFLINE);
  }
  if (res.status === 404 || res.status === 502 || res.status === 503 || res.status === 504) return localAnalysis(facts, OFFLINE);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.assessment?.factors || !body?.narrative?.summary) {
    const why = body?.error ? `: ${String(body.error).slice(0, 160)}` : ` (HTTP ${res.status})`;
    return localAnalysis(facts, `The analysis server failed${why}, so the automatic text from the same rules is shown.`);
  }
  return body as Analysis;
}
