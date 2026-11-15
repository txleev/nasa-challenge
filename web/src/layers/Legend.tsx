import { cssGradient } from './colormaps';
import type { RegistryLayer } from './registry';

const UNIT_TIPS: Record<string, string> = {
  'mSv/day': 'Radiation dose per day, in millisieverts. A typical day on Earth is about 0.003 mSv.',
  deg: 'Degrees of tilt: 0° is level ground, 90° is a vertical wall.',
  K: 'Kelvin: subtract 273 for °C. 273 K = 0 °C.',
  Pa: 'Pascal: air pressure. Earth at sea level is about 101,000 Pa.',
  'τ': 'Optical depth: 0 is perfectly clear air; above 1 the sun is strongly dimmed.',
  'm/s': 'Metres per second: 10 m/s is 36 km/h.',
  'W/m²': 'Sunlight power per square metre reaching the ground.',
};
const unitText = (u: string) => (u === 'deg' ? '°' : u);

/** Title (units) · gradient with labelled stops · plain meaning · source · confidence (manager-ux legend pattern). */
export function Legend({ l, frameLabel, compact = false }: { l: RegistryLayer; frameLabel?: string; compact?: boolean }) {
  const { min, max, unit, colormap, labels = [] } = l.legend;
  const pos = (v: number) => (max === min ? 0 : ((v - min) / (max - min)) * 100);
  return (
    <div className="text-xs text-stone-200">
      {!compact && (
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="font-semibold text-stone-100">{l.title}</span>
          {unit && <span className="cursor-help text-stone-400 underline decoration-dotted" title={UNIT_TIPS[unit] ?? unit}>{unitText(unit)}</span>}
        </div>
      )}
      {colormap ? (
        <>
          <div className="h-2.5 rounded-sm" style={{ background: cssGradient(colormap) }} />
          <div className="relative mt-0.5 h-3 text-[10px] text-stone-300">
            <span className="absolute left-0">{min}</span>
            <span className="absolute right-0">{max}{unit ? ` ${unitText(unit)}` : ''}</span>
          </div>
          {labels.length > 0 && (
            <div className="relative mb-1 mt-1 h-2">
              {labels.map((s) => <span key={s.value} className="absolute top-0 h-2 w-px bg-stone-300" style={{ left: `${pos(s.value)}%` }} title={s.label} />)}
            </div>
          )}
          <ul className="mb-1 flex flex-wrap gap-x-2 text-[10px] text-stone-400">
            {labels.map((s) => <li key={s.value}>{s.value}{unitText(unit) === '°' ? '°' : ''} {s.label}</li>)}
          </ul>
        </>
      ) : (
        <p className="text-[10px] text-stone-400"><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border-2 border-stone-900 bg-[#fdae61] align-middle" />{labels[0]?.label}</p>
      )}
      {frameLabel && <p className="text-[10px] text-amber-200/80">Showing: {frameLabel}</p>}
      {!compact && (
        <p className="mt-0.5 text-[10px] text-stone-400">
          {l.confidence && <span className="cursor-help underline decoration-dotted" title={l.confidence_reason}>Confidence: {l.confidence} ⓘ</span>}
        </p>
      )}
    </div>
  );
}
