import { useEffect, useState } from 'react';
import { normalizeLon } from '../map/mars';
import type { TripPoint } from './types';

/** Number box that applies its value on Enter or when it loses focus (not on every key), within [min, max]. */
function NumField({ value, onCommit, min, max, step, label, width = 'w-20', unit }: {
  value: number; onCommit: (v: number) => void; min: number; max: number; step: number; label: string; width?: string; unit?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const n = Number(text.replace(',', '.'));
  const bad = text.trim() === '' || !Number.isFinite(n) || n < min || n > max;
  const commit = () => { if (!bad && n !== value) onCommit(n); else if (bad) setText(String(value)); };
  return (
    <label className="flex items-center gap-0.5">
      <span className="sr-only">{label}</span>
      <input inputMode="decimal" value={text} step={step} aria-label={label} aria-invalid={bad} title={`${label} (${min} to ${max})`}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        className={`${width} rounded bg-stone-800 px-1 py-0.5 text-stone-100 ${bad ? 'ring-1 ring-amber-400' : ''}`} />
      {unit && <span className="text-stone-400">{unit}</span>}
    </label>
  );
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** Waypoints as typed coordinates: latitude (°N, negative = south) and longitude (°E, 0–360 or −180–180).
 *  Edit, remove, add by coordinates. Used in the 2D planner and the 3D trip view. */
export function WaypointEditor({ points, onChange, elevations, showStay = true }: {
  points: TripPoint[];
  onChange: (pts: TripPoint[]) => void;
  elevations?: (number | null)[];
  showStay?: boolean;
}) {
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const set = (i: number, patch: Partial<TripPoint>) => onChange(points.map((w, k) => (k === i ? { ...w, ...patch } : w)));
  const nLat = Number(lat.replace(',', '.')), nLon = Number(lon.replace(',', '.'));
  const okNew = lat.trim() !== '' && lon.trim() !== '' && Number.isFinite(nLat) && Number.isFinite(nLon) && Math.abs(nLat) <= 90 && nLon >= -180 && nLon <= 360;
  const add = () => {
    if (!okNew) return;
    onChange([...points, { lat: round(nLat), lon: round(normalizeLon(nLon)) }]);
    setLat(''); setLon('');
  };

  return (
    <div className="space-y-1 text-xs">
      {points.length > 0 && (
        <div className="grid grid-cols-[1.25rem_1fr_auto_auto] items-center gap-x-1.5 px-1 text-[10px] text-stone-400">
          <span /><span>Name</span><span className="w-[4.75rem]">Lat °N</span><span className="w-[4.75rem]">Lon °E</span>
        </div>
      )}
      <ol className="space-y-1">
        {points.map((w, i) => (
          <li key={i} className="space-y-1 rounded bg-stone-800/60 px-1 py-1">
            <div className="grid grid-cols-[1.25rem_1fr_auto_auto] items-center gap-x-1.5">
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ff8a3d] px-1 text-[10px] font-bold text-[#1b1411]">{i === 0 ? 'S' : i}</span>
              <input value={w.name ?? ''} placeholder={i === 0 ? 'Start' : `Stop ${i}`} aria-label={`Name of waypoint ${i + 1}`}
                onChange={(e) => set(i, { name: e.target.value.slice(0, 60) || undefined })}
                className="min-w-0 rounded bg-stone-800 px-1 py-0.5 text-stone-100" />
              <NumField label={`Latitude of waypoint ${i + 1}`} value={round(w.lat)} min={-90} max={90} step={0.001} width="w-[4.75rem]" onCommit={(v) => set(i, { lat: v })} />
              <NumField label={`Longitude of waypoint ${i + 1}`} value={round(w.lon)} min={-180} max={360} step={0.001} width="w-[4.75rem]" onCommit={(v) => set(i, { lon: normalizeLon(v) })} />
            </div>
            <div className="flex items-center gap-2 pl-6 text-[11px] text-stone-400">
              {elevations?.[i] != null && <span>{Math.round(elevations[i]!).toLocaleString()} m</span>}
              {showStay && i > 0 && (
                <span className="flex items-center gap-1" title="Time gap at this stop before moving on (work, rest)">stay
                  <NumField label={`Stay at waypoint ${i + 1}, hours`} value={w.stayHours ?? 0} min={0} max={240} step={0.5} width="w-12" unit="h" onCommit={(v) => set(i, { stayHours: v })} />
                </span>
              )}
              <span className="ml-auto flex gap-1">
                <button aria-label={`Move waypoint ${i + 1} up`} disabled={i === 0} className="px-1 hover:text-stone-100 disabled:opacity-30"
                  onClick={() => { const p = [...points]; [p[i - 1], p[i]] = [p[i], p[i - 1]]; onChange(p); }}>↑</button>
                <button aria-label={`Move waypoint ${i + 1} down`} disabled={i === points.length - 1} className="px-1 hover:text-stone-100 disabled:opacity-30"
                  onClick={() => { const p = [...points]; [p[i + 1], p[i]] = [p[i], p[i + 1]]; onChange(p); }}>↓</button>
                <button aria-label={`Remove waypoint ${i + 1}`} className="px-1 hover:text-stone-100" onClick={() => onChange(points.filter((_, k) => k !== i))}>×</button>
              </span>
            </div>
          </li>
        ))}
      </ol>
      <form className="flex items-center gap-1.5 rounded border border-dashed border-stone-600 p-1" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <span className="text-[11px] text-stone-400">Add</span>
        <input value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" placeholder="lat °N" aria-label="New waypoint latitude, degrees north (negative = south)"
          className="w-[4.75rem] rounded bg-stone-800 px-1 py-0.5 text-stone-100" />
        <input value={lon} onChange={(e) => setLon(e.target.value)} inputMode="decimal" placeholder="lon °E" aria-label="New waypoint longitude, degrees east"
          className="w-[4.75rem] rounded bg-stone-800 px-1 py-0.5 text-stone-100" />
        <button type="submit" disabled={!okNew} className="rounded bg-stone-700 px-2 py-0.5 font-semibold text-stone-50 hover:bg-stone-600 disabled:opacity-40">Add point</button>
      </form>
      <p className="text-[10px] text-stone-500">Planetocentric degrees (IAU 2015): latitude −90 to 90, longitude east 0–360 (or −180 to 180). Press Enter to apply.</p>
    </div>
  );
}
