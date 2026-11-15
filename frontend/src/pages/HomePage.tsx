import { useCallback, useEffect, useMemo, useState } from 'react'
import { RadiationDetails, RouteDetails, SunDetails, WalkDetails } from '@/components/layers/LayerDetails'
import LayersMenu, { type LayerDef, type LayerKey } from '@/components/layers/LayersMenu'
import type { MapMarker, Point } from '@/components/map/MapScene'
import TerrainMap from '@/components/map/TerrainMap'
import ProbeCard from '@/components/ProbeCard'
import RoutePanel, { type RouteNote, type RouteStep } from '@/components/route/RoutePanel'
import SavedRoutes from '@/components/route/SavedRoutes'
import { loadImagery, loadSite, type SiteImages } from '@/lib/loadSite'
import { formatHour, lmst, localSol, missionSol, msdAt, msdFromDate, sunPosition } from '@/lib/marsTime'
import { loadRover, type RoverData } from '@/lib/rover'
import type { SiteData } from '@/lib/siteData'
import { planRoute, type RouteResult } from '@/lib/route'
import { loadSavedRoutes, newRouteId, storeSavedRoutes, type SavedRoute } from '@/lib/savedRoutes'
import { fetchJson, makeProjection } from '@/lib/sitepack'
import { loadSpaceWeather, type SpaceWeather } from '@/lib/spaceWeather'
import { siteSkyView } from '@/lib/terrain'
import { slopeClasses } from '@/lib/textures'

interface Feature {
  name: string
  type: string
  lon: number
  lat: number
  diameterKm: number | null
}
import './HomePage.css'

/** Full-screen map of Jezero crater built from the project's real data sources. */
export default function HomePage() {
  const [data, setData] = useState<SiteData | null>(null)
  const [images, setImages] = useState<SiteImages | null>(null)
  const [features, setFeatures] = useState<Feature[]>([])
  const [rover, setRover] = useState<RoverData | null>(null)
  const [weather, setWeather] = useState<SpaceWeather | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const fail = (e: unknown) => alive && setError(String(e))
    loadSite().then((d) => {
      if (!alive) return
      setData(d)
      loadImagery(d.site.meta).then((img) => alive && setImages(img), fail)
    }, fail)
    loadRover().then((r) => alive && setRover(r), () => {})
    fetchJson<{ features: Feature[] }>('features.json').then((f) => alive && setFeatures(f.features), () => {})
    loadSpaceWeather().then((w) => alive && setWeather(w), () => {})
    return () => {
      alive = false
    }
  }, [])

  const [active, setActive] = useState<Record<LayerKey, boolean>>({ names: true, route: true, walk: false, radiation: false, sun: false })
  const [probe, setProbe] = useState<Point | null>(null)
  const [focus, setFocus] = useState<{ point: Point; nonce: number } | null>(null)
  const [fit, setFit] = useState<{ points: Point[]; nonce: number } | null>(null)
  const proj = useMemo(() => (data ? makeProjection(data.site.meta) : null), [data])

  // Route planner: pick A, then B; the least-cost route is computed on the real terrain.
  const [routeStep, setRouteStep] = useState<RouteStep | null>(null)
  const [routeA, setRouteA] = useState<Point | null>(null)
  const [routeB, setRouteB] = useState<Point | null>(null)
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null)
  const [routeHover, setRouteHover] = useState<Point | null>(null)
  const [routeMin, setRouteMin] = useState(false)
  const [routeId, setRouteId] = useState<string | null>(null)
  const [note, setNote] = useState<RouteNote>({ name: '', notes: '', savedAt: null })
  const [saved, setSaved] = useState<SavedRoute[]>(() => loadSavedRoutes())
  const updateSaved = (list: SavedRoute[]) => {
    setSaved(list)
    storeSavedRoutes(list)
  }
  const runRoute = useCallback(
    (a: Point, b: Point) => {
      if (!data) return
      const r = planRoute(data.site, a, b)
      setRouteResult(r)
      setRouteStep('done')
      setRouteMin(false)
      setNote((n) => ({ ...n, savedAt: null }))
      setFit({ points: r.ok ? r.points : [a, b], nonce: Date.now() })
    },
    [data],
  )
  const onTap = useCallback(
    (p: Point) => {
      if (routeStep === 'start') {
        setRouteA(p)
        setRouteB(null)
        setRouteResult(null)
        setRouteStep('end')
      } else if (routeStep === 'end' && routeA) {
        setRouteB(p)
        runRoute(routeA, p)
      }
    },
    [routeStep, routeA, runRoute],
  )
  /** Pick new end points; keeps the name and notes (and saved id) when re-picking. */
  const repick = () => {
    setRouteA(null)
    setRouteB(null)
    setRouteResult(null)
    setRouteHover(null)
    setRouteMin(false)
    setRouteStep('start')
  }
  const startRoute = () => {
    setRouteId(null)
    setNote({ name: '', notes: '', savedAt: null })
    repick()
  }
  const closeRoute = () => {
    setRouteStep(null)
    setRouteA(null)
    setRouteB(null)
    setRouteResult(null)
    setRouteHover(null)
    setRouteMin(false)
    setRouteId(null)
    setNote({ name: '', notes: '', savedAt: null })
  }
  const saveRoute = () => {
    if (!proj || !routeA || !routeB) return
    const id = routeId ?? newRouteId()
    const savedAt = new Date().toISOString()
    const m = routeResult?.ok ? routeResult.metrics : null
    const entry: SavedRoute = {
      id,
      name: note.name.trim(),
      notes: note.notes,
      a: proj.toLonLat(routeA.x, routeA.y),
      b: proj.toLonLat(routeB.x, routeB.y),
      savedAt,
      distanceKm: m?.distanceKm,
      roundTripHours: m?.roundTripHours,
    }
    updateSaved([entry, ...saved.filter((r) => r.id !== id)])
    setRouteId(id)
    setNote({ ...note, savedAt })
  }
  const openSaved = (r: SavedRoute) => {
    if (!proj) return
    const a = proj.toKm(r.a.lon, r.a.lat)
    const b = proj.toKm(r.b.lon, r.b.lat)
    setRouteA(a)
    setRouteB(b)
    setRouteId(r.id)
    runRoute(a, b)
    setNote({ name: r.name, notes: r.notes, savedAt: r.savedAt })
  }

  // Mars time at the landing site, now
  const landing = data?.site.meta.landing
  const lonE = landing?.lon ?? 77.45
  const lat = landing?.lat ?? 18.44
  const [now] = useState(() => new Date())
  const msdNow = msdFromDate(now)
  const solToday = localSol(msdNow, lonE)
  const nowHour = lmst(msdNow, lonE)
  const missionSolNow = landing ? missionSol(now, new Date(landing.date), lonE) : 0
  const [hour, setHour] = useState(() => Math.round(lmst(msdFromDate(new Date()), 77.45) * 10) / 10)

  const path = useMemo(() => (proj && rover ? rover.path.map(([lo, la]) => proj.toKm(lo, la)) : null), [proj, rover])
  const roverNow = useMemo(() => {
    const w = rover?.waypoints.at(-1)
    return w && proj ? { ...proj.toKm(w.lon, w.lat), sol: w.sol } : null
  }, [rover, proj])
  const markers = useMemo<MapMarker[]>(() => {
    if (!proj || !landing) return []
    const list: MapMarker[] = [{ ...proj.toKm(landing.lon, landing.lat), label: 'Landing', title: `${landing.name} — 18 Feb 2021`, kind: 'landing' }]
    if (active.route && roverNow) list.push({ ...roverNow, label: `Perseverance · sol ${roverNow.sol}`, title: 'Latest position in the data', kind: 'rover' })
    if (active.names)
      for (const f of features)
        list.unshift({ ...proj.toKm(f.lon, f.lat), label: f.name, title: `${f.name} — ${f.type}${f.diameterKm ? `, ${f.diameterKm} km` : ''} (IAU)`, kind: 'feature' })
    if (routeA) list.push({ ...routeA, label: 'A', title: 'Route start', kind: 'start' })
    if (routeB) list.push({ ...routeB, label: 'B', title: 'Route destination', kind: 'end' })
    if (routeHover) list.push({ ...routeHover, label: '', title: '', kind: 'hover' })
    return list
  }, [proj, landing, active.route, active.names, roverNow, features, routeA, routeB, routeHover])
  const classes = useMemo(() => (data ? slopeClasses(data.site.meta.suit.maxWalkSlopeDeg, data.site.meta.suit.noGoSlopeDeg) : []), [data])
  const routePoints = routeResult?.ok ? routeResult.points : null

  const sun = useMemo(() => (active.sun ? sunPosition(msdAt(solToday, hour, lonE), lat, lonE) : null), [active.sun, solToday, hour, lonE, lat])
  const overlays = useMemo(() => ({ walk: active.walk, radiation: active.radiation }), [active.walk, active.radiation])

  if (!data || !images || !proj || !landing) {
    return (
      <div className="map-page">
        <div className="terrain-map terrain-map--loading">{error ? `Could not load the site data: ${error}` : 'Loading Jezero terrain…'}</div>
      </div>
    )
  }

  const site = data.site
  const start = proj.toKm(landing.lon, landing.lat)
  const layers: LayerDef[] = [
    {
      key: 'names',
      label: 'Place names',
      question: 'Official IAU feature names',
      color: '#fff3e6',
      details: <p className="src">{features.length} named features in view — USGS Gazetteer of Planetary Nomenclature (IAU).</p>,
    },
    {
      key: 'route',
      label: 'Rover traverse',
      question: 'Where Perseverance has driven',
      color: '#f5f1e8',
      details: rover ? (
        <RouteDetails waypoints={rover.waypoints} missionSolNow={missionSolNow} onGoToRover={() => roverNow && setFocus({ point: roverNow, nonce: Date.now() })} />
      ) : (
        <span className="muted">Loading…</span>
      ),
    },
    { key: 'walk', label: 'Walkability', question: 'Where it’s safe to walk', color: '#F0AA28', details: <WalkDetails site={site} /> },
    {
      key: 'radiation',
      label: 'Radiation',
      question: 'How long it’s safe to stay out',
      color: '#8A62C8',
      details: <RadiationDetails weather={weather} landingSkyView={siteSkyView(site, start.x, start.y)} evaHours={site.meta.suit.evaMaxHours} />,
    },
    {
      key: 'sun',
      label: 'Sunlight & shadows',
      question: 'When there’s light to work',
      color: '#E3A43A',
      details: <SunDetails sol={solToday} missionSolNow={missionSolNow} hour={hour} onHour={setHour} nowHour={nowHour} lat={lat} lonE={lonE} />,
    },
  ]

  const legend =
    active.walk || active.radiation ? (
      <div className="map-panel terrain-map__legend">
        {active.walk && (
          <>
            <div><span className="dot" style={{ background: '#F0C83C' }} /> Harder ({site.meta.suit.maxWalkSlopeDeg / 2}–{site.meta.suit.maxWalkSlopeDeg}°)</div>
            <div><span className="dot" style={{ background: '#F08228' }} /> Over walking limit</div>
            <div><span className="dot" style={{ background: '#E1322D' }} /> No-go (&gt;{site.meta.suit.noGoSlopeDeg}°)</div>
          </>
        )}
        {active.radiation && (
          <div className="ramp">
            <span>Sheltered</span>
            <span className="ramp__bar" style={{ width: 60, flex: 'none' }} />
            <span>Exposed</span>
          </div>
        )}
      </div>
    ) : null

  return (
    <div className="map-page">
      <TerrainMap
        data={data}
        images={images}
        start={start}
        overlays={overlays}
        sun={sun}
        path={active.route ? path : null}
        route={routePoints}
        markers={markers}
        focus={focus}
        fit={fit}
        picking={routeStep === 'start' ? 'Click the map to set the start (A)' : routeStep === 'end' ? 'Now click the destination (B)' : null}
        onProbe={setProbe}
        onTap={onTap}
        controls={
          <>
            <SavedRoutes routes={saved} onOpen={openSaved} onDelete={(id) => updateSaved(saved.filter((r) => r.id !== id))} />
            <button
              type="button"
              className={`map-panel route-button ${routeStep === 'start' || routeStep === 'end' ? 'is-on' : ''}`}
              aria-pressed={routeStep === 'start' || routeStep === 'end'}
              onClick={routeStep === 'start' || routeStep === 'end' ? closeRoute : startRoute}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="5" cy="15" r="2" />
                <circle cx="15" cy="5" r="2" />
                <path d="M6.5 13.5c3-1 1-5 4-6.5 1-.5 2-.6 3-.5" strokeDasharray="2 2" />
              </svg>
              {routeStep === 'start' || routeStep === 'end' ? 'Cancel picking' : routeStep ? 'New route' : 'Plan route'}
            </button>
            <LayersMenu layers={layers} active={active} onToggle={(k) => setActive({ ...active, [k]: !active[k] })} />
          </>
        }
        legend={legend}
      />

      <header className="site-badge">
        <div className="site-badge__brand">
          <svg width="22" height="22" viewBox="0 0 26 26" aria-hidden="true">
            <circle cx="13" cy="13" r="11" fill="none" stroke="var(--c-accent)" strokeWidth="2.5" />
          </svg>
          <div>
            <b>Mars Missions Explorer</b>
            <small>Jezero Crater · {landing.lat.toFixed(2)}° N, {landing.lon.toFixed(2)}° E</small>
          </div>
        </div>
        <div className="site-badge__status">
          {weather && <span className={`risk risk--${weather.risk}`} title={weather.reasons.join('; ')}>Space weather {weather.risk}</span>}
          <span className="chip">Sol {missionSolNow} · {formatHour(nowHour)} LMST</span>
        </div>
      </header>

      {routeStep && (
        <RoutePanel
          step={routeStep}
          a={routeA}
          b={routeB}
          result={routeResult}
          classes={classes}
          weather={weather}
          lonLat={(p) => proj.toLonLat(p.x, p.y)}
          points={routePoints ?? undefined}
          onHover={setRouteHover}
          note={note}
          onNote={setNote}
          onSave={saveRoute}
          minimized={routeMin}
          onMinimize={setRouteMin}
          onDiscard={closeRoute}
          onRepick={repick}
          onRefocus={() => routePoints && setFit({ points: routePoints, nonce: Date.now() })}
          onSwap={() => {
            if (!routeA || !routeB) return
            setRouteA(routeB)
            setRouteB(routeA)
            runRoute(routeB, routeA)
          }}
        />
      )}

      <div className="probe-wrap">
        <ProbeCard site={site} point={probe} />
      </div>

      <footer className="attribution">
        Data: USGS Astrogeology — Mars 2020 TRN HiRISE & CTX DTMs, HiRISE ortho, Robbins CTX mosaic, HRSC–MOLA DEM (images tinted, not true colour) · IAU names · NASA/JPL MMGIS · NASA CCMC DONKI
      </footer>
    </div>
  )
}
