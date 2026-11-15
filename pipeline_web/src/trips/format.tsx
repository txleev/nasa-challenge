export const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 2 : km < 100 ? 1 : 0)} km`);
export function fmtHours(h: number) {
  const m = Math.round(h * 60);
  return m < 60 ? `${m} min` : h < 100 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${Math.round(h).toLocaleString()} h`;
}
export const fmtSols = (s: number) => (s < 1 ? 'under 1 sol' : `${s < 10 ? s.toFixed(1) : Math.round(s).toLocaleString()} sols`);
export const fmtM = (m: number) => `${Math.round(m).toLocaleString()} m`;

/** Elevation along the trip: distance left to right, height up. */
export function Profile({ samples }: { samples: { d: number; h: number }[] }) {
  if (samples.length < 2) return null;
  const W = 280, H = 70;
  const dMax = samples[samples.length - 1].d || 1;
  let lo = Infinity, hi = -Infinity;
  for (const s of samples) { lo = Math.min(lo, s.h); hi = Math.max(hi, s.h); }
  const span = Math.max(hi - lo, 1);
  const pts = samples.map((s) => `${((s.d / dMax) * W).toFixed(1)},${(H - 4 - ((s.h - lo) / span) * (H - 8)).toFixed(1)}`).join(' ');
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded bg-stone-950/60" role="img" aria-label={`Elevation profile: from ${fmtM(lo)} to ${fmtM(hi)} over ${fmtKm(dMax)}`}>
        <polygon points={`0,${H} ${pts} ${W},${H}`} fill="rgba(224,138,90,0.25)" />
        <polyline points={pts} fill="none" stroke="#e08a5a" strokeWidth="1.5" />
      </svg>
      <figcaption className="mt-0.5 flex justify-between text-[10px] text-stone-400">
        <span>lowest {fmtM(lo)}</span><span>{fmtKm(dMax)} along the trip</span><span>highest {fmtM(hi)}</span>
      </figcaption>
    </figure>
  );
}
