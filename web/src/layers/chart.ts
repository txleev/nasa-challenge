// Pure helpers for the click-a-point charts (profiles: value vs altitude; time series: value vs sol). No deps.
import type { ChartSeries, ChartSpec } from './registry';

export type ChartRecord = Record<string, (number | null)[]>;

export interface Panel { title: string; unit: string; log: boolean; series: ChartSeries[] }

/** Series sharing `panel` are drawn together; series with no data in this record are dropped. */
export function panelsFor(spec: ChartSpec, rec: ChartRecord): Panel[] {
  const out: Panel[] = [];
  for (const s of spec.series) {
    if (!rec[s.key]?.some((v) => v != null && Number.isFinite(v) && (s.scale !== 'log' || v > 0))) continue;
    const title = s.panel ?? s.label;
    const p = out.find((x) => x.title === title);
    if (p) p.series.push(s);
    else out.push({ title, unit: s.unit, log: s.scale === 'log', series: [s] });
  }
  return out;
}

/** [min, max] of the finite values (positive only on a log axis); pads a flat range. */
export function extent(arrays: (number | null)[][], log = false): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const a of arrays) for (const v of a) {
    if (v == null || !Number.isFinite(v) || (log && v <= 0)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return [0, 1];
  if (lo === hi) return log ? [lo / 10, hi * 10] : [lo - 1, hi + 1];
  return [lo, hi];
}

/** Round tick values covering [lo, hi]; on a log axis, powers of ten. */
export function niceTicks(lo: number, hi: number, n = 4, log = false): number[] {
  if (log) {
    const a = Math.floor(Math.log10(lo)), b = Math.ceil(Math.log10(hi));
    const step = Math.max(1, Math.ceil((b - a) / n));
    const t: number[] = [];
    for (let e = a; e <= b; e += step) t.push(10 ** e);
    return t;
  }
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const t: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) t.push(Number(v.toPrecision(12)));
  return t;
}

/** Linear or log mapping of [lo, hi] onto [a, b] pixels. */
export function scale(lo: number, hi: number, a: number, b: number, log = false) {
  const f = log ? Math.log10 : (x: number) => x;
  const l = f(lo), h = f(hi);
  return (v: number) => a + ((f(v) - l) / (h - l || 1)) * (b - a);
}

/** SVG path through the points, breaking the line at gaps (null / non-finite / non-positive on log). */
export function linePath(xs: (number | null)[], ys: (number | null)[], sx: (v: number) => number, sy: (v: number) => number,
  logX = false, logY = false): string {
  let d = '', pen = false;
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    const x = xs[i], y = ys[i];
    const ok = x != null && y != null && Number.isFinite(x) && Number.isFinite(y) && (!logX || x > 0) && (!logY || y > 0);
    if (!ok) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${sx(x!).toFixed(1)},${sy(y!).toFixed(1)}`;
    pen = true;
  }
  return d;
}

export function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e5 || a < 1e-2)) return v.toExponential(0).replace('e+', 'e');
  return a < 1 ? v.toPrecision(2) : String(Math.round(v * 100) / 100);
}

/** "{date} Ls {ls}°" + properties -> text; missing keys become "?". */
export function fillTemplate(t: string | undefined, props: Record<string, unknown>): string {
  return (t ?? '').replace(/\{(\w+)\}/g, (_, k) => (props[k] == null ? '?' : String(props[k])));
}
