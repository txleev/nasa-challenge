import { useState } from 'react';
import { MARS_EXAGGERATION } from '../mars';

export interface LayerSettings {
  imagery: 'viking' | 'ctx';
  hillshade: boolean;
  labels: boolean;
  /** Viking colour tint over CTX, 0..1 */
  tint: number;
  /** Terrain exaggeration; MARS_EXAGGERATION (≈1.878) = true proportions */
  exaggeration: number;
}

interface Props {
  settings: LayerSettings;
  onChange: (s: LayerSettings) => void;
  mobile: boolean;
}

export function LayerSwitcher({ settings, onChange, mobile }: Props) {
  const [open, setOpen] = useState(false);
  const set = <K extends keyof LayerSettings>(k: K, v: LayerSettings[K]) => onChange({ ...settings, [k]: v });
  const trueScale = settings.exaggeration / MARS_EXAGGERATION;

  return (
    <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2 max-sm:top-auto max-sm:bottom-12 max-sm:right-16">
      <button
        className="rounded-md bg-stone-900/85 px-3 py-2 text-sm text-stone-100 shadow-lg backdrop-blur hover:bg-stone-800"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Layers
      </button>
      {open && (
        <div className="w-64 space-y-3 rounded-lg bg-stone-900/90 p-4 text-sm text-stone-200 shadow-xl backdrop-blur max-sm:absolute max-sm:bottom-12 max-sm:right-0">
          <fieldset>
            <legend className="mb-1 text-xs uppercase tracking-wider text-stone-400">Imagery</legend>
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
          </fieldset>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.hillshade} onChange={(e) => set('hillshade', e.target.checked)} className="accent-dust" />
            Hillshade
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
          {!mobile && (
            <details className="border-t border-stone-700 pt-2">
              <summary className="cursor-pointer text-xs uppercase tracking-wider text-stone-400">Debug</summary>
              <label className="mt-2 block">
                <span className="flex justify-between text-xs text-stone-400">
                  Terrain exaggeration <span>{trueScale.toFixed(2)}× true</span>
                </span>
                <input
                  type="range" min={1} max={3} step={0.05} value={trueScale}
                  onChange={(e) => set('exaggeration', Number(e.target.value) * MARS_EXAGGERATION)}
                  className="w-full accent-dust"
                />
              </label>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
