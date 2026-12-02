// Puts a trip on the Mars clock: moving only in daylight, at most `hoursPerSol` of travel per sol, with the stay
// time set at each stop. Sun position from Mars24 (lib/marsTime). Also suggests the best start hour and the best
// season window at the site. Planning model only: no weather forecast exists for Mars.
import type { ModeSpec } from '../trips/modes';
import type { Trip } from '../trips/types';
import { daylight, formatHour, localSol, lmst, msdAt, msdFromDate, dateFromMsd, orbit, season, sunPosition } from './lib/marsTime';

/** Sun at least this high (deg) to travel: ground lit, solar panels charging. Planning assumption. */
export const MIN_SUN_EL = 5;
/** Dust storm season: regional and global storms happen mostly in southern spring and summer. */
export const DUST_SEASON: [number, number] = [180, 360];
export const DUST_SOURCE = 'Dust storm season Ls 180–360° (Kass et al. 2016, GRL 43; Zurek & Martin 1993, JGR 98). Unverified.';
export const DEFAULT_START_LMST = 8;
const MARS_YEAR_SOLS = 668.6;
const STEP_H = 0.1;
const MAX_SOLS = 1000;

export const inDustSeason = (ls: number) => ls >= DUST_SEASON[0] && ls < DUST_SEASON[1];

export interface StopTime { name: string; arriveSol: number; arriveLmst: number; leaveSol: number; leaveLmst: number; stayH: number }
export interface Schedule {
  startMsd: number;
  startLs: number;
  startSeason: string;
  /** Start to arrival at the last stop, sols (moving + stays + nights + waiting for light). */
  elapsedSols: number;
  /** Sunsets passed between leaving the start and arriving at the last stop. */
  nightsOut: number;
  stayHours: number;
  /** Hours spent waiting for daylight or for the next sol's travel budget (not counting set stays). */
  waitHours: number;
  daylightHours: number;
  sunrise: number | null;
  sunset: number | null;
  dustSeason: boolean;
  stops: StopTime[];
  /** Where each night is spent: the last stop reached before the night, or "between X and Y". */
  nightPlaces: string[];
  /** Where each night out starts: leg index and share of that leg done (1 = at its end stop). */
  nightAt: { leg: number; frac: number }[];
  /** What happens when (MSD), merged into runs: for the timeline chart. */
  segments: { kind: 'move' | 'stay' | 'wait'; t0: number; t1: number }[];
  /** The trip did not fit in MAX_SOLS (e.g. polar night). */
  truncated: boolean;
}

/** Earth date (YYYY-MM-DD) + local Mars hour at a longitude -> Mars Sol Date. */
export function startMsd(trip: Trip, lonE: number): number {
  const date = trip.start?.date ? new Date(`${trip.start.date}T12:00:00Z`) : new Date();
  const sol = localSol(msdFromDate(date), lonE);
  return msdAt(sol, trip.start?.lmst ?? DEFAULT_START_LMST, lonE);
}

/** Season name for the site's hemisphere (southern seasons are offset by half a year). */
export function hemisphereSeason(ls: number, lat: number): string {
  if (lat >= 0) return season(ls);
  const names = ['Southern autumn', 'Southern winter', 'Southern spring', 'Southern summer'];
  return names[Math.floor((((ls % 360) + 360) % 360) / 90) % 4];
}

/** Daylight-only timeline. `legHours[i]` is the moving time from stop i to stop i+1. */
export function scheduleTrip(legHours: number[], names: string[], stays: number[], mode: ModeSpec, lat: number, lonE: number, t0: number): Schedule {
  const sunUp = (t: number) => sunPosition(t, lat, lonE).el >= MIN_SUN_EL;
  const dl = daylight(localSol(t0, lonE), lat, lonE);
  let t = t0;
  let sol = localSol(t, lonE);
  let usedThisSol = 0;
  let wait = 0;
  let nights = 0;
  let truncated = false;
  let wasUp = sunUp(t);
  const nightPlaces: string[] = [];
  const nightAt: { leg: number; frac: number }[] = [];
  let pos = { leg: 0, frac: 0 };
  const segments: Schedule['segments'] = [];
  const mark = (kind: 'move' | 'stay' | 'wait', a: number, b: number) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === kind && Math.abs(last.t1 - a) < 1e-9) last.t1 = b;
    else segments.push({ kind, t0: a, t1: b });
  };
  const stops: StopTime[] = [];
  const limit = t0 + MAX_SOLS;

  const tick = (moving: boolean, where: string) => {
    t += STEP_H / 24;
    const s = localSol(t, lonE);
    if (s !== sol) { sol = s; usedThisSol = 0; }
    const up = sunUp(t);
    if (wasUp && !up && moving) { nights++; nightPlaces.push(where); nightAt.push({ ...pos }); }
    wasUp = up;
  };

  const stay = (i: number) => {
    const h = Math.max(0, stays[i] ?? 0);
    const arriveSol = localSol(t, lonE), arriveLmst = lmst(t, lonE);
    // A stay is time at a stop: it passes whatever the light, nights during it count as nights out after the start.
    for (let k = 0; k < h / STEP_H && t < limit; k++) mark('stay', t, t + STEP_H / 24), tick(i > 0 && i < names.length - 1, names[i]);
    stops.push({ name: names[i], arriveSol: arriveSol - localSol(t0, lonE), arriveLmst, leaveSol: localSol(t, lonE) - localSol(t0, lonE), leaveLmst: lmst(t, lonE), stayH: h });
  };

  stay(0);
  let arrived = t;
  for (let i = 0; i < legHours.length; i++) {
    let need = legHours[i];
    pos = { leg: i, frac: 0 };
    while (need > 1e-9) {
      if (t > limit) { truncated = true; break; }
      if (sunUp(t) && usedThisSol < mode.hoursPerSol) {
        const dt = Math.min(STEP_H, need);
        need -= dt;
        usedThisSol += dt;
        mark('move', t, t + STEP_H / 24);
      } else {
        wait += STEP_H;
        mark('wait', t, t + STEP_H / 24);
      }
      pos = { leg: i, frac: legHours[i] > 0 ? 1 - need / legHours[i] : 1 };
      tick(true, need > 1e-9 ? `between ${names[i]} and ${names[i + 1]}` : names[i + 1]);
    }
    if (truncated) break;
    arrived = t;
    stay(i + 1);
  }
  const ls = orbit(t0).ls;
  return {
    startMsd: t0, startLs: ls, startSeason: hemisphereSeason(ls, lat),
    elapsedSols: arrived - t0,
    nightsOut: nights, stayHours: stays.reduce((a, b) => a + Math.max(0, b ?? 0), 0), waitHours: wait,
    daylightHours: dl.rise != null && dl.set != null ? (dl.set - dl.rise + 24) % 24 : sunUp(t0) ? 24 : 0,
    sunrise: dl.rise, sunset: dl.set, dustSeason: inDustSeason(ls), stops, nightPlaces: [...new Set(nightPlaces)], nightAt, segments, truncated,
  };
}

export interface StartSuggestion { lmst: number; nightsOut: number; elapsedSols: number }

/** Best start hour on the same sol: fewest nights out, then shortest trip. Only for trips of a few sols. */
export function bestStartHour(legHours: number[], names: string[], stays: number[], mode: ModeSpec, lat: number, lonE: number, t0: number): StartSuggestion | null {
  const totalH = legHours.reduce((a, b) => a + b, 0) + stays.reduce((a, b) => a + (b ?? 0), 0);
  if (totalH / mode.hoursPerSol > 15) return null;
  const sol = localSol(t0, lonE);
  const dl = daylight(sol, lat, lonE);
  if (dl.rise == null) return null;
  let best: StartSuggestion | null = null;
  for (let h = Math.ceil(dl.rise * 2) / 2; h <= 14; h += 0.5) {
    const s = scheduleTrip(legHours, names, stays, mode, lat, lonE, msdAt(sol, h, lonE));
    if (!best || s.nightsOut < best.nightsOut || (s.nightsOut === best.nightsOut && s.elapsedSols < best.elapsedSols - 0.01)) {
      best = { lmst: h, nightsOut: s.nightsOut, elapsedSols: s.elapsedSols };
    }
  }
  return best;
}

export interface SeasonWindow { from: Date; to: Date; lsFrom: number; lsTo: number; season: string; daylightHours: number; noonSunEl: number }

/** Over the next Mars year from `fromMsd`: the stretch outside dust storm season with the most daylight at the site,
 *  long enough for a trip of `needSols`. Sampled every 4 sols. */
export interface SeasonSample { msd: number; ls: number; day: number; noon: number; ok: boolean }

/** Daylight hours and noon sun height at the site over the next Mars year, every `step` sols. */
export function seasonCurve(lat: number, lonE: number, fromMsd: number, step = 4): SeasonSample[] {
  const samples: SeasonSample[] = [];
  for (let d = 0; d < MARS_YEAR_SOLS; d += step) {
    const sol = localSol(fromMsd, lonE) + d;
    const noonMsd = msdAt(sol, 12, lonE);
    const ls = orbit(noonMsd).ls;
    // Day length from the sun's declination (faster than stepping through the sol).
    const dec = sunPosition(noonMsd, lat, lonE).dec;
    const x = -Math.tan((lat * Math.PI) / 180) * Math.tan((dec * Math.PI) / 180);
    const day = x <= -1 ? 24.66 : x >= 1 ? 0 : (2 * Math.acos(x) * 24.66) / (2 * Math.PI);
    samples.push({ msd: noonMsd, ls, day, noon: 90 - Math.abs(lat - dec), ok: !inDustSeason(ls) && day > 6 });
  }
  return samples;
}

export function bestSeason(lat: number, lonE: number, fromMsd: number, needSols: number): SeasonWindow | null {
  const step = 4;
  const samples = seasonCurve(lat, lonE, fromMsd, step);
  const win = Math.max(1, Math.ceil(Math.max(needSols, 1) / step));
  let best: { i: number; score: number } | null = null;
  for (let i = 0; i + win <= samples.length; i++) {
    const part = samples.slice(i, i + win);
    if (!part.every((s) => s.ok)) continue;
    const score = part.reduce((a, s) => a + s.day, 0) / win;
    if (!best || score > best.score + 0.05) best = { i, score };
  }
  if (!best) return null;
  const a = samples[best.i], b = samples[best.i + win - 1];
  const part = samples.slice(best.i, best.i + win);
  return {
    from: dateFromMsd(a.msd), to: dateFromMsd(b.msd + step), lsFrom: a.ls, lsTo: orbit(b.msd + step).ls,
    season: hemisphereSeason((a.ls + (((b.ls - a.ls) + 360) % 360) / 2) % 360, lat),
    daylightHours: part.reduce((s, p) => s + p.day, 0) / part.length,
    noonSunEl: part.reduce((s, p) => s + p.noon, 0) / part.length,
  };
}

export { formatHour };
