import { useState } from 'react';
import { formatLat } from '../map/mars';
import { MODES, type TravelMode } from './modes';
import { fmtHours, fmtKm, fmtM, fmtSols, Profile } from './format';
import type { Trip } from './types';
import type { TripPlanner } from './useTripPlanner';
import { WaypointEditor } from './WaypointEditor';

const btn = 'rounded-md bg-stone-700 px-2.5 py-1.5 text-xs text-stone-100 hover:bg-stone-600 disabled:opacity-40';
const primary = 'rounded-md bg-dust px-3 py-2 text-sm font-semibold text-white hover:bg-[#d4541c] disabled:opacity-40';

/** "Trips" tab: plan a trip with waypoints, reopen saved ones, or look at past missions. Any of them opens in 3D. */
export function TripPanel({ p, onOpen3d, initial = 'plan' }: { p: TripPlanner; onOpen3d: (t: Trip) => void; initial?: 'plan' | 'past' }) {
  const [tab, setTab] = useState<'plan' | 'saved' | 'past'>(initial);
  const { trip, stats } = p;
  const mode = MODES[trip.mode];
  const tabBtn = (t: typeof tab, label: string) => (
    <button role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
      className={`flex-1 rounded px-2 py-1 text-xs ${tab === t ? 'bg-stone-900 font-semibold text-stone-100 shadow-sm' : 'text-stone-300 hover:bg-stone-800'}`}>{label}</button>
  );
  const row = (t: Trip, extra?: React.ReactNode) => (
    <li key={t.id} className={`rounded p-2 ${trip.id === t.id ? 'bg-amber-500/15 ring-1 ring-amber-400/60' : 'bg-stone-800/60'}`}>
      <button className="w-full text-left" onClick={() => { p.open(t); setTab('plan'); }}>
        <span className="font-semibold text-stone-100">{t.name}</span>
        <span className="block text-[11px] text-stone-400">{t.subtitle ?? `${MODES[t.mode].label} · ${t.waypoints.length} waypoint${t.waypoints.length === 1 ? '' : 's'}`}</span>
      </button>
      <div className="mt-1 flex gap-2">
        <button className={btn} onClick={() => onOpen3d(t)}>Open in 3D</button>
        {extra}
      </div>
    </li>
  );

  return (
    <div className="space-y-3">
      <div role="tablist" className="flex gap-1 rounded-md bg-stone-950/50 p-1">
        {tabBtn('plan', p.editable ? 'Plan' : 'Selected')}{tabBtn('saved', `Saved (${p.saved.length})`)}{tabBtn('past', 'Past missions')}
      </div>

      {tab === 'plan' && (
        <>
          {p.editable ? (
            <>
              <p className="text-xs text-stone-400">Set a start and the stops of a surface trip. Then open it in 3D to see the real landscape and a route that avoids steep ground.</p>
              <input value={trip.name} onChange={(e) => p.setName(e.target.value)} placeholder="Trip name" aria-label="Trip name"
                className="w-full rounded bg-stone-800 px-2 py-1.5 text-sm text-stone-100 placeholder:text-stone-500" />
              <label className="block text-xs text-stone-400">How it is travelled
                <select value={trip.mode} onChange={(e) => p.setMode(e.target.value as TravelMode)} className="mt-0.5 w-full rounded bg-stone-800 px-2 py-1.5 text-sm text-stone-100">
                  {(Object.keys(MODES) as TravelMode[]).map((m) => <option key={m} value={m}>{MODES[m].label}</option>)}
                </select>
                <span className="mt-0.5 block text-[11px]">{mode.assumption}</span>
              </label>
              <div className="flex flex-wrap gap-2">
                <button className={p.adding ? primary : btn} aria-pressed={p.adding} onClick={() => p.setAdding(!p.adding)}>
                  {p.adding ? 'Click the map to add points…' : 'Add waypoints'}
                </button>
                <button className={btn} disabled={!trip.waypoints.length} onClick={p.undo}>Undo</button>
                <button className={btn} disabled={!trip.waypoints.length && !trip.name} onClick={p.reset}>New trip</button>
              </div>
            </>
          ) : (
            <div>
              <p className="text-[11px] uppercase tracking-wider text-dust-light">Past mission</p>
              <p className="font-semibold text-stone-100">{trip.name}</p>
              <p className="text-xs text-stone-400">{trip.subtitle}</p>
              {trip.source && <a className="text-xs text-amber-300 underline" href={trip.source.url} target="_blank" rel="noreferrer">{trip.source.title}</a>}
              <button className={`${btn} mt-2 block`} onClick={p.reset}>Plan a new trip instead</button>
            </div>
          )}

          {p.editable ? (
            <WaypointEditor points={trip.waypoints} onChange={p.setWaypoints} elevations={stats?.waypointElev} />
          ) : trip.waypoints.length > 0 && (
            <ol className="space-y-1 text-xs">
              {trip.waypoints.map((w, i) => (
                <li key={i} className="flex items-center gap-2 rounded bg-stone-800/60 px-2 py-1">
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ff8a3d] px-1 text-[10px] font-bold text-[#1b1411]">{i === 0 ? 'S' : i}</span>
                  <span className="flex-1">{w.name ? `${w.name} · ` : ''}{formatLat(w.lat)}, {w.lon.toFixed(3)}°E
                    {stats?.waypointElev[i] != null && <span className="text-stone-400"> · {fmtM(stats.waypointElev[i]!)}</span>}</span>
                </li>
              ))}
            </ol>
          )}

          {stats && (
            <>
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded bg-stone-800/70 p-2"><dt className="text-stone-400">Distance</dt><dd className="text-base font-semibold text-stone-50">{fmtKm(stats.km)}</dd></div>
                <div className="rounded bg-stone-800/70 p-2"><dt className="text-stone-400">Time on the move</dt><dd className="text-base font-semibold text-stone-50">{fmtHours(stats.hours)}</dd><dd className="text-[10px] text-stone-400">{fmtSols(stats.sols)}</dd></div>
                <div className="rounded bg-stone-800/70 p-2"><dt className="text-stone-400">Climb</dt><dd className="text-base font-semibold text-stone-50">{fmtM(stats.climbM)}</dd></div>
                <div className="rounded bg-stone-800/70 p-2"><dt className="text-stone-400">Descent</dt><dd className="text-base font-semibold text-stone-50">{fmtM(stats.descentM)}</dd></div>
              </dl>
              <Profile samples={stats.profile} />
              <p className="text-[11px] leading-snug text-stone-400">
                Quick estimate: {trip.path ? 'the real path' : 'straight lines between waypoints'} on the Mars sphere, flat-ground speed, heights from the map's elevation tiles (HRSC–MOLA, HRSC, HiRISE).
                Confidence: Low. The 3D view routes around steep ground and gives better numbers.
              </p>
            </>
          )}

          {p.editable && trip.waypoints.length > 0 && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="text-stone-400">Start date (Earth, UTC)
                <input type="date" value={trip.start?.date ?? new Date().toISOString().slice(0, 10)}
                  onChange={(e) => e.target.value && p.setStart({ date: e.target.value, lmst: trip.start?.lmst ?? 8 })}
                  className="mt-0.5 w-full rounded bg-stone-800 px-2 py-1 text-stone-100" />
              </label>
              <label className="text-stone-400" title="Local mean solar time at the start: 12:00 is noon">Start time (local Mars)
                <input type="time" step={1800} value={`${String(Math.floor(trip.start?.lmst ?? 8)).padStart(2, '0')}:${String(Math.round(((trip.start?.lmst ?? 8) % 1) * 60)).padStart(2, '0')}`}
                  onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) p.setStart({ date: trip.start?.date ?? new Date().toISOString().slice(0, 10), lmst: h + (m || 0) / 60 }); }}
                  className="mt-0.5 w-full rounded bg-stone-800 px-2 py-1 text-stone-100" />
              </label>
              <p className="col-span-2 text-[10px] text-stone-400">The 3D view plans travel in daylight only and suggests a better start time and season.</p>
            </div>
          )}

          {p.editable && (
            <textarea value={trip.notes ?? ''} onChange={(e) => p.setNotes(e.target.value)} placeholder="Notes (goal of the trip, what to check)" rows={2} aria-label="Trip notes"
              className="w-full rounded bg-stone-800 px-2 py-1.5 text-xs text-stone-100 placeholder:text-stone-500" />
          )}
          <div className="flex gap-2">
            <button className={primary} disabled={!trip.waypoints.length} onClick={() => onOpen3d(trip)}>Open in 3D</button>
            {p.editable && <button className={btn} disabled={!trip.waypoints.length} onClick={p.save}>{trip.savedAt ? 'Saved ✓' : 'Save trip'}</button>}
          </div>
        </>
      )}

      {tab === 'saved' && (
        p.saved.length ? <ul className="space-y-1">{p.saved.map((t) => row(t, <button className={btn} onClick={() => p.remove(t.id)}>Delete</button>))}</ul>
          : <p className="text-xs text-stone-400">No saved trips yet. Trips are kept in this browser only.</p>
      )}

      {tab === 'past' && (
        <>
          <p className="text-xs text-stone-400">Real missions, shown the same way as a planned trip. Click one to see it on the map, or open its landscape in 3D.</p>
          {p.past.length ? <ul className="space-y-1">{p.past.map((t) => row(t))}</ul> : <p className="text-xs text-stone-400">Loading…</p>}
        </>
      )}
    </div>
  );
}
