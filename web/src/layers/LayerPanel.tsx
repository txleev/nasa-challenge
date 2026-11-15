import { useState } from 'react';
import { Legend } from './Legend';
import { groupLayers, type RegistryLayer } from './registry';
import type { LayerSystem } from './useLayerSystem';

/** Registry layers grouped (Surface … Missions): toggle, opacity, legend, info popover naming missions + source. */
export function LayerPanel({ sys, onOpenMission }: { sys: LayerSystem; onOpenMission: (id: string) => void }) {
  const [info, setInfo] = useState<string | null>(null);
  const missionName = (id: string) => sys.missions.find((m) => m.id === id)?.name ?? id;
  const highlighted = (l: RegistryLayer) => sys.selectedMission != null && l.missions.includes(sys.selectedMission);
  const defaults = sys.layers.filter((l) => l.defaultVisible).length;

  return (
    <div className="space-y-3">
      {groupLayers(sys.layers).map(([group, ls]) => (
        <fieldset key={group}>
          <legend className="mb-1 text-xs uppercase tracking-wider text-stone-400">{group}</legend>
          {ls.map((l) => {
            const on = sys.active.has(l.id);
            return (
              <div key={l.id} className={`rounded px-1 py-0.5 ${highlighted(l) ? 'bg-amber-500/20 ring-1 ring-amber-400/60' : ''}`}>
                <div className="flex items-start gap-2">
                  <input id={`lyr-${l.id}`} type="checkbox" checked={on} onChange={() => sys.toggle(l.id)} className="mt-1 accent-dust" />
                  <label htmlFor={`lyr-${l.id}`} className="flex-1 cursor-pointer leading-tight">
                    {l.title}
                    {l.confidence && <span className="block text-[11px] text-stone-400">Confidence {l.confidence}{l.site ? ' · site detail' : ''}</span>}
                  </label>
                  <button className="px-1 text-stone-400 hover:text-stone-100" aria-label={`About ${l.title}`} aria-expanded={info === l.id}
                    onClick={() => setInfo(info === l.id ? null : l.id)}>ⓘ</button>
                </div>
                {info === l.id && (
                  <div className="ml-6 mt-1 space-y-1 rounded bg-stone-800/90 p-2 text-xs text-stone-300">
                    <p>{l.info}</p>
                    {l.confidence_reason && <p className="text-stone-400">Confidence {l.confidence}: {l.confidence_reason}</p>}
                    <p className="text-stone-400">
                      Data sources:{' '}
                      {l.missions.map((m, i) => (
                        <span key={m}>{i > 0 && ', '}<button className="text-amber-300 underline" onClick={() => onOpenMission(m)}>{missionName(m)}</button></span>
                      ))}
                    </p>
                    <p className="text-[10px] text-stone-500">{l.attribution}</p>
                  </div>
                )}
                {on && (
                  <div className="ml-6 mt-1 space-y-1">
                    <Legend l={l} compact frameLabel={sys.frameLabels[l.id]} />
                    <label className="flex items-center gap-2 text-[10px] text-stone-400">
                      Opacity
                      <input type="range" min={0.1} max={1} step={0.05} value={sys.opacity[l.id] ?? l.opacity}
                        onChange={(e) => sys.setOpacity((o) => ({ ...o, [l.id]: Number(e.target.value) }))} className="flex-1 accent-dust" />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      {defaults > 5 && <p className="text-[10px] text-red-300">Registry has {defaults} default-on layers (max 5).</p>}
    </div>
  );
}
