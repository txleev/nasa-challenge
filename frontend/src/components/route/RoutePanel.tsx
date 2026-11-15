import { useMemo, useState } from 'react'
import type { Point } from '@/components/map/MapScene'
import { BASE_PACE_KMH, type RouteResult } from '@/lib/route'
import { GCR_SOURCE } from '@/lib/radiation'
import type { SpaceWeather } from '@/lib/spaceWeather'
import { classify, type SlopeClass } from '@/lib/textures'
import './RoutePanel.css'

export type RouteStep = 'start' | 'end' | 'done'

export interface RouteNote {
  name: string
  notes: string
  /** Set once saved; cleared when the route or note changes. */
  savedAt: string | null
}

interface Props {
  step: RouteStep
  a: Point | null
  b: Point | null
  result: RouteResult | null
  classes: SlopeClass[]
  weather: SpaceWeather | null
  lonLat: (p: Point) => { lon: number; lat: number }
  note: RouteNote
  onNote: (n: RouteNote) => void
  onSave: () => void
  minimized: boolean
  onMinimize: (v: boolean) => void
  onSwap: () => void
  onRepick: () => void
  onRefocus: () => void
  onDiscard: () => void
  /** Hovered spot along the route, to mark it on the map. */
  onHover?: (p: Point | null) => void
  points?: Point[]
}

const fmtH = (h: number) => {
  const m = Math.round(h * 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}
const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 2 : 1)} km`)
const rgb = (c: [number, number, number]) => `rgb(${c.join(',')})`

/** Planned walk: pick two points, then see the route's metrics, add notes, save it. */
export default function RoutePanel(props: Props) {
  const { step, a, b, result, classes, weather, lonLat, note, onNote, onSave, minimized, onMinimize, onSwap, onRepick, onRefocus, onDiscard, onHover, points } = props
  const coord = (p: Point | null) => {
    if (!p) return '—'
    const { lon, lat } = lonLat(p)
    return `${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`
  }
  const title = note.name.trim() || 'Walking route'

  if (minimized) {
    return (
      <button type="button" className="route-chip" data-map-ui onClick={() => onMinimize(false)} title="Show route details">
        <span className="route-pin route-pin--a">A</span>
        <span className="route-chip__text">
          <b>{title}</b>
          <small>
            {result?.ok ? `${fmtKm(result.metrics.distanceKm)} · round trip ${fmtH(result.metrics.roundTripHours)}` : step === 'done' ? 'No route' : 'Picking points…'}
            {note.notes.trim() && ' · has notes'}
          </small>
        </span>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 12 4-4 4 4" /></svg>
      </button>
    )
  }

  return (
    <section className="route-panel" data-map-ui aria-label="Route planner">
      <header className="route-panel__head">
        <b>{title}</b>
        <button type="button" className="route-panel__x" aria-label="Minimise route panel" title="Minimise — the route stays on the map" onClick={() => onMinimize(true)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h10" /></svg>
        </button>
      </header>

      <ol className="route-panel__ends">
        <li className={step === 'start' ? 'is-active' : ''}>
          <span className="route-pin route-pin--a">A</span>
          <span>{step === 'start' ? 'Click the map to set the start' : coord(a)}</span>
        </li>
        <li className={step === 'end' ? 'is-active' : ''}>
          <span className="route-pin route-pin--b">B</span>
          <span>{step === 'end' ? 'Click the map to set the destination' : coord(b)}</span>
        </li>
      </ol>

      {step === 'done' && (
        <div className="route-panel__actions">
          <button type="button" onClick={onRefocus}>Focus</button>
          <button type="button" onClick={onSwap}>Swap A ⇄ B</button>
          <button type="button" onClick={onRepick}>Re-pick</button>
        </div>
      )}

      {result && !result.ok && <p className="route-panel__verdict is-bad">{result.reason}</p>}
      {result?.ok && <Metrics result={result} classes={classes} weather={weather} onHover={onHover} points={points} />}

      {step === 'done' && (
        <div className="route-notes">
          <label>
            <span>Route name</span>
            <input type="text" value={note.name} maxLength={80} placeholder="e.g. Delta front sampling walk" onChange={(e) => onNote({ ...note, name: e.target.value, savedAt: null })} />
          </label>
          <label>
            <span>Notes</span>
            <textarea rows={3} value={note.notes} maxLength={2000} placeholder="Objectives, hazards, equipment, timing…" onChange={(e) => onNote({ ...note, notes: e.target.value, savedAt: null })} />
          </label>
          <div className="route-notes__bar">
            <button type="button" className="route-notes__save" onClick={onSave} disabled={!!note.savedAt}>
              {note.savedAt ? '✓ Saved' : 'Save route'}
            </button>
            <button type="button" className="route-notes__discard" onClick={onDiscard}>Discard</button>
          </div>
          {note.savedAt && <small className="muted">Saved {new Date(note.savedAt).toLocaleString()} · in this browser</small>}
        </div>
      )}
      {step !== 'done' && (
        <div className="route-notes__bar">
          <button type="button" className="route-notes__discard" onClick={onDiscard}>Cancel</button>
        </div>
      )}
    </section>
  )
}

function Metrics({ result, classes, weather, onHover, points }: { result: Extract<RouteResult, { ok: true }>; classes: SlopeClass[]; weather: SpaceWeather | null; onHover?: (p: Point | null) => void; points?: Point[] }) {
  const m = result.metrics
  const fits = m.spareHours >= 0
  const noGoWeather = weather?.risk === 'NO-GO'
  return (
    <>
      <p className={`route-panel__verdict ${fits && !noGoWeather ? 'is-good' : 'is-bad'}`}>
        <span aria-hidden="true">{fits && !noGoWeather ? '✓' : '!'}</span>
        {fits
          ? `Round trip ${fmtH(m.roundTripHours)} — fits a ${m.evaMaxHours} h EVA with ${fmtH(m.spareHours)} to spare at the destination.`
          : `Round trip ${fmtH(m.roundTripHours)} — longer than a ${m.evaMaxHours} h EVA. Needs a rover or a staging point.`}
        {noGoWeather && ' Space weather is NO-GO right now.'}
      </p>

      <dl className="route-panel__grid">
        <div><dt>Distance</dt><dd>{fmtKm(m.distanceKm)}</dd><small>{fmtKm(m.surfaceKm)} over the ground</small></div>
        <div><dt>One way</dt><dd>{fmtH(m.oneWayHours)}</dd><small>round trip {fmtH(m.roundTripHours)}</small></div>
        <div><dt>Climb</dt><dd>↑ {Math.round(m.climbM)} m</dd><small>↓ {Math.round(m.descentM)} m descent</small></div>
        <div><dt>Elevation</dt><dd>{Math.round(m.startElevM).toLocaleString()} → {Math.round(m.endElevM).toLocaleString()} m</dd><small>above the MOLA areoid</small></div>
        <div><dt>Max slope</dt><dd>{m.maxSlope.toFixed(0)}°</dd><small>mean {m.meanSlope.toFixed(1)}°</small></div>
        <div><dt>Over {classes[1].max}°</dt><dd>{(m.overSoftShare * 100).toFixed(0)}%</dd><small>of the distance</small></div>
        <div><dt>GCR dose</dt><dd>{m.roundTripDoseUsv.toFixed(0)} µSv</dd><small>round trip, terrain-shielded</small></div>
        <div><dt>Space weather</dt><dd>{weather ? weather.risk : '—'}</dd><small>{weather?.live ? 'DONKI live' : 'DONKI snapshot'}</small></div>
      </dl>

      <Profile result={result} classes={classes} onHover={onHover} points={points} />

      <p className="route-panel__note">
        Least-cost path on the real DEM with the suit cost model from the pipeline (cost 1 + 2·(slope/{classes[1].max}°)², blocked over {classes[2].max}°),
        {' '}{Math.round(m.latticeM)} m lattice. Times assume {BASE_PACE_KMH} km/h on flat ground, slowed by the cost. Dose: {GCR_SOURCE}.
        {' '}Terrain: {m.sources.join(', ')}.
      </p>
    </>
  )
}

const W = 300
const H = 96
const PAD = { l: 34, r: 6, t: 8, b: 18 }

function Profile({ result, classes, onHover, points }: { result: Extract<RouteResult, { ok: true }>; classes: SlopeClass[]; onHover?: (p: Point | null) => void; points?: Point[] }) {
  const { profile } = result.metrics
  const [hover, setHover] = useState<number | null>(null)
  const geo = useMemo(() => {
    const dMax = profile[profile.length - 1].d || 1
    let lo = Infinity
    let hi = -Infinity
    for (const p of profile) {
      lo = Math.min(lo, p.h)
      hi = Math.max(hi, p.h)
    }
    const span = Math.max(20, hi - lo)
    lo -= span * 0.08
    hi += span * 0.08
    const X = (d: number) => PAD.l + (d / dMax) * (W - PAD.l - PAD.r)
    const Y = (h: number) => PAD.t + (1 - (h - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
    const line = profile.map((p, i) => `${i ? 'L' : 'M'}${X(p.d).toFixed(1)},${Y(p.h).toFixed(1)}`).join('')
    const area = `${line}L${X(dMax).toFixed(1)},${H - PAD.b}L${PAD.l},${H - PAD.b}Z`
    return { dMax, lo, hi, X, Y, line, area }
  }, [profile])

  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect()
    const d = (((clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r) * geo.dMax
    let best = 0
    for (let i = 1; i < profile.length; i++) if (Math.abs(profile[i].d - d) < Math.abs(profile[best].d - d)) best = i
    setHover(best)
    if (onHover && points) onHover(pointAt(points, profile[best].d))
  }
  const hp = hover != null ? profile[hover] : null

  return (
    <figure className="route-profile">
      <figcaption>Elevation profile</figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Elevation from ${Math.round(profile[0].h)} m to ${Math.round(profile[profile.length - 1].h)} m over ${geo.dMax.toFixed(2)} km`}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
        onPointerLeave={() => {
          setHover(null)
          onHover?.(null)
        }}
      >
        {[geo.lo + (geo.hi - geo.lo) * 0.08, geo.hi - (geo.hi - geo.lo) * 0.08].map((h) => (
          <g key={h}>
            <line x1={PAD.l} x2={W - PAD.r} y1={geo.Y(h)} y2={geo.Y(h)} className="route-profile__grid" />
            <text x={PAD.l - 4} y={geo.Y(h) + 3} textAnchor="end" className="route-profile__tick">{Math.round(h)}</text>
          </g>
        ))}
        <path d={geo.area} className="route-profile__area" />
        <path d={geo.line} className="route-profile__line" />
        {/* slope class strip along the baseline */}
        {profile.slice(1).map((p, i) => (
          <rect key={i} x={geo.X(profile[i].d)} width={Math.max(0.5, geo.X(p.d) - geo.X(profile[i].d))} y={H - PAD.b + 2} height={4} fill={rgb(classify(classes, p.s).color)} />
        ))}
        <text x={PAD.l} y={H - 2} className="route-profile__tick">0</text>
        <text x={W - PAD.r} y={H - 2} textAnchor="end" className="route-profile__tick">{fmtKm(geo.dMax)}</text>
        {hp && (
          <g>
            <line x1={geo.X(hp.d)} x2={geo.X(hp.d)} y1={PAD.t} y2={H - PAD.b} className="route-profile__cross" />
            <circle cx={geo.X(hp.d)} cy={geo.Y(hp.h)} r={4} className="route-profile__dot" />
          </g>
        )}
      </svg>
      <div className="route-profile__readout" aria-live="polite">
        {hp ? (
          <>
            <b>{fmtKm(hp.d)}</b> · {Math.round(hp.h).toLocaleString()} m · {hp.s.toFixed(0)}° <span className={`tag tag--${classify(classes, hp.s).key}`}>{classify(classes, hp.s).label}</span>
          </>
        ) : (
          <span className="muted">Hover the profile to find the spot on the map</span>
        )}
      </div>
      <div className="route-profile__legend">
        {classes.map((c) => (
          <span key={c.key}><i style={{ background: rgb(c.color) }} />{c.label}</span>
        ))}
      </div>
    </figure>
  )
}

/** Point at a distance (km) along a polyline. */
function pointAt(pts: Point[], d: number): Point {
  let acc = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
    if (acc + len >= d) {
      const t = len ? (d - acc) / len : 0
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }
    }
    acc += len
  }
  return pts[pts.length - 1]
}
