import { LayerPanel } from '../../layers/LayerPanel';
import { MissionsPanel } from '../../layers/MissionsPanel';
import type { LayerSystem } from '../../layers/useLayerSystem';

export interface LayerSettings {
  imagery: 'viking' | 'ctx';
  hillshade: boolean;
  labels: boolean;
  /** Viking colour tint over CTX, 0..1 */
  tint: number;
}

export type PanelTab = 'layers' | 'missions' | 'trips' | null;

interface Props {
  settings: LayerSettings;
  onChange: (s: LayerSettings) => void;
  sys: LayerSystem;
  tab: PanelTab;
  setTab: (t: PanelTab) => void;
  onFly: (lon: number, lat: number) => void;
  /** Content of the "Trips" tab (trip planner, saved trips, past missions). */
  trips?: React.ReactNode;
}

/** Top-right: "Layers" (registry groups + base map) and "Missions" (data catalogue) panels. */
export function LayerSwitcher({ settings, onChange, sys, tab, setTab, onFly, trips }: Props) {
  const set = <K extends keyof LayerSettings>(k: K, v: LayerSettings[K]) => onChange({ ...settings, [k]: v });
  const btn = (t: Exclude<PanelTab, null>, label: string) => (
    <button
      className={`rounded-md px-3 py-2 text-sm shadow-lg backdrop-blur ${tab === t ? 'bg-dust text-white' : 'bg-stone-900/85 text-stone-100 hover:bg-stone-800'}`}
      aria-expanded={tab === t}
      onClick={() => setTab(tab === t ? null : t)}
    >
      {label}
    </button>
  );

  return (
    <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2 max-sm:top-auto max-sm:bottom-12 max-sm:right-16">
      <div className="flex gap-2">{trips && btn('trips', 'Trips')}{btn('missions', 'Missions')}{btn('layers', 'Layers')}</div>
      {tab && (
        <div className="max-h-[75vh] w-80 space-y-3 overflow-y-auto rounded-lg bg-stone-900/90 p-4 text-sm text-stone-200 shadow-xl backdrop-blur max-sm:absolute max-sm:bottom-12 max-sm:right-0">
          {tab === 'trips' && trips}
          {tab === 'missions' && (
            <>
              <p className="text-xs text-stone-400">Spacecraft whose data is public. Click one to see what it measured, which layers it feeds and where its data lives.</p>
              <MissionsPanel sys={sys} onFly={onFly} onShowLayers={() => setTab('layers')} />
            </>
          )}
          {tab === 'layers' && (
            <>
              {sys.selectedMission && (
                <p className="rounded bg-amber-500/15 p-2 text-xs text-amber-100">
                  Highlighted: layers fed by {sys.missions.find((m) => m.id === sys.selectedMission)?.name}.{' '}
                  <button className="underline" onClick={() => sys.setSelectedMission(null)}>Clear</button>
                </p>
              )}
              <LayerPanel sys={sys} onOpenMission={(id) => { sys.setSelectedMission(id); setTab('missions'); }} />
              <fieldset className="border-t border-stone-700 pt-3">
                <legend className="mb-1 text-xs uppercase tracking-wider text-stone-400">Base map</legend>
                {(
                  [
                    ['viking', 'Viking colour (232 m/px)'],
                    ['ctx', 'Detail: CTX 5 m + HiRISE 25 cm (regions)'],
                  ] as const
                ).map(([v, label]) => (
                  <label key={v} className="flex items-center gap-2 py-0.5">
                    <input type="radio" name="imagery" checked={settings.imagery === v} onChange={() => set('imagery', v)} className="accent-dust" />
                    {label}
                  </label>
                ))}
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={settings.hillshade} onChange={(e) => set('hillshade', e.target.checked)} className="accent-dust" />
                  Relief shading
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={settings.labels} onChange={(e) => set('labels', e.target.checked)} className="accent-dust" />
                  Place names
                </label>
                <label className="block">
                  <span className="flex justify-between text-xs text-stone-400">
                    Colour tint on detail imagery <span>{Math.round(settings.tint * 100)}%</span>
                  </span>
                  <input type="range" min={0} max={1} step={0.05} value={settings.tint} onChange={(e) => set('tint', Number(e.target.value))} className="w-full accent-dust" />
                </label>
              </fieldset>
            </>
          )}
        </div>
      )}
    </div>
  );
}
