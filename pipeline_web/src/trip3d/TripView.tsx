import { useEffect, useMemo, useState } from 'react';
import { MODES } from '../trips/modes';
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
import './trip3d.css';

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
export default function TripView({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const mode = MODES[trip.mode];
  const [built, setBuilt] = useState<TripSite | null>(null);
  const [status, setStatus] = useState('Preparing…');
  const [error, setError] = useState<string | null>(null);
  const [overlays, setOverlays] = useState({ walk: false, radiation: false });
  const [probe, setProbe] = useState<Point | null>(null);
  const [open, setOpen] = useState(true);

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
  }, [trip, mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const site = built?.data.site;
  const route = useMemo(() => (built ? routeTrip(built.data.site, trip, built.toKm) : null), [built, trip]);
  const markers = useMemo<MapMarker[]>(() => {
    if (!built) return [];
    const last = trip.waypoints.length - 1;
    return trip.waypoints.map((w, i) => ({
      ...built.toKm(w.lon, w.lat),
      label: w.name || (i === 0 ? 'Start' : i === last ? 'End' : String(i)),
      title: `${w.name || `Waypoint ${i + 1}`}: ${formatLat(w.lat)}, ${formatLon(w.lon)}`,
      kind: last === 0 ? 'landing' : i === 0 ? 'start' : i === last ? 'end' : 'rover',
    }));
  }, [built, trip]);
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
    <div className="trip3d fixed inset-0 z-50 bg-space text-stone-200">
      {built && markers.length > 0 ? (
        <TerrainMap
          data={built.data} images={built.images} start={markers[0]} overlays={overlays} sun={null}
          path={trip.kind === 'past' && route ? route.points : null}
          route={trip.kind === 'planned' && route ? route.points : null}
          markers={markers} focus={null} fit={fit} onProbe={setProbe} placeName={trip.name}
          legend={
            (overlays.walk || overlays.radiation) && (
              <div className="map-panel max-w-56 text-[11px]">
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

      <div className="pointer-events-none absolute left-3 top-3 bottom-3 z-10 flex w-80 max-w-[85vw] flex-col gap-2">
        <div className="pointer-events-auto flex gap-2">
          <button onClick={onClose} className="rounded-md bg-stone-900/90 px-3 py-2 text-sm text-stone-100 shadow-lg hover:bg-stone-800">← Back to map</button>
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-md bg-stone-900/90 px-3 py-2 text-sm text-stone-100 shadow-lg hover:bg-stone-800">{open ? 'Hide details' : 'Trip details'}</button>
        </div>
        {open && (
          <section className="pointer-events-auto min-h-0 space-y-3 overflow-y-auto rounded-lg bg-stone-900/92 p-4 text-sm shadow-xl backdrop-blur" aria-label="Trip overview">
            <header>
              <p className="text-[11px] uppercase tracking-wider text-dust-light">{trip.kind === 'past' ? 'Past mission' : 'Planned trip'}</p>
              <h2 className="text-lg font-semibold text-stone-50">{trip.name || 'Untitled trip'}</h2>
              {trip.subtitle && <p className="text-xs text-stone-400">{trip.subtitle}</p>}
              <p className="mt-1 text-xs text-stone-300">{mode.label}. <span className="text-stone-400">{mode.assumption}</span></p>
              {trip.notes && <p className="mt-1 text-xs italic text-stone-300">{trip.notes}</p>}
            </header>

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
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </>
            ) : built && (
              <p className="text-xs text-stone-300">One point, no route: this is the landscape around it, {fmtKm(built.coreWidthKm)} wide in detail. Add a second waypoint in the trip planner to get distance, time and climb.</p>
            )}

            <fieldset>
              <legend className="mb-1 text-xs uppercase tracking-wider text-stone-400">Show on the terrain</legend>
              <label className="flex items-start gap-2 py-0.5">
                <input type="checkbox" className="mt-1 accent-dust" checked={overlays.walk} onChange={(e) => setOverlays((o) => ({ ...o, walk: e.target.checked }))} />
                <span>Slope difficulty<span className="block text-[11px] text-stone-400">Where the ground is easy, hard or too steep for this travel mode.</span></span>
              </label>
              <label className="flex items-start gap-2 py-0.5">
                <input type="checkbox" className="mt-1 accent-dust" checked={overlays.radiation} onChange={(e) => setOverlays((o) => ({ ...o, radiation: e.target.checked }))} />
                <span>Sky exposure<span className="block text-[11px] text-stone-400">How much open sky each spot sees: cliffs and crater walls block part of the cosmic rays.</span></span>
              </label>
            </fieldset>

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
                  <li>Radiation baseline: {GCR_SOURCE}</li>
                  {trip.source && <li>Mission data: <a className="text-amber-300 underline" href={trip.source.url} target="_blank" rel="noreferrer">{trip.source.title}</a></li>}
                </ul>
                <p className="mt-1">{ATTRIBUTION.imagery} {ATTRIBUTION.elevation}</p>
              </div>
            )}

            <div className="rounded border border-dashed border-stone-600 p-2 text-xs text-stone-400">
              <b className="text-stone-300">Mission analysis</b>: a go / caution / no-go summary for this trip will appear here.
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
