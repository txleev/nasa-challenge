import { useCallback, useEffect, useRef, useState } from 'react';
import { requestAnalysis, type Analysis, type Band, type Factor, type Verdict } from './analysis';
import type { tripFacts } from './analysis';
import { localAnalysis } from './localAnalysis';
import './analysis.css';

type Facts = ReturnType<typeof tripFacts>;

const VERDICT_STYLE: Record<Verdict, string> = {
  GO: 'bg-emerald-600 text-white',
  CAUTION: 'bg-amber-400 text-[#1b1411]',
  'NO-GO': 'bg-red-600 text-white',
};
const VERDICT_MEANS: Record<Verdict, string> = {
  GO: 'No high risk found. Any medium risks below still need a plan before approval.',
  CAUTION: 'Possible, but at least one serious risk needs a plan before approval.',
  'NO-GO': 'Not possible as planned: the ground is too steep for this way of travelling.',
};
// Colour-blind safe: the band is always written out; colour only repeats it.
const BAND_STYLE: Record<Band, string> = { Low: 'border-sky-400/60 text-sky-200', Medium: 'border-amber-400/70 text-amber-200', High: 'border-red-400/80 text-red-200' };
const RANK = { High: 0, Medium: 1, Low: 2 } as const;

export interface TripAnalysis { data: Analysis | null; pending: boolean; rerun: () => void }

/** Rule-based answer at once (computed in the browser), then the server's answer (AI text when it passes the fact
 *  check) replaces it when it arrives. Any server failure keeps the browser answer, so there is always a result. */
export function useTripAnalysis(facts: Facts | null): TripAnalysis {
  const [data, setData] = useState<Analysis | null>(null);
  const [pending, setPending] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const key = facts ? JSON.stringify(facts) : '';

  const run = useCallback(() => {
    abort.current?.abort();
    if (!facts) { setData(null); setPending(false); return; }
    const ctl = new AbortController();
    abort.current = ctl;
    setData((d) => d ?? localAnalysis(facts, 'Asking the analysis server for a plain-words explanation…'));
    setPending(true);
    requestAnalysis(facts, ctl.signal).then(
      (a) => { setData(a); setPending(false); },
      (e: Error) => {
        if (e.name === 'AbortError') return;
        setData(localAnalysis(facts, `Analysis failed (${e.message}), so the automatic text from the rules is shown.`));
        setPending(false);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Rule answer at once; the server call waits until edits (stay hours, start time) settle.
  useEffect(() => {
    abort.current?.abort();
    setData(facts ? localAnalysis(facts, 'Asking the analysis server for a plain-words explanation…') : null);
    setPending(!!facts);
    const timer = setTimeout(run, 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  useEffect(() => () => abort.current?.abort(), []);
  return { data, pending, rerun: run };
}

function VerdictBadge({ a, big }: { a: Analysis['assessment']; big?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`rounded font-bold ${big ? 'px-4 py-2 text-2xl' : 'px-2.5 py-1 text-sm'} ${VERDICT_STYLE[a.verdict]}`}>{a.verdict}</span>
      <div>
        <p className={`font-semibold leading-none text-stone-50 ${big ? 'text-4xl' : 'text-lg'}`}>{a.score}<span className="text-xs font-normal text-stone-400"> / 100</span></p>
        <p className="text-[11px] text-stone-400" title="From the resolution of the elevation data">Confidence: {a.confidence}</p>
      </div>
    </div>
  );
}

function FactorCard({ f, why, open, onShow }: { f: Factor; why?: string; open?: boolean; onShow?: (id: string) => void }) {
  return (
    <li className="rounded bg-stone-800/60 p-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <b className="text-stone-100">{f.title}</b>
        <span className={`rounded border px-1.5 text-[10px] font-semibold ${BAND_STYLE[f.likelihood]}`}>{f.likelihood} risk</span>
      </div>
      {why && <p className="mt-0.5 text-stone-200">{why}</p>}
      {onShow && <button onClick={() => onShow(f.id)} className="mt-1 text-[11px] text-amber-300 underline">Show where on the map</button>}
      <details className="mt-1 text-[11px] text-stone-400" open={open}>
        <summary className="cursor-pointer">Data and rule</summary>
        <ul className="mt-0.5 space-y-0.5">
          {f.evidence.map((e) => <li key={e.label}>{e.label}: <b className="text-stone-200">{e.value.toLocaleString()} {e.unit}</b> <span className="text-stone-500">({e.source})</span></li>)}
        </ul>
        <p className="mt-0.5">Rule: {f.rule}</p>
      </details>
    </li>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="text-[11px] uppercase tracking-wider text-stone-400">{title}</h4>
      <ul className="list-inside list-disc text-xs text-stone-200">{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

function Provenance({ d, pending, rerun }: { d: Analysis; pending: boolean; rerun: () => void }) {
  return (
    <div className="rounded bg-stone-950/50 p-2 text-[10px] leading-snug text-stone-400">
      {d.source === 'ai' ? (
        <p>Text written by AI ({d.model}{d.provider === 'openrouter' ? ', via OpenRouter' : d.provider === 'local' ? ', running on this computer' : ''}) from the numbers above. Every number, the verdict and the factor list were checked against the data before showing{d.attempts > 1 ? ' (the first draft was rejected and rewritten)' : ''}. Score, verdict and risk levels come from fixed rules, not from the AI. No probability of success is given: there is no outcome data for crewed trips on Mars.</p>
      ) : (
        <p>{d.note || 'Automatic text built from the rules.'} Score, verdict and risk levels come from fixed rules. No probability of success is given: there is no outcome data for crewed trips on Mars.</p>
      )}
      <p className="mt-1">References: {Object.values(d.assessment.references).join(' ')}</p>
      {pending
        ? <p className="mt-1 text-amber-200" role="status">Waiting for the AI explanation… (can take 1–2 minutes)</p>
        : <button onClick={rerun} className="mt-1 text-amber-300 underline">Run again</button>}
    </div>
  );
}

const NO_ROUTE = <p className="rounded border border-dashed border-stone-600 p-2 text-xs text-stone-400">Mission analysis needs a route: add at least two waypoints.</p>;

const VERDICT_CLASS: Record<Verdict, string> = { GO: 'is-go', CAUTION: 'is-caution', 'NO-GO': 'is-nogo' };

/** One risk as a single line; opens to the explanation, the measured data and the rule. */
function RiskRow({ f, why, onShow }: { f: Factor; why?: string; onShow?: (id: string) => void }) {
  return (
    <li>
      <details className={`an-item an-item--${f.likelihood}`}>
        <summary>
          <span className="an-item__title">{f.title}</span>
          <span className={`an-chip an-chip--${f.likelihood}`}>{f.likelihood}</span>
          {onShow
            ? <button className="an-btn an-btn--sm" onClick={(e) => { e.preventDefault(); onShow(f.id); }} title="Show where on the 3D map">Map</button>
            : <span aria-hidden="true" />}
        </summary>
        <div className="an-item__body">
          {why && <p>{why}</p>}
          <dl className="an-facts">
            {f.evidence.map((e) => (
              <div key={e.label}><dt>{e.label}</dt><dd>{e.value.toLocaleString()} {e.unit}</dd><small>{e.source}</small></div>
            ))}
          </dl>
          <p className="an-note">Rule: {f.rule}</p>
        </div>
      </details>
    </li>
  );
}

/** Below this score the rules give CAUTION (rules.py: score < 70). */
const CAUTION_BELOW = 70;

/** Analysis tab: verdict, short summary and the risks that matter; everything else one click away. */
export function AnalysisPanel({ analysis, onExpand, extra, mapped, onShow, header }: {
  analysis: TripAnalysis; onExpand: () => void; extra?: React.ReactNode; mapped?: Set<string>; onShow?: (factorId: string) => void; header?: React.ReactNode;
}) {
  const d = analysis.data;
  if (!d) return <section className="an">{header}<p className="an-text">Mission analysis needs a route: add at least two waypoints.</p></section>;
  const { assessment: a, narrative: n } = d;
  const why = Object.fromEntries(n.factors.map((f) => [f.factor_id, f.explanation]));
  const ordered = [...a.factors].sort((x, y) => RANK[x.likelihood] - RANK[y.likelihood]);
  const main = ordered.filter((f) => f.likelihood !== 'Low');
  const low = ordered.filter((f) => f.likelihood === 'Low');
  const show = (f: Factor) => (mapped?.has(f.id) ? onShow : undefined);
  const hasMore = n.requirements.length + n.unknowns.length + n.next_steps.length > 0;
  return (
    <section className="an" aria-label="Mission analysis">
      {header}

      <div className={`an-verdict ${VERDICT_CLASS[a.verdict]}`}>
        <div className="an-verdict__top">
          <span className="an-verdict__tag">{a.verdict}</span>
          <span className="an-verdict__score">{a.score}<small>/100</small></span>
          <span className="an-verdict__conf" title="From the resolution of the elevation data">{a.confidence} confidence</span>
        </div>
        <div className="an-track" role="img" aria-label={`Score ${a.score} of 100; below ${CAUTION_BELOW} the rules give CAUTION`}>
          <div className="an-track__bar" />
          <div className="an-track__fill" style={{ width: `${a.score}%` }} />
          <div className="an-track__tick" style={{ left: `${CAUTION_BELOW}%` }}><span>CAUTION below {CAUTION_BELOW}</span></div>
          <div className="an-track__dot" style={{ left: `${a.score}%` }} />
        </div>
        <p className="an-verdict__means">{VERDICT_MEANS[a.verdict]}</p>
      </div>

      <div className="an-section">
        <p className="an-strong">{n.headline}</p>
        <p className="an-text line-clamp-3">{n.summary}</p>
        {n.summary.length > 220 && (
          <details className="an-more"><summary>Read the full explanation</summary><div className="an-more__body"><p className="an-text">{n.summary}</p></div></details>
        )}
        {analysis.pending && <span className="an-pending" role="status">Writing a plain-words explanation…</span>}
        <button className="an-btn an-btn--primary justify-self-start" onClick={onExpand} title="Open the analysis with charts as a full-screen dashboard">Open charts dashboard</button>
      </div>

      <div className="an-section">
        <h3 className="an-h">Risks to plan for <small>{main.length}</small></h3>
        {main.length
          ? <ul className="an-list">{main.map((f) => <RiskRow key={f.id} f={f} why={why[f.id]} onShow={show(f)} />)}</ul>
          : <p className="an-text">No medium or high risk found.</p>}
        {low.length > 0 && (
          <details className="an-more">
            <summary>Show {low.length} low risk{low.length > 1 ? 's' : ''}</summary>
            <ul className="an-list an-more__body">{low.map((f) => <RiskRow key={f.id} f={f} why={why[f.id]} onShow={show(f)} />)}</ul>
          </details>
        )}
      </div>

      {extra}

      <div className="an-foot">
        {hasMore && (
          <details className="an-more">
            <summary>Requirements, next steps and unknowns</summary>
            <div className="an-more__body">
              {([['What it would take', n.requirements], ['Next steps', n.next_steps], ['What the data cannot tell', n.unknowns]] as const).map(([t, items]) => items.length > 0 && (
                <div key={t}><p className="an-lbl">{t}</p><ul className="an-bullets">{items.map((x) => <li key={x}>{x}</li>)}</ul></div>
              ))}
            </div>
          </details>
        )}
        <details className="an-more">
          <summary>Sources and how the text was checked</summary>
          <div className="an-more__body">
            <p className="an-note">
              {d.source === 'ai'
                ? `Text by AI (${d.model}${d.provider === 'openrouter' ? ', via OpenRouter' : d.provider === 'local' ? ', on this computer' : ''}), checked against the data${d.attempts > 1 ? ' (first draft rejected and rewritten)' : ''}.`
                : (d.note || 'Automatic text built from the rules.')}
              {' '}Score, verdict and risk levels come from fixed rules, not from the AI. No probability of success is given: there is no outcome data for crewed trips on Mars.
            </p>
            <p className="an-note">References: {Object.values(a.references).join(' ')}</p>
            {!analysis.pending && <button className="an-btn an-btn--sm justify-self-start" onClick={analysis.rerun}>Run the analysis again</button>}
          </div>
        </details>
      </div>
    </section>
  );
}

/** Full-screen dashboard overlay of the same analysis. */
export function AnalysisDashboard({ analysis, tripName, onClose, extra, mapped, onShow, charts }: { analysis: TripAnalysis; tripName: string; onClose: () => void; extra?: React.ReactNode; mapped?: Set<string>; onShow?: (factorId: string) => void; charts?: (a: Analysis['assessment']) => React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const d = analysis.data;
  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-stone-950/95 p-4 text-sm backdrop-blur md:p-8" role="dialog" aria-modal="true" aria-label="Mission analysis dashboard">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-dust-light">Mission analysis</p>
            <h2 className="text-2xl font-semibold text-stone-50">{tripName}</h2>
          </div>
          <button onClick={onClose} className="rounded-md bg-stone-800 px-3 py-2 text-sm text-stone-100 hover:bg-stone-700">⤡ Back to panel</button>
        </header>
        {!d ? NO_ROUTE : (() => {
          const { assessment: a, narrative: n } = d;
          const why = Object.fromEntries(n.factors.map((f) => [f.factor_id, f.explanation]));
          const ordered = [...a.factors].sort((x, y) => RANK[x.likelihood] - RANK[y.likelihood]);
          const top = a.top_factor_ids.map((id) => a.factors.find((f) => f.id === id)).filter((f): f is Factor => !!f && f.likelihood !== 'Low');
          return (
            <>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2 rounded-lg border border-stone-700 bg-stone-900/80 p-4">
                  <VerdictBadge a={a} big />
                  <p className="text-xs text-stone-400">{VERDICT_MEANS[a.verdict]}</p>
                </div>
                <div className="space-y-1 rounded-lg border border-stone-700 bg-stone-900/80 p-4 md:col-span-2">
                  <p className="text-lg font-semibold text-stone-50">{n.headline}</p>
                  <p className="text-sm leading-relaxed text-stone-200">{n.summary}</p>
                  {top.length > 0 && (
                    <p className="pt-1 text-xs text-stone-400">What moved the score most: {top.map((f) => `${f.title} (${f.likelihood})`).join(' · ')}</p>
                  )}
                </div>
              </div>
              {charts?.(a)}
              <div>
                <h3 className="mb-2 text-xs uppercase tracking-wider text-stone-400">Risks, most important first</h3>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{ordered.map((f) => <FactorCard key={f.id} f={f} why={why[f.id]} open onShow={mapped?.has(f.id) ? onShow : undefined} />)}</ul>
              </div>
              {extra && <div className="rounded-lg border border-stone-700 bg-stone-900/80 p-4 [&_ul]:grid [&_ul]:gap-3 [&_ul]:md:grid-cols-3 [&_ul]:space-y-0">{extra}</div>}
              <div className="grid gap-4 rounded-lg border border-stone-700 bg-stone-900/80 p-4 md:grid-cols-3">
                <List title="What it would take" items={n.requirements.length ? n.requirements : ['Not listed by the automatic text: see the risks above.']} />
                <List title="What the data cannot tell" items={n.unknowns} />
                <List title="Next steps" items={n.next_steps.length ? n.next_steps : ['Plan for every Medium or High risk above before approval.']} />
              </div>
              <Provenance d={d} pending={analysis.pending} rerun={analysis.rerun} />
            </>
          );
        })()}
      </div>
    </div>
  );
}
