import { describe, expect, it } from 'vitest';
import { MODES } from '../trips/modes';
import { localSol, msdAt, msdFromDate, daylight } from './lib/marsTime';
import { bestSeason, bestStartHour, hemisphereSeason, inDustSeason, scheduleTrip } from './schedule';

const lat = 18.4, lon = 77.5; // Jezero
const sol = localSol(msdFromDate(new Date('2027-03-01T12:00:00Z')), lon);
const names = ['Start', 'A', 'B'];

describe('schedule', () => {
  it('a short morning walk ends before dark', () => {
    const s = scheduleTrip([1.2, 1.3], names, [0, 1, 0], MODES.foot, lat, lon, msdAt(sol, 8, lon));
    expect(s.nightsOut).toBe(0);
    expect(s.stops).toHaveLength(3);
    expect(s.elapsedSols).toBeGreaterThan(3.4 / 24.66);
  });
  it('a late start spends a night out, and the best start avoids it', () => {
    const set = daylight(sol, lat, lon).set!;
    const s = scheduleTrip([2, 2], names, [0, 0, 0], MODES.foot, lat, lon, msdAt(sol, set - 1.5, lon));
    expect(s.nightsOut).toBeGreaterThanOrEqual(1);
    const best = bestStartHour([2, 2], names, [0, 0, 0], MODES.foot, lat, lon, msdAt(sol, set - 1.5, lon));
    expect(best?.nightsOut).toBe(0);
  });
  it('per-sol travel budget forces extra sols', () => {
    const s = scheduleTrip([20], ['Start', 'End'], [0, 0], MODES.rover, lat, lon, msdAt(sol, 8, lon));
    expect(s.nightsOut).toBeGreaterThanOrEqual(1);
    expect(s.elapsedSols).toBeGreaterThan(1);
  });
  it('season helpers', () => {
    expect(inDustSeason(250)).toBe(true);
    expect(inDustSeason(90)).toBe(false);
    expect(hemisphereSeason(10, -40)).toBe('Southern autumn');
    const w = bestSeason(lat, lon, msdAt(sol, 12, lon), 5)!;
    expect(inDustSeason(w.lsFrom)).toBe(false);
    expect(w.daylightHours).toBeGreaterThan(10);
  });
});
