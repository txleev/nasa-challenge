import { describe, expect, it } from 'vitest';
import { MODES } from '../trips/modes';
import type { Grid, Site } from './lib/terrain';
import { buildRiskMap } from './riskMap';
import type { TripRoute } from './tripRoute';

// 10 x 10 km flat site with a 35° band at x 4–5 km and a sheltered hollow at x 8 km.
function grid(key: Grid['key'], x0: number, width: number): Grid {
  const cell = 0.05, nx = Math.round(width / cell) + 1, n = nx * nx;
  const slope = new Float32Array(n), sky = new Float32Array(n).fill(0.98), elev = new Float32Array(n);
  for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * cell;
    if (x >= 4 && x <= 5) slope[j * nx + i] = 35;
    if (Math.abs(x - 8) < 0.2) sky[j * nx + i] = 0.7;
  }
  return { key, x0, y0: x0, nx, ny: nx, cell, width, height: width, elev, slope, skyView: sky, minH: 0, maxH: 0, meanH: 0, source: 'test' } as Grid;
}
const core = grid('core', 0, 9), outer = grid('outer', -1, 12);
const site = { core, region: outer, wide: outer, outer, levels: [outer, core], baseH: 0, svMin: 0, svMax: 1, meta: { suit: MODES.foot.suit } } as unknown as Site;
const pts = [{ x: 1, y: 2 }, { x: 9.5, y: 2 }];
const route = { points: pts, legPoints: [pts], legs: [{ from: 'Start', to: 'End', km: 8.5, hours: 8, maxSlope: 35, blocked: false }], hours: 8 } as unknown as TripRoute;

describe('buildRiskMap', () => {
  const m = buildRiskMap(site, route, MODES.foot, 'foot', null);
  it('marks the no-go band where it is', () => {
    const nogo = m.stretches.filter((s) => s.kind === 'nogo');
    expect(nogo).toHaveLength(1);
    expect(nogo[0].points[0].x).toBeCloseTo(4, 1);
    expect(m.spots.find((s) => s.id === 'steep-0')?.level).toBe('High');
  });
  it('finds the most sheltered spot and the end of the EVA', () => {
    expect(m.spots.find((s) => s.id === 'rad-min')?.x).toBeCloseTo(8, 0);
    const eva = m.spots.find((s) => s.id === 'eva')!;
    expect(eva.x).toBeCloseTo(1 + 8.5 * (6 / 8), 1);
  });
  it('flags the stretch outside the detailed data', () => {
    expect(m.stretches.some((s) => s.kind === 'coarse')).toBe(true);
    expect(m.spots.some((s) => s.id === 'coarse')).toBe(true);
  });
});
