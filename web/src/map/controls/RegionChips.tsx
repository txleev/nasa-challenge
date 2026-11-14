import type { Region } from '../config';

export function RegionChips({ regions, onSelect }: { regions: Region[]; onSelect: (id: string) => void }) {
  return (
    <div className="pointer-events-auto flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      {regions.map((r) => (
        <button
          key={r.id}
          onClick={() => onSelect(r.id)}
          title={r.imageryUrl ? `${r.name}: 5 m CTX imagery` : `${r.name}: global imagery only`}
          className="shrink-0 rounded-full bg-stone-900/85 px-3 py-1.5 text-xs text-stone-100 shadow ring-1 ring-stone-700 backdrop-blur hover:ring-dust"
        >
          {r.imageryUrl && <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-dust align-middle" />}
          {r.name}
        </button>
      ))}
    </div>
  );
}
