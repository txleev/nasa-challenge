import { useEffect, useMemo, useState } from 'react';
import { MODES, type TravelMode } from '../trips/modes';
import { WaypointEditor } from '../trips/WaypointEditor';
import { ThemeToggle } from '../theme';
import type { Trip } from '../trips/types';
import { fmtHours, fmtKm, fmtM, fmtSols, Profile } from '../trips/format';
import { formatLat, formatLon } from '../map/mars';
import { ATTRIBUTION } from '../map/config';
import TerrainMap from './map/TerrainMap';
import type { MapMarker, Point } from './map/MapScene';
import { GCR_SOURCE, doseRateUsvPerHour } from './lib/radiation';
import { siteElevation, siteSkyView, siteSlope } from './lib/terrain';
import { slopeClasses } from './lib/textures';
import { buildTripSite, type TripSite } from './tripSite';
import { routeTrip } from './tripRoute';
import { AnalysisDashboard, AnalysisPanel, useTripAnalysis } from './AnalysisPanel';
import { tripFacts } from './analysis';
import { localAnalysis } from './localAnalysis';
import { saferPlan } from './alternatives';
import { Suggestions } from './Suggestions';
import { buildRiskMap } from './riskMap';
import { ProfileCharts, ScoreChart, SeasonChart, TimelineChart } from './DashboardCharts';
import { RiskSpotList, SpotCard } from './RiskSpots';
import { DEFAULT_START_LMST, bestSeason, bestStartHour, scheduleTrip, seasonCurve, startMsd, formatHour } from './schedule';
import './trip3d.css';

const today = () => new Date().toISOString().slice(0, 10);
const rgb = (c: [number, number, number]) => `rgb(${c.join(',')})`;

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded bg-stone-800/70 p-2">
      <dt className="text-[11px] text-stone-400">{label}</dt>
      <dd className="text-base font-semibold text-stone-50">{value}</dd>
      <dd className="text-[10px] leading-snug text-stone-400">{note}</dd>
    </div>
  );
}

/** A trip (planned or a past mission) on a 3D model of its landscape, built from the map's real elevation and imagery. */
export default function TripView({ trip, onClose, onChange }: { trip: Trip; onClose: () => void; onChange?: (t: Trip) => void }) {
  const mode = MODES[trip.mode];
  const [built, setBuilt] = useState<TripSite | null>(null);
  const [status, setStatus] = useState('Preparing…');
  const [error, setError] = useState<string | null>(null);
  const [overlays, setOverlays] = useState({ walk: false, radiation: false });
  const [probe, setProbe] = useState<Point | null>(null);
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<'trip' | 'analysis'>('trip');
  const [dashboard, setDashboard] = useState(false);
  const [showSafer, setShowSafer] = useState(false);
  const [showRisks, setShowRisks] = useState(true);
  const [layersOpen, setLayersOpen] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ point: Point; nonce: number } | null>(null);
  // Rebuild the landscape and the route only when the geometry changes, not when times or stays are edited.
  const geoKey = JSON.stringify([trip.mode, trip.waypoints.map((w) => [w.lon, w.lat]), trip.path?.length ?? 0, trip.path?.[0]]);
  const routeKey = geoKey + JSON.stringify(trip.waypoints.map((w) => w.name ?? ''));
  const edit = onChange && trip.kind === 'planned' ? (patch: Partial<Trip>) => onChange({ ...trip, ...patch, savedAt: undefined }) : undefined;

  useEffect(() => {
    let live = true;
    setBuilt(null);
    setError(null);
    const pts = [...trip.waypoints, ...(trip.path ?? []).map(([lon, lat]) => ({ lon, lat }))];
    buildTripSite(pts, mode.suit, (m) => live && setStatus(m)).then(
      (s) => live && setBuilt(s),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoKey]);

  useEffect(() => {
    // Escape closes the dashboard first (its own handler); only without it open does Escape leave the 3D view.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !dashboard && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, dashboard]);

  const site = built?.data.site;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const route = useMemo(() => (built ? routeTrip(built.data.site, trip, built.toKm) : null), [built, routeKey]);
  const first = trip.waypoints[0];
  const stays = useMemo(() => (trip.path ? [0, 0] : trip.waypoints.map((w) => w.stayHours ?? 0)), [trip]);
  const stopNames = useMemo(() => (route ? [route.legs[0].from, ...route.legs.map((l) => l.to)] : []), [route]);
  const t0 = first ? startMsd(trip, first.lon) : 0;
  const sched = useMemo(
    () => (route && first ? scheduleTrip(route.legs.map((l) => l.hours), stopNames, stays, mode, first.lat, first.lon, t0) : null),
    [route, stopNames, stays, mode, first, t0],
  );
  const bestStart = useMemo(
    () => (route && first ? bestStartHour(route.legs.map((l) => l.hours), stopNames, stays, mode, first.lat, first.lon, t0) : null),
    [route, stopNames, stays, mode, first, t0],
  );
  const season = useMemo(() => (sched && first ? bestSeason(first.lat, first.lon, t0, sched.elapsedSols) : null), [sched, first, t0]);
  const markers = useMemo<MapMarker[]>(() => {
    if (!built) return [];
    const last = trip.waypoints.length - 1;
    return trip.waypoints.map((w, i) => ({
      ...built.toKm(w.lon, w.lat),
      label: w.name || (i === 0 ? 'Start' : i === last ? 'End' : String(i)),
      title: `${w.name || `Waypoint ${i + 1}`}: ${formatLat(w.lat)}, ${formatLon(w.lon)}${w.note ? ` · ${w.note}` : ''}`,
      kind: last === 0 ? 'landing' : i === 0 ? 'start' : i === last ? 'end' : 'rover',
    }));
  }, [built, trip]);
  const risk = useMemo(() => (built && route ? buildRiskMap(built.data.site, route, mode, trip.mode, sched) : null), [built, route, mode, trip.mode, sched]);
  const mapped = useMemo(() => new Set(risk?.spots.map((s) => s.factor) ?? []), [risk]);
  const allMarkers = useMemo<MapMarker[]>(() => [
    ...markers,
    ...(showRisks && risk ? risk.spots.map((s): MapMarker => ({
      x: s.x, y: s.y, id: s.id, label: s.label, title: `${s.title}: ${s.means}`, selected: s.id === selected,
      kind: s.level === 'High' ? 'risk-high' : s.level === 'Medium' ? 'risk-medium' : 'risk-info',
    })) : []),
  ], [markers, risk, showRisks, selected]);
  const highlights = useMemo(() => (showRisks && risk ? risk.stretches.map((r) => ({ points: r.points, color: r.kind === 'nogo' ? 0xd7301f : r.kind === 'hard' ? 0xf4b400 : 0x9a9a9a })) : []), [risk, showRisks]);
  const spot = risk?.spots.find((s) => s.id === selected) ?? null;
  const select = (id: string) => {
    const s = risk?.spots.find((x) => x.id === id);
    if (!s) return;
    setShowRisks(true);
    setSelected(id);
    setFocus({ point: { x: s.x, y: s.y }, nonce: Date.now() });
    const ov = s.overlay;
    if (ov) setOverlays((o) => ({ ...o, [ov]: true }));
  };
  const step = (d: number) => {
    if (!risk?.spots.length) return;
    const i = risk.spots.findIndex((s) => s.id === selected);
    select(risk.spots[(i + d + risk.spots.length) % risk.spots.length].id);
  };
  const showFactor = (factorId: string) => {
    const order = { High: 0, Medium: 1, Info: 2 } as const;
    const s = risk?.spots.filter((x) => x.factor === factorId).sort((a, b) => order[a.level] - order[b.level])[0];
    if (s) { setDashboard(false); select(s.id); }
  };
  const facts = useMemo(() => (built && route ? tripFacts(trip, trip.mode, mode, route, built, sched) : null), [built, route, trip, mode, sched]);
  const safer = useMemo(() => {
    if (!built || !route || !route.legs.some((l) => l.blocked)) return null;
    const plan = saferPlan(trip, built);
    if (!plan) return null;
    const r = routeTrip(built.data.site, plan.trip, built.toKm);
    if (!r) return null;
    const names = [r.legs[0].from, ...r.legs.map((l) => l.to)];
    const sc = scheduleTrip(r.legs.map((l) => l.hours), names, plan.trip.waypoints.map((w) => w.stayHours ?? 0), mode, first.lat, first.lon, t0);
    return { plan, route: r, analysis: localAnalysis(tripFacts(plan.trip, plan.trip.mode, mode, r, built, sc), '') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, route, mode, t0, stays]);
  const analysis = useTripAnalysis(facts);
  const notesText = [trip.notes?.trim(), ...trip.waypoints.map((w, i) => (w.note?.trim() ? `${w.name || (i === 0 ? 'Start' : `Stop ${i}`)}: ${w.note.trim()}` : ''))].filter(Boolean) as string[];
  const extraFor = (compact: boolean) => (<>
    <RiskSpotList map={risk} selected={selected} onSelect={(id) => { setDashboard(false); select(id); }} compact={compact} />
    <Suggestions compact={compact}
      modeId={trip.mode} sched={sched} startLmst={trip.start?.lmst ?? DEFAULT_START_LMST} bestStart={bestStart} season={season}
      safer={safer} current={analysis.data} showingSafer={showSafer} onToggleSafer={() => setShowSafer((v) => !v)}
      onStartHour={edit && ((h) => edit({ start: { date: trip.start?.date ?? today(), lmst: h } }))}
      onStartDate={edit && ((d) => edit({ start: { date: d, lmst: trip.start?.lmst ?? DEFAULT_START_LMST } }))}
      onUseSafer={edit && safer ? () => { setShowSafer(false); edit({ waypoints: safer.plan.trip.waypoints }); } : undefined}
    />
    {notesText.length > 0 && (compact ? (
      <details className="an-more">
        <summary>Your notes ({notesText.length})</summary>
        <div className="an-more__body">
          <ul className="an-bullets italic">{notesText.map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="an-note">The AI explanation answers these goals; the score and risk levels come only from the measured data.</p>
        </div>
      </details>
    ) : (
      <div>
        <h4 className="mb-1 text-[11px] uppercase tracking-wider text-stone-400">Your notes</h4>
        <ul className="list-inside list-disc text-xs italic text-stone-200">{notesText.map((n) => <li key={n}>{n}</li>)}</ul>
        <p className="mt-0.5 text-[10px] text-stone-400">The AI explanation answers these goals; the score and risk levels come only from the measured data.</p>
      </div>
    ))}
  </>);
  // Travel mode can be changed for any trip (also a past mission: "could a crew walk this?"); the landscape is rebuilt.
  const setMode = onChange ? (m: TravelMode) => { setSelected(null); onChange({ ...trip, mode: m, savedAt: undefined }); } : undefined;
  const modePicker = (
    <label className="flex items-center gap-2 text-xs text-stone-300">
      <span className="text-stone-400">Travel by</span>
      <select value={trip.mode} disabled={!setMode} onChange={(e) => setMode?.(e.target.value as TravelMode)} aria-label="Way of travelling"
        className="flex-1 rounded bg-stone-800 px-2 py-1 text-sm text-stone-100">
        {(Object.keys(MODES) as TravelMode[]).map((k) => <option key={k} value={k}>{MODES[k].label}</option>)}
      </select>
    </label>
  );
  const layersPanel = (
    <div className="flex flex-col items-end gap-2" data-map-ui>
      <button onClick={() => setLayersOpen((v) => !v)} aria-expanded={layersOpen}
        className={`rounded-md px-3 py-2 text-sm shadow-lg backdrop-blur ${layersOpen ? 'bg-dust text-white' : 'bg-stone-900/85 text-stone-100 hover:bg-stone-800'}`}>Layers</button>
      {layersOpen && (
        <div className="max-h-[60vh] w-72 overflow-y-auto rounded-lg bg-stone-900/90 p-3 text-left text-sm text-stone-200 shadow-xl backdrop-blur">
          <fieldset className="space-y-1">
            <legend className="mb-1 text-xs uppercase tracking-wider text-stone-400">Layers on the terrain</legend>
            <label className="flex items-start gap-2 py-0.5">
              <input type="checkbox" className="mt-1 accent-dust" checked={showRisks} onChange={(e) => setShowRisks(e.target.checked)} />
              <span>Risk spots{risk ? ` (${risk.spots.length})` : ''}<span className="block text-[11px] text-stone-400">Pins and coloured stretches where each risk on the route is: steep ground, cosmic ray exposure, end of an EVA, night stops.</span></span>
            </label>
            <label className="flex items-start gap-2 py-0.5">
              <input type="checkbox" className="mt-1 accent-dust" checked={overlays.walk} onChange={(e) => setOverlays((o) => ({ ...o, walk: e.target.checked }))} />
              <span>Slope difficulty<span className="block text-[11px] text-stone-400">Where the ground is easy, hard or too steep for this travel mode.</span></span>
            </label>
            <label className="flex items-start gap-2 py-0.5">
              <input type="checkbox" className="mt-1 accent-dust" checked={overlays.radiation} onChange={(e) => setOverlays((o) => ({ ...o, radiation: e.target.checked }))} />
              <span>Sky exposure<span className="block text-[11px] text-stone-400">How much open sky each spot sees: cliffs and crater walls block part of the cosmic rays.</span></span>
            </label>
            {safer && (
              <label className="flex items-start gap-2 py-0.5">
                <input type="checkbox" className="mt-1 accent-dust" checked={showSafer} onChange={(e) => setShowSafer(e.target.checked)} />
                <span>Safer plan<span className="block text-[11px] text-stone-400">White line: the route that skips the stops with no way through ({safer.plan.kept} of {safer.plan.total} stops).</span></span>
              </label>
            )}
          </fieldset>
        </div>
      )}
    </div>
  );
  const fit = useMemo(() => (route && route.points.length > 1 ? { points: route.points, nonce: 1 } : null), [route]);
  const classes = useMemo(() => slopeClasses(mode.suit.maxWalkSlopeDeg, mode.suit.noGoSlopeDeg), [mode]);
  const finest = built?.refs.elevation[0];
  const confidence = !finest ? '' : finest.source.startsWith('HiRISE') ? 'High' : finest.source.startsWith('HRSC DTM') ? 'Medium' : 'Low';
  const conf = `Confidence: ${confidence}`;
  const here = probe && site && built ? {
    ...built.toLonLat(probe.x, probe.y),
    h: siteElevation(site, probe.x, probe.y),
    s: siteSlope(site, probe.x, probe.y),
    dose: doseRateUsvPerHour(siteSkyView(site, probe.x, probe.y)),
  } : null;

  return (
    <div className="trip3d theme-indira trip3d-bg fixed inset-0 z-50 text-stone-200">
      {built && markers.length > 0 ? (
        <TerrainMap
          data={built.data} images={built.images} start={markers[0]} overlays={overlays} sun={null}
          path={showSafer && safer ? safer.route.points : trip.kind === 'past' && route ? route.points : null}
          route={trip.kind === 'planned' && route ? route.points : null}
          markers={allMarkers} highlights={highlights} onMarker={select} controls={layersPanel} focus={focus} fit={fit} onProbe={setProbe} placeName={trip.name}
          legend={
            (overlays.walk || overlays.radiation || (showRisks && !!risk?.spots.length)) && (
              <div className="map-panel max-w-56 text-[11px]">
                {showRisks && !!risk?.spots.length && (
                  <>
                    <b>Risks on the route</b>
                    <div className="flex items-center gap-1.5"><span className="inline-block h-1.5 w-4 rounded bg-[#d7301f]" />too steep (over {mode.suit.noGoSlopeDeg}°)</div>
                    <div className="flex items-center gap-1.5"><span className="inline-block h-1.5 w-4 rounded bg-[#f4b400]" />hard going (over {mode.suit.maxWalkSlopeDeg}°)</div>
                    <div className="flex items-center gap-1.5"><span className="inline-block h-1.5 w-4 rounded bg-[#9a9a9a]" />less detailed data</div>
                    <div className="mb-1 text-stone-400">Click a pin for details.</div>
                  </>
                )}
                {overlays.walk && (
                  <>
                    <b>Slope for {mode.label.toLowerCase()}</b>
                    {classes.map((c) => (
                      <div key={c.key} className="flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: rgb(c.color) }} />{c.label} ({c.range})
                      </div>
                    ))}
                  </>
                )}
                {overlays.radiation && (
                  <>
                    <b>Sky exposure (cosmic rays)</b>
                    <div className="h-2 rounded" style={{ background: 'linear-gradient(90deg, rgb(62,170,180), rgb(120,110,200), rgb(170,60,190))' }} />
                    <div className="flex justify-between"><span>sheltered</span><span>open sky</span></div>
                  </>
                )}
              </div>
            )
          }
        />
      ) : (
        <div className="absolute inset-0 grid place-items-center text-sm text-stone-300" role="status">
          {error ? <p className="max-w-sm text-center text-amber-200">The 3D view could not be built: {error}</p> : <p>{status}</p>}
        </div>
      )}

      <div className={`pointer-events-none absolute left-3 top-3 bottom-3 z-10 flex max-w-[92vw] flex-col gap-2 ${open ? 'w-[28rem]' : 'w-auto'}`}>
        <div className="pointer-events-auto flex gap-2">
          <button onClick={onClose} className="rounded-md bg-stone-900/90 px-3 py-2 text-sm text-stone-100 shadow-lg hover:bg-stone-800">← Back to map</button>
          <ThemeToggle />
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-md bg-stone-900/90 px-3 py-2 text-sm text-stone-100 shadow-lg hover:bg-stone-800">{open ? 'Hide details' : 'Trip details'}</button>
        </div>
        {open && (
          <section className="pointer-events-auto min-h-0 space-y-3 overflow-y-auto rounded-lg bg-stone-900/92 p-4 text-sm shadow-xl backdrop-blur" aria-label="Trip overview">
            <header>
              <p className="text-[11px] uppercase tracking-wider text-dust-light">{trip.kind === 'past' ? 'Past mission' : 'Planned trip'}</p>
              <h2 className="text-lg font-semibold text-stone-50">{trip.name || 'Untitled trip'}</h2>
              {trip.subtitle && <p className="text-xs text-stone-400">{trip.subtitle}</p>}
              {tab === 'trip' && (<>
              <div className="mt-1.5">{modePicker}</div>
              <p className="mt-1 text-[11px] text-stone-400">{mode.assumption}</p>
              {edit ? (
                <textarea value={trip.notes ?? ''} onChange={(e) => edit({ notes: e.target.value.slice(0, 600) })} rows={2} aria-label="Trip notes"
                  placeholder="Goal of the trip, what to check (the AI analysis takes this into account)"
                  className="mt-1 w-full rounded bg-stone-800 px-2 py-1 text-xs text-stone-100" />
              ) : trip.notes && <p className="mt-1 text-xs italic text-stone-300">{trip.notes}</p>}
              </>)}
            </header>

            <div className="flex gap-1 rounded-md bg-stone-800/70 p-1 text-xs" role="tablist" aria-label="Trip panel">
              {(['trip', 'analysis'] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                  className={`flex-1 rounded px-2 py-1.5 font-semibold ${tab === t ? 'bg-dust text-white' : 'text-stone-300 hover:bg-stone-700'}`}>
                  {t === 'trip' ? 'Trip' : <>Analysis{analysis.data && <span className="ml-1 font-normal opacity-80">· {analysis.data.assessment.verdict}</span>}</>}
                </button>
              ))}
            </div>

            {tab === 'analysis' && (
              <AnalysisPanel analysis={analysis} onExpand={() => setDashboard(true)} extra={extraFor(true)} mapped={mapped} onShow={showFactor}
                header={
                  <label className="an-mode" title="Changing it re-routes the trip and re-runs the analysis">
                    <span>Travel by</span>
                    <select value={trip.mode} disabled={!setMode} onChange={(e) => setMode?.(e.target.value as TravelMode)} aria-label="Way of travelling" className="an-select flex-1">
                      {(Object.keys(MODES) as TravelMode[]).map((k) => <option key={k} value={k}>{MODES[k].label}</option>)}
                    </select>
                  </label>
                } />
            )}

            {tab === 'trip' && (<>
            {edit && (
              <details className="rounded border border-stone-700 p-2" open={trip.waypoints.length < 2}>
                <summary className="cursor-pointer text-xs uppercase tracking-wider text-stone-400">Waypoints by coordinates ({trip.waypoints.length})</summary>
                <div className="mt-2">
                  <WaypointEditor points={trip.waypoints} onChange={(waypoints) => { if (!waypoints.length) return; setSelected(null); edit({ waypoints }); }} showStay={false} />
                </div>
              </details>
            )}
            {trip.kind === 'planned' && (
              <fieldset className="grid grid-cols-2 gap-2 text-xs">
                <legend className="mb-1 text-xs uppercase tracking-wider text-stone-400">Start</legend>
                <label>Earth date (UTC)
                  <input type="date" disabled={!edit} value={trip.start?.date ?? today()} onChange={(e) => e.target.value && edit?.({ start: { date: e.target.value, lmst: trip.start?.lmst ?? DEFAULT_START_LMST } })}
                    className="mt-0.5 w-full rounded bg-stone-800 px-2 py-1 text-stone-100" />
                </label>
                <label title="Local mean solar time at the start: 12:00 is noon">Local Mars time
                  <input type="time" step={1800} disabled={!edit} value={formatHour(trip.start?.lmst ?? DEFAULT_START_LMST)}
                    onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) edit?.({ start: { date: trip.start?.date ?? today(), lmst: h + (m || 0) / 60 } }); }}
                    className="mt-0.5 w-full rounded bg-stone-800 px-2 py-1 text-stone-100" />
                </label>
                {sched && !sched.truncated && (
                  <p className="col-span-2 text-[11px] text-stone-400">
                    {sched.startSeason}, Ls {Math.round(sched.startLs)}°. Daylight-only plan: {sched.elapsedSols.toFixed(1)} sols to the last stop, {sched.nightsOut} night{sched.nightsOut === 1 ? '' : 's'} out. Confidence: Medium
                  </p>
                )}
              </fieldset>
            )}
            {route ? (
              <>
                <dl className="grid grid-cols-2 gap-2">
                  <Stat label="Distance over the ground" value={fmtKm(route.surfaceKm)} note={`${trip.kind === 'past' ? 'Real driven path' : 'Routed around steep ground'} on the elevation model. ${conf}`} />
                  <Stat label={trip.kind === 'past' ? 'Driving time (model)' : 'Time on the move'} value={fmtHours(route.hours)} note={`${fmtSols(route.sols)} at ${mode.hoursPerSol} h per sol. Planning estimate. Confidence: Low`} />
                  <Stat label="Climb / descent" value={`${fmtM(route.climbM)} / ${fmtM(route.descentM)}`} note={`From the elevation model. ${conf}`} />
                  <Stat label="Steepest slope" value={`${route.maxSlope.toFixed(0)}°`} note={`${Math.round(route.overSoftShare * 100)}% of the way is over ${mode.suit.maxWalkSlopeDeg}°. ${conf}`} />
                  <Stat label="Cosmic ray dose" value={`${route.doseUsv < 1000 ? `${Math.round(route.doseUsv)} µSv` : `${(route.doseUsv / 1000).toFixed(1)} mSv`}`} note={`While moving, one way. ${GCR_SOURCE}; solar storms not included. Confidence: Low`} />
                  <Stat label="Area shown in detail" value={`${fmtKm(built!.coreWidthKm)} wide`} note={`Elevation grid every ${fmtKm(finest!.cellM / 1000)}.`} />
                </dl>
                <div>
                  <h3 className="mb-1 text-xs uppercase tracking-wider text-stone-400">Elevation along the trip</h3>
                  <Profile samples={route.profile} />
                </div>
                {trip.kind === 'planned' && (
                  <div>
                    <h3 className="mb-1 text-xs uppercase tracking-wider text-stone-400">Legs</h3>
                    <ol className="space-y-1 text-xs">
                      {route.legs.map((l, i) => (
                        <li key={i} className="rounded bg-stone-800/60 p-1.5">
                          <b>{l.from} → {l.to}</b>: {fmtKm(l.km)}, {fmtHours(l.hours)}, up to {l.maxSlope.toFixed(0)}°
                          {l.blocked && <span className="block text-amber-200">No way through under the slope limit: drawn straight, numbers ignore the limit.</span>}
                          {sched?.stops[i + 1] && (
                            <span className="mt-1 flex items-center gap-2 text-[11px] text-stone-400">
                              Arrive sol {sched.stops[i + 1].arriveSol}, {formatHour(sched.stops[i + 1].arriveLmst)}
                              <label className="ml-auto flex items-center gap-1" title="Time gap at this stop before moving on (work, rest)">stay
                                <input type="number" min={0} max={240} step={0.5} disabled={!edit} value={trip.waypoints[i + 1]?.stayHours ?? 0}
                                  onChange={(e) => edit?.({ waypoints: trip.waypoints.map((w, k) => (k === i + 1 ? { ...w, stayHours: Math.max(0, Number(e.target.value) || 0) } : w)) })}
                                  className="w-14 rounded bg-stone-800 px-1 py-0.5 text-stone-100" /> h
                              </label>
                            </span>
                          )}
                          {edit ? (
                            <input value={trip.waypoints[i + 1]?.note ?? ''} placeholder={`What to do at ${l.to}`} aria-label={`Note for ${l.to}`}
                              onChange={(e) => edit({ waypoints: trip.waypoints.map((w, k) => (k === i + 1 ? { ...w, note: e.target.value.slice(0, 200) } : w)) })}
                              className="mt-1 w-full rounded bg-stone-800 px-1.5 py-0.5 text-[11px] text-stone-100" />
                          ) : trip.waypoints[i + 1]?.note && <span className="mt-0.5 block italic text-stone-300">{trip.waypoints[i + 1].note}</span>}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </>
            ) : built && (
              <p className="text-xs text-stone-300">One point, no route: this is the landscape around it, {fmtKm(built.coreWidthKm)} wide in detail. Add a second waypoint in the trip planner to get distance, time and climb.</p>
            )}


            {here && (
              <p className="rounded bg-stone-800/60 p-2 text-xs" aria-live="off">
                <span className="text-stone-400">Under the cursor:</span> {formatLat(here.lat)}, {here.lon.toFixed(3)}°E · {fmtM(here.h)} · slope {here.s.toFixed(0)}° · about {here.dose.toFixed(1)} µSv/h
              </p>
            )}

            {built && (
              <div className="text-[11px] leading-snug text-stone-400">
                <h3 className="mb-1 text-xs uppercase tracking-wider">Real data behind this view</h3>
                <ul className="list-inside list-disc space-y-0.5">
                  {built.refs.elevation.map((e) => <li key={e.level}>Elevation, {e.level === 'core' ? 'trip area' : e.level === 'region' ? 'near surroundings' : e.level === 'wide' ? 'wider area' : 'horizon'}: {e.source}</li>)}
                  {built.refs.imagery.map((s) => <li key={s}>Picture: {s}</li>)}
                  <li>Colours: brightness of these pictures shown on one Mars colour ramp so all levels match; not true colour.</li>
                  <li>Radiation baseline: {GCR_SOURCE}</li>
                  {trip.source && <li>Mission data: <a className="text-amber-300 underline" href={trip.source.url} target="_blank" rel="noreferrer">{trip.source.title}</a></li>}
                </ul>
                <p className="mt-1">{ATTRIBUTION.imagery} {ATTRIBUTION.elevation}</p>
              </div>
            )}

            </>)}
          </section>
        )}
      </div>
      {spot && !dashboard && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 md:left-auto md:right-16 md:translate-x-0">
          <SpotCard s={spot} onClose={() => setSelected(null)} onPrev={() => step(-1)} onNext={() => step(1)} />
        </div>
      )}
      {dashboard && <AnalysisDashboard analysis={analysis} tripName={trip.name || 'Untitled trip'} onClose={() => setDashboard(false)} extra={extraFor(false)} mapped={mapped} onShow={showFactor}
        charts={(a) => (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <ScoreChart a={a} />
            {sched && !sched.truncated && first ? <TimelineChart sched={sched} lat={first.lat} lonE={first.lon} /> : <div />}
            {risk && risk.samples.length > 1 && <div className="lg:col-span-2"><ProfileCharts risk={risk} lim={{ soft: mode.suit.maxWalkSlopeDeg, nogo: mode.suit.noGoSlopeDeg }} /></div>}
            {first && <div className="lg:col-span-2"><SeasonChart curve={seasonCurve(first.lat, first.lon, t0)} best={season} startMsd={t0} /></div>}
          </div>
        )} />}
    </div>
  );
}
