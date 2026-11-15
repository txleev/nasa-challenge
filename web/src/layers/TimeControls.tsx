import { seasonLabel } from './registry';
import type { LayerSystem } from './useLayerSystem';

const TICKS = [
  { ls: 0, label: 'N spring' }, { ls: 90, label: 'N summer' }, { ls: 180, label: 'N autumn' }, { ls: 270, label: 'N winter' },
];

/** Season (Ls) slider with play, local-time slider and altitude selector; each appears only when an active layer uses it. */
export function TimeControls({ sys }: { sys: LayerSystem }) {
  if (!sys.hasTime && sys.altitudeLevels.length < 2) return null;
  const labels = sys.activeLayers.map((l) => sys.frameLabels[l.id]).filter(Boolean);
  return (
    <div className="pointer-events-auto absolute bottom-10 left-1/2 z-10 w-[min(560px,calc(100%-32px))] -translate-x-1/2 rounded-lg bg-stone-900/90 p-3 text-xs text-stone-200 shadow-xl backdrop-blur">
      {sys.hasTime && (
        <div className="flex items-center gap-3">
          <button className="h-8 w-8 shrink-0 rounded-full bg-dust text-white hover:brightness-110" aria-label={sys.playing ? 'Pause' : 'Play through the year'}
            onClick={() => sys.setPlaying(!sys.playing)}>{sys.playing ? '❚❚' : '▶'}</button>
          <div className="flex-1">
            <div className="flex justify-between">
              <span title="Solar longitude: where Mars is on its orbit; 0° = northern spring">Season <b>Ls {Math.round(sys.ls)}°</b> · {seasonLabel(sys.ls)}</span>
              <span className="text-stone-400">{labels[0] ?? ''}</span>
            </div>
            <input type="range" min={0} max={359} step={1} value={sys.ls} aria-label="Season (solar longitude)"
              onChange={(e) => { sys.setPlaying(false); sys.setLs(Number(e.target.value)); }} className="w-full accent-dust" />
            <div className="relative h-3 text-[10px] text-stone-400">
              {TICKS.map((t) => <span key={t.ls} className="absolute" style={{ left: `${(t.ls / 360) * 100}%` }}>{t.label}</span>)}
            </div>
          </div>
        </div>
      )}
      {sys.hasLocalTime && (
        <label className="mt-2 flex items-center gap-3">
          <span className="w-28 shrink-0">Local time <b>{String(sys.lt).padStart(2, '0')}:00</b></span>
          <input type="range" min={0} max={22} step={2} value={sys.lt} aria-label="Local time of day"
            onChange={(e) => sys.setLt(Number(e.target.value))} className="flex-1 accent-dust" />
          <span className="text-stone-400">{sys.lt >= 6 && sys.lt < 18 ? 'day' : 'night'}</span>
        </label>
      )}
      {sys.altitudeLevels.length > 1 && (
        <div className="mt-2 flex items-center gap-2" role="radiogroup" aria-label="Altitude above the ground">
          <span className="w-28 shrink-0">Height above ground</span>
          {sys.altitudeLevels.map((k) => (
            <button key={k} role="radio" aria-checked={sys.altKm === k} onClick={() => sys.setAltKm(k)}
              className={`rounded px-2 py-1 ${sys.altKm === k ? 'bg-dust text-white' : 'bg-stone-800 hover:bg-stone-700'}`}>
              {k === 0 ? 'Surface' : `${k} km`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
