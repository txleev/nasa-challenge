import { useEffect, useRef } from 'react';
import { AGENCY_FLAG, TYPE_ICON, type Mission } from './registry';
import type { LayerSystem } from './useLayerSystem';

const period = (m: Mission) => `${m.dataStart.slice(0, 4)}–${m.dataEnd ? m.dataEnd.slice(0, 4) : 'now'}`;

/** Every mission with public data: agency, type, data period, instruments, archive links. Click = highlight the
 *  layers it feeds (in the Layers panel) and, for landers/rovers, fly to the landing site. */
export function MissionsPanel({ sys, onFly, onShowLayers }: {
  sys: LayerSystem; onFly: (lon: number, lat: number) => void; onShowLayers: () => void;
}) {
  const selRef = useRef<HTMLLIElement>(null);
  useEffect(() => selRef.current?.scrollIntoView({ block: 'nearest' }), [sys.selectedMission]);
  const feeds = (id: string) => sys.layers.filter((l) => l.missions.includes(id));

  return (
    <ul className="space-y-1">
      {sys.missions.map((m) => {
        const sel = sys.selectedMission === m.id;
        const fed = feeds(m.id);
        return (
          <li key={m.id} ref={sel ? selRef : undefined} className={`rounded p-2 ${sel ? 'bg-amber-500/15 ring-1 ring-amber-400/60' : 'hover:bg-stone-800/70'}`}>
            <button className="w-full text-left" aria-expanded={sel} onClick={() => {
              sys.setSelectedMission(sel ? null : m.id);
              const site = m.landingSites?.[0];
              if (!sel && site) onFly(site.lon, site.lat);
            }}>
              <span className="mr-1" aria-hidden>{TYPE_ICON[m.type] ?? '•'}</span>
              <span className="font-semibold text-stone-100">{m.name}</span>
              <span className="ml-1 text-stone-400" title={m.agency}>{AGENCY_FLAG[m.agency] ?? ''} {m.agency}</span>
              <span className="block text-[11px] text-stone-400">{m.type} · data {period(m)}{fed.length ? ` · feeds ${fed.length} layer${fed.length > 1 ? 's' : ''}` : ''}</span>
            </button>
            {sel && (
              <div className="mt-1 space-y-1 text-xs text-stone-300">
                {m.statusNote && <p className="text-amber-200/80">{m.statusNote}</p>}
                <p><span className="text-stone-400">Instruments:</span> {m.instruments.join(', ')}</p>
                <p><span className="text-stone-400">Gives the map:</span> {m.mapUses.join('; ')}</p>
                {fed.length > 0 && (
                  <p><span className="text-stone-400">Layers here:</span> {fed.map((l) => l.title).join(', ')}{' '}
                    <button className="text-amber-300 underline" onClick={onShowLayers}>show in Layers</button></p>
                )}
                {m.landingSites?.map((s) => (
                  <p key={s.name}>
                    <button className="text-amber-300 underline" onClick={() => onFly(s.lon, s.lat)}>{s.name}</button>{' '}
                    <span className="text-stone-400">{s.lat.toFixed(2)}°, {s.lon.toFixed(2)}°E · {s.date}{s.verified ? '' : ' · coordinates not yet hand-checked'}</span>
                  </p>
                ))}
                <ul className="list-inside list-disc">
                  {m.archives.map((a) => <li key={a.url}><a className="text-amber-300 underline" href={a.url} target="_blank" rel="noreferrer">{a.name}</a></li>)}
                </ul>
                <p className="text-[10px] text-stone-500">{m.licenceNote}</p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
