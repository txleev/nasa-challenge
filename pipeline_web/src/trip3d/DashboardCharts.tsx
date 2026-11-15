// Charts for the full analysis dashboard: what moved the score, the route profile (elevation, slope, cosmic ray
// dose rate) with the risk stretches, the sol-by-sol timeline, and daylight over the Mars year. Inline SVG, one
// axis per chart, hover tooltips, colour never alone (bands and series are labelled). Light and dark palettes follow the theme switch.
import { useMemo, useState, type ReactNode } from 'react';
import type { Analysis, Band } from './analysis';
import { daylight, dateFromMsd, formatHour, localSol, msdFromDate, orbit } from './lib/marsTime';
import type { RiskMap } from './riskMap';
import { DUST_SEASON, inDustSeason, type Schedule, type SeasonSample, type SeasonWindow } from './schedule';
import { useTheme } from '../theme';

// Validated with dataviz validate_palette per theme: light on #ffffff, dark on #1c1917 (blue / orange / violet).
const PALETTE = {
  light: {
    C: { move: '#2a78d6', stay: '#eb6834', wait: '#6250d6', series: '#2a78d6' },
    INK: { primary: '#2b2724', secondary: '#5e5752', muted: '#7a716a', grid: '#e6e0da', surface: '#ffffff' },
    NIGHT: '#ebe5df', DAYLIGHT: '#fbe3b8', HOVER: '#f3efeb',
  },
  dark: {
    C: { move: '#3987e5', stay: '#d95926', wait: '#9085e9', series: '#3987e5' },
    INK: { primary: '#f5f5f4', secondary: '#a8a29e', muted: '#78716c', grid: '#44403c', surface: '#1c1917' },
    NIGHT: '#0c0a09', DAYLIGHT: '#57534e', HOVER: '#292524',
  },
};
/** Colours for the current theme (call inside a component so a theme switch re-renders the chart). */
const usePalette = () => PALETTE[useTheme()];
// Status palette (reserved for risk, always with a written label).
const S = { critical: '#d03b3b', warning: '#fab219', good: '#0ca30c', neutral: '#8a8a85' };
const BAND_COLOR: Record<Band, string> = { High: S.critical, Medium: S.warning, Low: S.good };

const W = 720;
const PAD = { l: 52, r: 16, t: 14, b: 26 };
/** Local mean solar time runs 0–24 "Mars hours" per sol. */
const SOL_H = 24;

function niceTicks(lo: number, hi: number, n = 4): number[] {
  const span = hi - lo || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

function Card({ title, means, children, source }: { title: string; means: string; children: ReactNode; source: string }) {
  return (
    <figure className="space-y-2 rounded-lg border border-stone-700 bg-stone-900/80 p-4">
      <figcaption>
        <h3 className="text-sm font-semibold text-stone-50">{title}</h3>
        <p className="text-xs text-stone-400">{means}</p>
      </figcaption>
      {children}
      <p className="text-[10px] text-stone-500">{source}</p>
    </figure>
  );
}

function Tip({ x, children, w = W }: { x: number | null; children: ReactNode; w?: number }) {
  if (x == null) return null;
  const left = `${(x / w) * 100}%`;
  return (
    <div className="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-stone-600 bg-stone-950/95 px-2 py-1 text-[11px] text-stone-100 shadow-lg" style={{ left: `clamp(80px, ${left}, calc(100% - 80px))` }}>
      {children}
    </div>
  );
}

function Swatch({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={line ? 'inline-block h-0.5 w-4' : 'inline-block h-2.5 w-3 rounded-sm'} style={{ background: color }} />{label}
    </span>
  );
}

/** Mouse x in viewBox units. */
const svgX = (e: React.MouseEvent<SVGSVGElement>, w = W) => {
  const r = e.currentTarget.getBoundingClientRect();
  return ((e.clientX - r.left) / r.width) * w;
};

// ---------------------------------------------------------------- 1. what moved the score

export function ScoreChart({ a }: { a: Analysis['assessment'] }) {
  const { INK, HOVER } = usePalette();
  const [hover, setHover] = useState<string | null>(null);
  const pen = { High: 35, Medium: 15, Low: 0 } as const;
  const rows = [...a.factors].sort((x, y) => pen[y.likelihood] - pen[x.likelihood]);
  const W = 460, rowH = 30, h = rows.length * rowH + 30, x0 = 150, max = 40;
  const sx = (v: number) => x0 + (v / max) * (W - x0 - 90);
  const total = rows.reduce((s, f) => s + pen[f.likelihood], 0);
  const hf = rows.find((f) => f.id === hover);
  return (
    <Card title="What moved the score" means={`Each risk at Medium takes 15 points off 100, at High 35. Here: 100 − ${total}${a.score !== Math.max(0, 100 - total) ? ` (capped at ${a.score}: a leg has no way through)` : ''} = ${a.score}.`}
      source="Fixed planning rules (pipeline/analysis/rules.py), not AI.">
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${h}`} className="w-full" role="img" aria-label={`Score breakdown: ${rows.map((f) => `${f.title} ${f.likelihood}, minus ${pen[f.likelihood]}`).join('; ')}`}>
          {[0, 15, 35].map((v) => (
            <g key={v}>
              <line x1={sx(v)} x2={sx(v)} y1={4} y2={h - 22} stroke={INK.grid} strokeDasharray={v ? '2 3' : undefined} />
              <text x={sx(v)} y={h - 8} fill={INK.muted} fontSize={11} textAnchor="middle">−{v}</text>
            </g>
          ))}
          {rows.map((f, i) => {
            const y = 6 + i * rowH, p = pen[f.likelihood];
            return (
              <g key={f.id} onMouseEnter={() => setHover(f.id)} onMouseLeave={() => setHover(null)}>
                <rect x={0} y={y - 3} width={W} height={rowH} fill={hover === f.id ? HOVER : 'transparent'} />
                <text x={x0 - 10} y={y + 14} fill={INK.primary} fontSize={12} textAnchor="end">{f.title}</text>
                {p > 0
                  ? <rect x={sx(0)} y={y + 3} width={sx(p) - sx(0)} height={16} rx={4} fill={BAND_COLOR[f.likelihood]} />
                  : <circle cx={sx(0) + 4} cy={y + 11} r={4} fill={BAND_COLOR.Low} />}
                <text x={(p > 0 ? sx(p) : sx(0) + 8) + 8} y={y + 15} fill={INK.secondary} fontSize={12}>{f.likelihood} · −{p}</text>
              </g>
            );
          })}
        </svg>
        {hf && <p className="absolute inset-x-0 -bottom-1 rounded bg-stone-950/95 px-2 py-1 text-[11px] text-stone-200">{hf.rule}</p>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- 2. route profile (three panels, shared x)

type Lim = { soft: number; nogo: number };

export function ProfileCharts({ risk, lim }: { risk: RiskMap; lim: Lim }) {
  const { C, INK } = usePalette();
  const [hx, setHx] = useState<number | null>(null);
  const pts = useMemo(() => {
    const s = risk.samples;
    const every = Math.max(1, Math.ceil(s.length / 500));
    return s.filter((_, i) => i % every === 0 || i === s.length - 1);
  }, [risk]);
  if (pts.length < 2) return null;
  const dMax = pts[pts.length - 1].d || 1;
  const sx = (d: number) => PAD.l + (d / dMax) * (W - PAD.l - PAD.r);
  const at = hx == null ? null : pts.reduce((a, p) => (Math.abs(sx(p.d) - hx) < Math.abs(sx(a.d) - hx) ? p : a));
  const xTicks = niceTicks(0, dMax, 6);
  const fmtD = (d: number) => (dMax < 2 ? `${Math.round(d * 1000)} m` : `${d.toFixed(dMax < 10 ? 1 : 0)} km`);

  const panel = (key: string, label: string, val: (p: (typeof pts)[number]) => number, unit: string, h: number, refs: { v: number; color: string; text: string }[] = [], showStops = false) => {
    const vs = pts.map(val);
    let lo = Math.min(...vs, ...refs.map((r) => r.v)), hi = Math.max(...vs, ...refs.map((r) => r.v));
    if (key !== 'h') lo = 0;
    const padV = (hi - lo) * 0.08 || 1;
    lo -= key === 'h' ? padV : 0; hi += padV;
    const sy = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (h - PAD.t - PAD.b);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.d).toFixed(1)},${sy(val(p)).toFixed(1)}`).join('');
    const yT = niceTicks(lo, hi, 3);
    return (
      <div className="relative">
        <p className="text-[11px] text-stone-400">{label} ({unit})</p>
        <svg viewBox={`0 0 ${W} ${h}`} className="w-full" onMouseMove={(e) => setHx(svgX(e))} onMouseLeave={() => setHx(null)} role="img" aria-label={`${label} along the route`}>
          {risk.bands.map((b, i) => (
            <rect key={i} x={sx(b.d0)} y={PAD.t} width={Math.max(1.5, sx(b.d1) - sx(b.d0))} height={h - PAD.t - PAD.b}
              fill={b.kind === 'nogo' ? S.critical : b.kind === 'hard' ? S.warning : S.neutral} opacity={b.kind === 'coarse' ? 0.12 : 0.22} />
          ))}
          {yT.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} stroke={INK.grid} strokeWidth={0.5} />
              <text x={PAD.l - 6} y={sy(v) + 4} fill={INK.muted} fontSize={10} textAnchor="end">{Math.round(v).toLocaleString()}</text>
            </g>
          ))}
          {refs.map((r) => (
            <g key={r.text}>
              <line x1={PAD.l} x2={W - PAD.r} y1={sy(r.v)} y2={sy(r.v)} stroke={r.color} strokeWidth={1} strokeDasharray="5 4" />
              <text x={W - PAD.r - 2} y={sy(r.v) - 4} fill={INK.secondary} fontSize={10} textAnchor="end">{r.text}</text>
            </g>
          ))}
          {showStops && risk.stopD.map((d, i) => (
            <g key={i}>
              <line x1={sx(d)} x2={sx(d)} y1={PAD.t} y2={h - PAD.b} stroke={INK.secondary} strokeWidth={1} strokeDasharray="1 3" />
              <text x={sx(d)} y={PAD.t - 3} fill={INK.secondary} fontSize={10} textAnchor="middle">{i === 0 ? 'S' : i}</text>
            </g>
          ))}
          <path d={line} fill="none" stroke={C.series} strokeWidth={2} strokeLinejoin="round" />
          {showStops && risk.spots.filter((s) => s.d != null && s.level !== 'Info').map((s) => {
            const p = pts.reduce((a, q) => (Math.abs(q.d - s.d!) < Math.abs(a.d - s.d!) ? q : a));
            return (
              <g key={s.id}>
                <circle cx={sx(p.d)} cy={sy(val(p))} r={5} fill={s.level === 'High' ? S.critical : S.warning} stroke={INK.surface} strokeWidth={2} />
              </g>
            );
          })}
          {xTicks.map((d) => <text key={d} x={sx(d)} y={h - 8} fill={INK.muted} fontSize={10} textAnchor="middle">{fmtD(d)}</text>)}
          {at && (
            <g>
              <line x1={sx(at.d)} x2={sx(at.d)} y1={PAD.t} y2={h - PAD.b} stroke={INK.primary} strokeWidth={1} />
              <circle cx={sx(at.d)} cy={sy(val(at))} r={4} fill={C.series} stroke={INK.surface} strokeWidth={2} />
            </g>
          )}
        </svg>
        {at && (
          <Tip x={sx(at.d)}>
            <b>{fmtD(at.d)}</b> along · {Math.round(at.h).toLocaleString()} m · slope {at.slope.toFixed(0)}° · {at.dose.toFixed(1)} µSv/h
          </Tip>
        )}
      </div>
    );
  };

  return (
    <Card title="Along the route" means="Height, steepness and cosmic ray dose rate from start to end, on the same distance scale. Shaded: where the ground is too steep (red), hard going (yellow) or the data is less detailed (grey). Dots: risk spots; dotted lines: stops."
      source="Elevation model (HiRISE / HRSC / MOLA, finest available) · dose: Curiosity RAD baseline × open sky (Hassler et al. 2014, unverified). Confidence: as the elevation data.">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-stone-300">
        <Swatch color={S.critical} label={`too steep (over ${lim.nogo}°)`} />
        <Swatch color={S.warning} label={`hard going (over ${lim.soft}°)`} />
        <Swatch color={S.neutral} label="less detailed data" />
      </div>
      {panel('h', 'Elevation', (p) => p.h, 'm', 150, [], true)}
      {panel('s', 'Slope', (p) => p.slope, '°', 110, [
        { v: lim.soft, color: S.warning, text: `comfortable limit ${lim.soft}°` },
        { v: lim.nogo, color: S.critical, text: `no-go ${lim.nogo}°` },
      ])}
      {panel('dose', 'Cosmic ray dose rate', (p) => p.dose, 'µSv/h', 100)}
    </Card>
  );
}

// ---------------------------------------------------------------- 3. sol-by-sol timeline

export function TimelineChart({ sched, lat, lonE }: { sched: Schedule; lat: number; lonE: number }) {
  const { C, INK, NIGHT, DAYLIGHT } = usePalette();
  const [hover, setHover] = useState<{ x: number; text: string } | null>(null);
  const sol0 = localSol(sched.startMsd, lonE);
  const lastT = sched.segments.at(-1)?.t1 ?? sched.startMsd;
  const nSols = Math.min(12, localSol(lastT, lonE) - sol0 + 1);
  const W = 460, rowH = 24, top = 8, h = top + nSols * rowH + 24;
  const sx = (hour: number) => 46 + (hour / SOL_H) * (W - 46 - PAD.r);
  const pieces: { row: number; h0: number; h1: number; kind: 'move' | 'stay' | 'wait' }[] = [];
  for (let row = 0; row < nSols; row++) {
    // One local sol in MSD: [start, start + 1); LMST hour = share of the sol × 24.
    const r0 = sol0 + row - lonE / 360, r1 = r0 + 1;
    for (const s of sched.segments) {
      const a = Math.max(s.t0, r0), b = Math.min(s.t1, r1);
      if (b - a > 1e-6) pieces.push({ row, h0: (a - r0) * 24, h1: (b - r0) * 24, kind: s.kind });
    }
  }
  const days = Array.from({ length: nSols }, (_, i) => daylight(sol0 + i, lat, lonE));
  const label = { move: 'Moving', stay: 'Stay at a stop', wait: 'Waiting: night, or the sol\'s travel hours used' };
  const total = { move: 0, stay: 0, wait: 0 };
  for (const p of pieces) total[p.kind] += p.h1 - p.h0;
  return (
    <Card title="Day by day" means={`Each row is one sol (Mars day) in local time. Pale band: daylight. ${sched.nightsOut} night${sched.nightsOut === 1 ? '' : 's'} out before the last stop.`}
      source="Daylight-only schedule: travel with the sun above 5°, up to the mode's hours per sol. Sun position: NASA GISS Mars24. Confidence: Medium.">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-stone-300">
        <Swatch color={C.move} label={`moving (${total.move.toFixed(1)} h)`} />
        <Swatch color={C.stay} label={`stays (${total.stay.toFixed(1)} h)`} />
        <Swatch color={C.wait} label={`waiting: night or travel hours used (${total.wait.toFixed(1)} h)`} />
        <Swatch color={DAYLIGHT} label="daylight" />
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${h}`} className="w-full" role="img" aria-label="Timeline of the trip by sol" onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => {
            const y = top + i * rowH;
            const rise = d.rise ?? 0, set = d.set ?? 0;
            return (
              <g key={i}>
                <rect x={sx(0)} y={y} width={sx(SOL_H) - sx(0)} height={rowH - 6} rx={3} fill={NIGHT} />
                {d.rise != null && d.set != null && <rect x={sx(rise)} y={y} width={sx(set) - sx(rise)} height={rowH - 6} rx={3} fill={DAYLIGHT} />}
                <text x={PAD.l - 6} y={y + 14} fill={INK.secondary} fontSize={11} textAnchor="end">Sol {i + 1}</text>
              </g>
            );
          })}
          {pieces.map((p, i) => {
            const y = top + p.row * rowH + 4;
            const x = sx(p.h0), w = Math.max(1.5, sx(p.h1) - sx(p.h0) - 2);
            return (
              <rect key={i} x={x + 1} y={y} width={w} height={rowH - 14} rx={4} fill={C[p.kind]}
                onMouseEnter={() => setHover({ x: x + w / 2, text: `Sol ${p.row + 1}: ${label[p.kind]}, ${formatHour(p.h0)}–${formatHour(Math.min(p.h1, 23.99))} (${(p.h1 - p.h0).toFixed(1)} h)` })} />
            );
          })}
          {sched.stops.slice(1).map((s, i) => s.arriveSol < nSols && (
            <g key={i}>
              <line x1={sx(s.arriveLmst)} x2={sx(s.arriveLmst)} y1={top + s.arriveSol * rowH - 2} y2={top + s.arriveSol * rowH + rowH - 4} stroke={INK.primary} strokeWidth={1.5} />
              <text x={sx(s.arriveLmst) + 3} y={top + s.arriveSol * rowH + 6} fill={INK.primary} fontSize={9}>{i + 1}</text>
            </g>
          ))}
          {[0, 6, 12, 18, 24].map((v) => <text key={v} x={sx(v)} y={h - 6} fill={INK.muted} fontSize={10} textAnchor="middle">{String(v).padStart(2, '0')}:00</text>)}
        </svg>
        {hover && <Tip x={hover.x} w={W}>{hover.text}</Tip>}
      </div>
      {localSol(lastT, lonE) - sol0 + 1 > nSols && <p className="text-[11px] text-stone-400">First {nSols} sols shown of {(localSol(lastT, lonE) - sol0 + 1)}.</p>}
      <details className="text-[11px] text-stone-400">
        <summary className="cursor-pointer">Show as table</summary>
        <table className="mt-1 w-full text-left">
          <thead><tr><th>Stop</th><th>Arrive</th><th>Leave</th><th>Stay</th></tr></thead>
          <tbody>{sched.stops.map((s, i) => (
            <tr key={i} className="text-stone-200"><td>{s.name}</td><td>sol {s.arriveSol + 1}, {formatHour(s.arriveLmst)}</td><td>sol {s.leaveSol + 1}, {formatHour(s.leaveLmst)}</td><td>{s.stayH} h</td></tr>
          ))}</tbody>
        </table>
      </details>
    </Card>
  );
}

// ---------------------------------------------------------------- 4. daylight over the Mars year

export function SeasonChart({ curve, best, startMsd }: { curve: SeasonSample[]; best: SeasonWindow | null; startMsd: number }) {
  const { C, INK } = usePalette();
  const [hx, setHx] = useState<number | null>(null);
  if (curve.length < 2) return null;
  const h = 170, m0 = curve[0].msd, m1 = curve[curve.length - 1].msd;
  const sx = (m: number) => PAD.l + ((m - m0) / (m1 - m0)) * (W - PAD.l - PAD.r);
  const hi = Math.max(14, ...curve.map((c) => c.day)) + 0.5, lo = Math.max(0, Math.min(...curve.map((c) => c.day)) - 1);
  const sy = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (h - PAD.t - PAD.b);
  const line = curve.map((c, i) => `${i ? 'L' : 'M'}${sx(c.msd).toFixed(1)},${sy(c.day).toFixed(1)}`).join('');
  // Dust season spans as runs of samples.
  const dust: [number, number][] = [];
  curve.forEach((c, i) => {
    const on = inDustSeason(c.ls);
    if (on && (i === 0 || !inDustSeason(curve[i - 1].ls))) dust.push([c.msd, c.msd]);
    if (on) dust[dust.length - 1][1] = c.msd;
  });
  const bestM = best ? [msdFromDate(best.from), msdFromDate(best.to)] : null;
  const at = hx == null ? null : curve.reduce((a, c) => (Math.abs(sx(c.msd) - hx) < Math.abs(sx(a.msd) - hx) ? c : a));
  const months = niceTicks(0, m1 - m0, 6).map((d) => m0 + d);
  const fmt = (m: number) => dateFromMsd(m).toISOString().slice(0, 7);
  return (
    <Card title="Best time of year at this site" means="Hours of daylight each sol over the next Mars year (about 1.9 Earth years). More daylight means more solar power, warmer days and a longer working day."
      source={`Sun position: NASA GISS Mars24. Dust storm season Ls ${DUST_SEASON[0]}–${DUST_SEASON[1]}° (Kass et al. 2016; Zurek & Martin 1993, unverified). No weather forecast exists for Mars. Confidence: Low.`}>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-stone-300">
        <Swatch color={C.series} label="daylight (h)" line />
        <Swatch color={S.warning} label="dust storm season" />
        {best && <Swatch color={S.good} label="suggested window" />}
        <Swatch color={INK.primary} label="planned start" line />
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${h}`} className="w-full" onMouseMove={(e) => setHx(svgX(e))} onMouseLeave={() => setHx(null)} role="img" aria-label="Daylight hours over the next Mars year">
          {dust.map(([a, b], i) => <rect key={i} x={sx(a)} y={PAD.t} width={sx(b) - sx(a)} height={h - PAD.t - PAD.b} fill={S.warning} opacity={0.16} />)}
          {dust.map(([a, b], i) => <text key={`t${i}`} x={(sx(a) + sx(b)) / 2} y={PAD.t + 12} fill={INK.secondary} fontSize={10} textAnchor="middle">dust storm season</text>)}
          {bestM && <text x={(sx(bestM[0]) + sx(bestM[1])) / 2} y={PAD.t + 12} fill={INK.secondary} fontSize={10} textAnchor="middle">suggested window</text>}
          {bestM && <rect x={sx(bestM[0])} y={PAD.t} width={Math.max(3, sx(bestM[1]) - sx(bestM[0]))} height={h - PAD.t - PAD.b} fill={S.good} opacity={0.28} />}
          {niceTicks(lo, hi, 3).map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} stroke={INK.grid} strokeWidth={0.5} />
              <text x={PAD.l - 6} y={sy(v) + 4} fill={INK.muted} fontSize={10} textAnchor="end">{v} h</text>
            </g>
          ))}
          <path d={line} fill="none" stroke={C.series} strokeWidth={2} />
          {startMsd >= m0 - 2 && startMsd <= m1 && (
            <g>
              <line x1={sx(Math.max(startMsd, m0))} x2={sx(Math.max(startMsd, m0))} y1={PAD.t} y2={h - PAD.b} stroke={INK.primary} strokeWidth={2} />
              <text x={sx(Math.max(startMsd, m0)) + 4} y={h - PAD.b - 4} fill={INK.primary} fontSize={10}>start</text>
            </g>
          )}
          {months.map((m) => <text key={m} x={sx(m)} y={h - 8} fill={INK.muted} fontSize={10} textAnchor="middle">{fmt(m)}</text>)}
          {at && <line x1={sx(at.msd)} x2={sx(at.msd)} y1={PAD.t} y2={h - PAD.b} stroke={INK.secondary} strokeWidth={1} />}
          {at && <circle cx={sx(at.msd)} cy={sy(at.day)} r={4} fill={C.series} stroke={INK.surface} strokeWidth={2} />}
        </svg>
        {at && (
          <Tip x={sx(at.msd)}>
            <b>{dateFromMsd(at.msd).toISOString().slice(0, 10)}</b> · Ls {Math.round(orbit(at.msd).ls)}° · {at.day.toFixed(1)} h daylight · noon sun {Math.round(at.noon)}°{inDustSeason(at.ls) ? ' · dust storm season' : ''}
          </Tip>
        )}
      </div>
    </Card>
  );
}
