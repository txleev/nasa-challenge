import { describe, expect, it } from 'vitest';
import { localAnalysis } from './localAnalysis';

const facts = (over: { mode?: object; route?: object; cell?: number } = {}) => ({
  name: 'T', kind: 'planned' as const, notes: '', lat: 0, lon: 0, waypoint_count: 2,
  mode: { id: 'rover' as const, label: 'Pressurised rover', pace_kmh: 5, hours_per_sol: 6, max_walk_slope_deg: 15, no_go_slope_deg: 25, eva_max_hours: 8, ...over.mode },
  route: {
    distance_km: 10, surface_km: 10.2, climb_m: 100, descent_m: 50, max_slope_deg: 10, over_soft_share: 0, moving_hours: 2,
    sols: 0.3, moving_dose_usv: 50, legs: [{ from_name: 'A', to_name: 'B', km: 10, hours: 2, max_slope_deg: 10, blocked: false }], ...over.route,
  },
  data: { finest_elevation_cell_m: over.cell ?? 1, elevation_sources: ['HiRISE DTM'], imagery_sources: [], core_width_km: 20 },
});

describe('localAnalysis (mirror of rules.py)', () => {
  it('easy short rover trip on fine data is GO 100', () => {
    const a = localAnalysis(facts(), '').assessment;
    expect([a.verdict, a.score, a.confidence]).toEqual(['GO', 100, 'High']);
  });
  it('blocked leg is NO-GO and capped at 20', () => {
    const a = localAnalysis(facts({ route: { legs: [{ from_name: 'A', to_name: 'B', km: 1, hours: 1, max_slope_deg: 40, blocked: true }] } }), '').assessment;
    expect(a.verdict).toBe('NO-GO');
    expect(a.score).toBeLessThanOrEqual(20);
  });
  it('coarse data lowers confidence and adds a High unseen-hazard factor', () => {
    const a = localAnalysis(facts({ cell: 200 }), '').assessment;
    expect(a.confidence).toBe('Low');
    expect(a.factors.find((f) => f.id === 'data')?.likelihood).toBe('High');
    expect([a.verdict, a.score]).toEqual(['CAUTION', 65]);
  });
});

describe('localAnalysis schedule factors (mirror of rules.py)', () => {
  const sched = { start_ls: 40, elapsed_sols: 0.2, nights_out: 0, stay_hours: 1, wait_hours: 0, daylight_hours: 12.1, dust_season: false };
  const withS = (s: object, mode?: object) => ({ ...facts({ mode }), schedule: { ...sched, ...s } });
  it('daylight trip outside dust season stays GO 100', () => {
    const a = localAnalysis(withS({}), '').assessment;
    expect([a.verdict, a.score]).toEqual(['GO', 100]);
  });
  it('dust season costs 15', () => {
    expect(localAnalysis(withS({ start_ls: 250, dust_season: true }), '').assessment.score).toBe(85);
  });
  it('night out on foot is High', () => {
    const a = localAnalysis(withS({ nights_out: 1 }, { id: 'foot' }), '').assessment;
    expect(a.factors.find((f) => f.id === 'daylight')?.likelihood).toBe('High');
  });
});
