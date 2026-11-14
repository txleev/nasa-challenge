import { useMemo, useState } from 'react';
import Fuse from 'fuse.js';

export type PlaceFeature = GeoJSON.Feature<
  GeoJSON.Point,
  { name: string; type: string; diameter_km: number; link?: string; mz: number }
>;

interface Props {
  places: PlaceFeature[];
  onSelect: (f: PlaceFeature) => void;
}

/** Client-side fuzzy search over the IAU nomenclature. */
export function SearchBox({ places, onSelect }: Props) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const fuse = useMemo(
    () => new Fuse(places, { keys: ['properties.name'], threshold: 0.3, ignoreLocation: true }),
    [places],
  );
  const results = useMemo(() => {
    if (q.trim().length < 2) return [];
    // Exact name first, then prefix matches, then fuzzy score; bigger features win ties.
    const needle = q.trim().toLowerCase();
    const rank = (n: string) => (n.toLowerCase() === needle ? 0 : n.toLowerCase().startsWith(needle) ? 1 : 2);
    return fuse
      .search(q, { limit: 30 })
      .sort(
        (a, b) =>
          rank(a.item.properties.name) - rank(b.item.properties.name) ||
          (a.score ?? 0) - (b.score ?? 0) ||
          b.item.properties.diameter_km - a.item.properties.diameter_km,
      )
      .slice(0, 8)
      .map((r) => r.item);
  }, [fuse, q]);

  const choose = (f: PlaceFeature) => {
    onSelect(f);
    setQ(f.properties.name);
    setActive(-1);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  return (
    <div className="pointer-events-auto relative">
      <input
        type="search"
        value={q}
        placeholder="Search craters, valleys, mountains…"
        aria-label="Search Mars place names"
        className="w-full rounded-full bg-stone-900/90 px-4 py-2.5 text-sm text-stone-100 shadow-lg outline-none ring-1 ring-stone-700 backdrop-blur placeholder:text-stone-500 focus:ring-dust"
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          else if (e.key === 'Enter' && results[Math.max(active, 0)]) choose(results[Math.max(active, 0)]);
          else if (e.key === 'Escape') setQ('');
          e.stopPropagation(); // keep arrows/+/- from moving the map
        }}
      />
      {results.length > 0 && active >= 0 && (
        <ul className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg bg-stone-900/95 text-sm shadow-xl ring-1 ring-stone-700" role="listbox">
          {results.map((f, i) => (
            <li key={`${f.properties.name}-${i}`} role="option" aria-selected={i === active}>
              <button
                className={`flex w-full justify-between gap-2 px-4 py-2 text-left hover:bg-stone-800 ${i === active ? 'bg-stone-800' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(f)}
              >
                <span className="truncate text-stone-100">{f.properties.name}</span>
                <span className="shrink-0 text-xs text-stone-400">
                  {f.properties.type.split(',')[0]}
                  {f.properties.diameter_km > 0 && ` · ${Math.round(f.properties.diameter_km)} km`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
