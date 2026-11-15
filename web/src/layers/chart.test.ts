import { describe, expect, it } from 'vitest';
import { extent, fillTemplate, linePath, niceTicks, panelsFor, scale } from './chart';
import type { ChartSpec } from './registry';

const spec: ChartSpec = {
  url: 'x.json', type: 'timeseries', axis: { key: 'sol', label: 'Sol', unit: 'sol' },
  series: [
    { key: 'tmax', label: 'High', unit: '°C', panel: 'Air temperature' },
    { key: 'tmin', label: 'Low', unit: '°C', panel: 'Air temperature' },
    { key: 'p', label: 'Pressure', unit: 'Pa' },
    { key: 'wind', label: 'Wind', unit: 'm/s' },
  ],
};

describe('chart helpers', () => {
  it('groups series into panels and drops empty ones', () => {
    const p = panelsFor(spec, { sol: [1, 2], tmax: [-5, -3], tmin: [-80, null], p: [700, 710], wind: [null, null] });
    expect(p.map((x) => x.title)).toEqual(['Air temperature', 'Pressure']);
    expect(p[0].series.map((s) => s.key)).toEqual(['tmax', 'tmin']);
  });

  it('extent ignores gaps and non-positive values on log axes', () => {
    expect(extent([[3, null, -1, 7]])).toEqual([-1, 7]);
    expect(extent([[0, 1e5, 1e9, null]], true)).toEqual([1e5, 1e9]);
    expect(extent([[null]])).toEqual([0, 1]);
    expect(extent([[5, 5]])).toEqual([4, 6]);
  });

  it('nice ticks are round and cover the range', () => {
    expect(niceTicks(0, 100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(143, 212, 4)).toEqual([160, 180, 200]);
    expect(niceTicks(2e5, 3e9, 4, true)).toEqual([1e5, 1e7, 1e9]);
  });

  it('scales linear and log', () => {
    expect(scale(0, 10, 0, 100)(5)).toBe(50);
    expect(scale(10, 1000, 0, 100, true)(100)).toBeCloseTo(50);
    expect(scale(0, 10, 100, 0)(10)).toBe(0); // inverted y axis
  });

  it('line path breaks at gaps', () => {
    const id = (v: number) => v;
    expect(linePath([0, 1, 2, 3], [0, null, 2, 3], id, id)).toBe('M0.0,0.0M2.0,2.0L3.0,3.0');
    expect(linePath([1, 0, 10], [1, 2, 3], id, id, true)).toBe('M1.0,1.0M10.0,3.0');
  });

  it('fills subtitle templates', () => {
    expect(fillTemplate('{date} Ls {ls}° {nope}', { date: '2018-07-01', ls: 193.2 })).toBe('2018-07-01 Ls 193.2° ?');
    expect(fillTemplate(undefined, {})).toBe('');
  });
});
