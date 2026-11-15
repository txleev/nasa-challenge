import { useEffect, useState } from 'react';
import { extent, fillTemplate, fmtTick, linePath, niceTicks, panelsFor, scale, type ChartRecord, type Panel } from './chart';
import { resolveUrl, type ChartSpec, type RegistryLayer } from './registry';

const cache = new Map<string, Promise<Record<string, ChartRecord>>>();
const load = (url: string) => {
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); }));
  return cache.get(url)!;
};

// Orange / blue: distinguishable with the common colour-vision deficiencies.
const COLORS = ['#fdae61', '#74add1', '#d9f0a3'];
const W = 290, H = 150, M = { l: 46, r: 10, t: 8, b: 28 };

function PanelSvg({ p, spec, rec }: { p: Panel; spec: ChartSpec; rec: ChartRecord }) {
  const axis = rec[spec.axis.key] ?? [];
  const vals = p.series.map((s) => rec[s.key] ?? []);
  const profile = spec.type === 'profile';
  const [aLo, aHi] = extent([axis]);
  const [vLo, vHi] = extent(vals, p.log);
  // profile: x = value, y = axis (up); timeseries: x = axis, y = value (up)
  const xr: [number, number] = profile ? [vLo, vHi] : [aLo, aHi];
  const yr: [number, number] = profile ? [aLo, aHi] : [vLo, vHi];
  const logX = profile && p.log, logY = !profile && p.log;
  const sx = scale(xr[0], xr[1], M.l, W - M.r, logX);
  const sy = scale(yr[0], yr[1], H - M.b, M.t, logY);
  const ticks = ([lo, hi]: [number, number], log: boolean) => {
    const t = niceTicks(lo, hi, 4, log).filter((v) => v >= lo - Math.abs(lo) * 1e-3 && v <= hi + Math.abs(hi) * 1e-3);
    return t.length >= 2 ? t : [lo, hi];
  };
  const xt = ticks(xr, logX), yt = ticks(yr, logY);
  const clampX = (v: number) => Math.min(Math.max(v, M.l), W - M.r), clampY = (v: number) => Math.min(Math.max(v, M.t), H - M.b);
  const xUnit = profile ? p.unit : spec.axis.unit, yUnit = profile ? spec.axis.unit : p.unit;

  return (
    <figure className="mt-2">
      <figcaption className="flex flex-wrap items-baseline gap-x-3 text-[11px] text-stone-300">
        <span className="font-medium text-stone-100">{p.title} ({p.unit})</span>
        {p.series.length > 1 && p.series.map((s, i) => (
          <span key={s.key} className="flex items-center gap-1"><i className="inline-block h-0.5 w-3" style={{ background: COLORS[i] }} />{s.label}</span>
        ))}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
        aria-label={`${p.title} against ${spec.axis.label.toLowerCase()}`}>
        <rect x={M.l} y={M.t} width={W - M.l - M.r} height={H - M.t - M.b} fill="rgba(255,255,255,0.03)" />
        {xt.map((v) => (
          <g key={`x${v}`}>
            <line x1={clampX(sx(v))} x2={clampX(sx(v))} y1={M.t} y2={H - M.b} stroke="rgba(255,255,255,0.08)" />
            <text x={clampX(sx(v))} y={H - M.b + 11} fontSize="9" fill="#a8a29e" textAnchor="middle">{fmtTick(v)}</text>
          </g>
        ))}
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={M.l} x2={W - M.r} y1={clampY(sy(v))} y2={clampY(sy(v))} stroke="rgba(255,255,255,0.08)" />
            <text x={M.l - 4} y={clampY(sy(v)) + 3} fontSize="9" fill="#a8a29e" textAnchor="end">{fmtTick(v)}</text>
          </g>
        ))}
        <text x={(M.l + W - M.r) / 2} y={H - 3} fontSize="9" fill="#d6d3d1" textAnchor="middle">
          {profile ? p.title : spec.axis.label} ({xUnit})
        </text>
        <text x={10} y={(M.t + H - M.b) / 2} fontSize="9" fill="#d6d3d1" textAnchor="middle"
          transform={`rotate(-90 10 ${(M.t + H - M.b) / 2})`}>{profile ? spec.axis.label : p.title} ({yUnit})</text>
        {p.series.map((s, i) => {
          const v = rec[s.key] ?? [];
          const d = profile ? linePath(v, axis, sx, sy, logX, false) : linePath(axis, v, sx, sy, false, logY);
          return <path key={s.key} d={d} fill="none" stroke={COLORS[i]} strokeWidth={1.6} strokeLinejoin="round" />;
        })}
      </svg>
    </figure>
  );
}

/** Floating chart for a clicked point of a layer with `chart` in layers.json (profile or time series). */
export function FeatureChart({ layer, props, onClose }: { layer: RegistryLayer; props: Record<string, unknown>; onClose: () => void }) {
  const spec = layer.chart!;
  const id = String(props.id ?? '');
  const [rec, setRec] = useState<ChartRecord | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    setRec(undefined);
    load(resolveUrl(spec.url)).then((all) => live && setRec(all[id] ?? null)).catch((e) => {
      console.warn('[chart]', e);
      if (live) setRec(null);
    });
    return () => void (live = false);
  }, [spec.url, id]);

  const panels = rec ? panelsFor(spec, rec) : [];
  return (
    <section className="pointer-events-auto absolute bottom-12 right-3 z-20 max-h-[70vh] w-[min(330px,calc(100vw-24px))] overflow-y-auto rounded-lg bg-stone-900/95 p-3 shadow-xl backdrop-blur"
      aria-label={`${String(props.name ?? layer.title)} chart`}>
      <button className="absolute right-2 top-1 text-lg text-stone-400 hover:text-stone-100" aria-label="Close chart" onClick={onClose}>×</button>
      <h3 className="pr-5 text-sm font-semibold text-stone-100">{String(props.name ?? layer.title)}</h3>
      <p className="text-[11px] text-stone-400">{fillTemplate(spec.subtitle, props)}</p>
      {rec === undefined && <p className="mt-2 text-xs text-stone-400">Loading…</p>}
      {rec === null && <p className="mt-2 text-xs text-amber-300">No data stored for this point.</p>}
      {rec && panels.length === 0 && <p className="mt-2 text-xs text-stone-400">This point has no valid values.</p>}
      {rec && panels.map((p) => <PanelSvg key={p.title} p={p} spec={spec} rec={rec} />)}
      <p className="mt-2 text-[10px] leading-snug text-stone-500">
        Source: {layer.attribution}. Confidence: {layer.confidence ?? '—'}{layer.confidence_reason ? ` (${layer.confidence_reason})` : ''}
      </p>
    </section>
  );
}
