import type { Analysis } from './analysis';
import type { SaferPlan } from './alternatives';
import { formatHour, MIN_SUN_EL, DUST_SOURCE, type Schedule, type SeasonWindow, type StartSuggestion } from './schedule';

export interface SuggestionInput {
  modeId: 'foot' | 'rover' | 'robot';
  sched: Schedule | null;
  startLmst: number;
  bestStart: StartSuggestion | null;
  season: SeasonWindow | null;
  safer: { plan: SaferPlan; analysis: Analysis } | null;
  current: Analysis | null;
  showingSafer: boolean;
  /** Set only when the trip can be edited. */
  onStartHour?: (h: number) => void;
  onStartDate?: (d: string) => void;
  onUseSafer?: () => void;
  onToggleSafer: () => void;
  /** Panel layout (light, one line per suggestion with a drop-down); the dashboard uses the full layout. */
  compact?: boolean;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const sols = (n: number) => `${n.toFixed(1)} sol${Math.abs(n - 1) < 0.05 ? '' : 's'}`;
const act = 'mt-1 mr-2 rounded bg-stone-700 px-2 py-0.5 text-[11px] font-semibold text-stone-50 hover:bg-stone-600';

function Item({ title, summary, compact, children }: { title: string; summary: string; compact?: boolean; children: React.ReactNode }) {
  if (compact) {
    return (
      <li>
        <details className="an-item">
          <summary>
            <span className="an-item__title">{title}<small>{summary}</small></span>
          </summary>
          <div className="an-item__body an-sg">{children}</div>
        </details>
      </li>
    );
  }
  return (
    <li className="rounded bg-stone-800/60 p-2 text-xs">
      <b className="text-stone-100">{title}</b>
      <div className="mt-0.5 space-y-1 text-stone-200">{children}</div>
    </li>
  );
}

/** Rule-based suggestions (not AI): when to start, which season, and a safer set of stops. */
export function Suggestions(p: SuggestionInput) {
  const s = p.sched;
  const items: React.ReactNode[] = [];
  const btn = p.compact ? 'an-btn an-btn--sm mt-1 mr-2' : act;

  if (s && !s.truncated) {
    const last = s.stops.at(-1);
    const better = p.bestStart && (p.bestStart.nightsOut < s.nightsOut || p.bestStart.elapsedSols < s.elapsedSols - 0.1) && Math.abs(p.bestStart.lmst - p.startLmst) > 0.01;
    items.push(
      <Item key="day" title="Day and night" compact={p.compact}
        summary={`${s.nightsOut > 0 ? `${s.nightsOut} night${s.nightsOut > 1 ? 's' : ''} out` : 'Arrives before dark'}${better && p.bestStart ? `; start at ${formatHour(p.bestStart.lmst)} instead` : ''}`}>
        <p>
          On the start sol the sun rises at {s.sunrise != null ? formatHour(s.sunrise) : '—'} and sets at {s.sunset != null ? formatHour(s.sunset) : '—'} local time
          ({s.daylightHours.toFixed(1)} h of daylight). Travel is planned only with the sun over {MIN_SUN_EL}°.
        </p>
        {s.nightsOut > 0 ? (
          <p className="text-amber-200">
            As set, the trip spends {s.nightsOut} night{s.nightsOut > 1 ? 's' : ''} out ({s.nightPlaces.slice(0, 3).join('; ')}) and takes {sols(s.elapsedSols)} to the last stop.
            {p.modeId === 'foot' && ' On foot that needs a shelter for each night: use a crewed rover, or end the trip at a stop reached before dark.'}
            {p.modeId === 'rover' && ' The rover must keep the crew warm through the night: plan power and heating for it.'}
          </p>
        ) : last && (
          <p>Reaches {last.name} at {formatHour(last.arriveLmst)} on sol {last.arriveSol}, before dark.</p>
        )}
        {better && p.bestStart && (
          <p>
            Start at <b>{formatHour(p.bestStart.lmst)}</b> instead of {formatHour(p.startLmst)}: {p.bestStart.nightsOut} night{p.bestStart.nightsOut === 1 ? '' : 's'} out, {sols(p.bestStart.elapsedSols)} to the last stop.
            {p.onStartHour && <><br /><button className={btn} onClick={() => p.onStartHour!(p.bestStart!.lmst)}>Use this start time</button></>}
          </p>
        )}
        <p className="text-[10px] text-stone-400">Sun position: NASA GISS Mars24 (Allison & McEwen 2000). Times are local mean solar time. Travel times are planning estimates. Confidence: Medium</p>
      </Item>,
    );

    items.push(
      <Item key="season" title="Best time of year" compact={p.compact}
        summary={s.dustSeason ? `Starts in dust storm season${p.season ? `; better from ${day(p.season.from)}` : ''}` : p.season ? `Outside dust storm season; best from ${day(p.season.from)}` : 'Outside dust storm season'}>
        <p>
          The trip starts at Ls {Math.round(s.startLs)}° ({s.startSeason}){s.dustSeason ? ', in dust storm season: storms can cut sunlight and visibility for weeks.' : ', outside dust storm season.'}
        </p>
        {p.season ? (
          <p>
            Best window in the next Mars year: <b>{day(p.season.from)} to {day(p.season.to)}</b> (Ls {Math.round(p.season.lsFrom)}–{Math.round(p.season.lsTo)}°, {p.season.season}):
            about {p.season.daylightHours.toFixed(1)} h of daylight and the sun up to {Math.round(p.season.noonSunEl)}° at noon, outside dust storm season.
            {p.onStartDate && <><br /><button className={btn} onClick={() => p.onStartDate!(day(p.season!.from))}>Start on {day(p.season.from)}</button></>}
          </p>
        ) : (
          <p className="text-amber-200">No stretch long enough outside dust storm season with over 6 h of daylight here in the next Mars year.</p>
        )}
        <p className="text-[10px] text-stone-400">There is no weather forecast for Mars. This uses the season ({DUST_SOURCE}) and the sun's height, which sets daylight, warmth and solar power. Confidence: Low</p>
      </Item>,
    );
  }

  if (p.safer && p.current) {
    const a = p.safer.analysis.assessment, c = p.current.assessment;
    items.push(
      <Item key="safer" title="Safer set of stops" compact={p.compact}
        summary={`Reaches ${p.safer.plan.kept} of ${p.safer.plan.total} stops, score ${a.score} instead of ${c.score}`}>
        <p>
          Skipping {p.safer.plan.skipped.join(', ')} (no way through under the slope limit) still reaches <b>{p.safer.plan.kept} of {p.safer.plan.total}</b> stops.
          Score {a.score} ({a.verdict}) instead of {c.score} ({c.verdict}).
        </p>
        <button className={btn} onClick={p.onToggleSafer}>{p.showingSafer ? 'Hide on terrain' : 'Show on terrain'}</button>
        {p.onUseSafer && <button className={btn} onClick={p.onUseSafer}>Use this plan</button>}
        <p className="text-[10px] text-stone-400">Same router and rules as the trip; the stops are kept in their order. Confidence: as the elevation data.</p>
      </Item>,
    );
  }

  if (!items.length) return null;
  if (p.compact) {
    return (
      <div className="an-section">
        <h3 className="an-h">Suggestions</h3>
        <ul className="an-list">{items}</ul>
      </div>
    );
  }
  return (
    <div>
      <h4 className="mb-1 text-[11px] uppercase tracking-wider text-stone-400">Suggestions</h4>
      <ul className="space-y-1.5">{items}</ul>
    </div>
  );
}
