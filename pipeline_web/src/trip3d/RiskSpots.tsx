import type { RiskMap, RiskSpot } from './riskMap';

const LEVEL_STYLE: Record<RiskSpot['level'], string> = {
  High: 'bg-[#d7301f] text-white rounded',
  Medium: 'bg-[#f4b400] text-[#1b1411] rounded',
  Info: 'bg-[#3b6fd8] text-white rounded-full',
};
const LEVEL_TEXT: Record<RiskSpot['level'], string> = { High: 'High risk', Medium: 'Medium risk', Info: 'Good to know' };
const RANK = { High: 0, Medium: 1, Info: 2 } as const;

export function SpotPin({ s }: { s: RiskSpot }) {
  return <span className={`inline-grid h-5 min-w-5 place-items-center px-1 text-[10px] font-bold ${LEVEL_STYLE[s.level]}`} aria-hidden="true">{s.label}</span>;
}

/** List of the places on the route where each risk is. Clicking one flies the 3D view there.
 *  Compact (panel): the three most serious places, the rest in a drop-down. */
export function RiskSpotList({ map, selected, onSelect, compact }: { map: RiskMap | null; selected: string | null; onSelect: (id: string) => void; compact?: boolean }) {
  if (!map || !map.spots.length) return null;
  const spots = [...map.spots].sort((a, b) => RANK[a.level] - RANK[b.level]);
  if (compact) {
    const row = (s: RiskSpot) => (
      <li key={s.id}>
        <button onClick={() => onSelect(s.id)} aria-pressed={selected === s.id}
          className={`grid w-full grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left ${selected === s.id ? 'bg-[#fbede6]' : 'bg-[#f7f4f1] hover:bg-[#efe9e3]'}`}>
          <SpotPin s={s} />
          <span className="font-semibold">{s.title}</span>
          <span className={`an-chip an-chip--${s.level}`}>{s.level === 'Info' ? 'Info' : s.level}</span>
        </button>
      </li>
    );
    const top = spots.slice(0, 3), rest = spots.slice(3);
    return (
      <div className="an-section">
        <h3 className="an-h">Where on the route <small>{spots.length} place{spots.length === 1 ? '' : 's'}, click one to fly there</small></h3>
        <ul className="an-list">{top.map(row)}</ul>
        {rest.length > 0 && (
          <details className="an-more"><summary>Show {rest.length} more place{rest.length > 1 ? 's' : ''}</summary><ul className="an-list an-more__body">{rest.map(row)}</ul></details>
        )}
      </div>
    );
  }
  return (
    <div>
      <h4 className="mb-1 text-[11px] uppercase tracking-wider text-stone-400">Where on the route</h4>
      <ul className="space-y-1">
        {spots.map((s) => (
          <li key={s.id}>
            <button onClick={() => onSelect(s.id)} aria-pressed={selected === s.id}
              className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-stone-700 ${selected === s.id ? 'bg-stone-700' : 'bg-stone-800/60'}`}>
              <SpotPin s={s} />
              <span className="flex-1 text-stone-100">{s.title}</span>
              <span className="text-[10px] text-stone-400">{LEVEL_TEXT[s.level]}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] text-stone-400">Click a place to fly there. Red line: too steep; yellow: hard going; grey: less detailed data.</p>
    </div>
  );
}

/** Detail card for the selected place, over the 3D view. */
export function SpotCard({ s, onClose, onPrev, onNext }: { s: RiskSpot; onClose: () => void; onPrev: () => void; onNext: () => void }) {
  return (
    <section className="pointer-events-auto w-[22rem] max-w-[calc(100vw-2rem)] space-y-2 rounded-lg bg-stone-900/95 p-3 text-xs text-stone-200 shadow-xl backdrop-blur" aria-live="polite" aria-label={s.title}>
      <header className="flex items-start gap-2">
        <SpotPin s={s} />
        <div className="flex-1">
          <p className="text-[10px] uppercase tracking-wider text-stone-400">{LEVEL_TEXT[s.level]}</p>
          <h3 className="text-sm font-semibold text-stone-50">{s.title}</h3>
        </div>
        <button onClick={onClose} aria-label="Close" className="px-1 text-stone-400 hover:text-stone-100">×</button>
      </header>
      <p>{s.means}</p>
      <dl className="space-y-0.5">
        {s.facts.map((f) => (
          <div key={f.label}><dt className="inline text-stone-400">{f.label}: </dt><dd className="inline font-semibold text-stone-50">{f.value}</dd> <span className="text-[10px] text-stone-500">({f.source})</span></div>
        ))}
      </dl>
      <p className="rounded bg-stone-800/70 p-1.5"><b className="text-stone-100">What to do: </b>{s.todo}</p>
      <div className="flex justify-between text-[11px]">
        <button onClick={onPrev} className="text-amber-300 underline">← Previous</button>
        <button onClick={onNext} className="text-amber-300 underline">Next →</button>
      </div>
    </section>
  );
}
