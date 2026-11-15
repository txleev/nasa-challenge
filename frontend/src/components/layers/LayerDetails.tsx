import { useMemo } from 'react'
import { daylight, formatHour, msdAt, season, sunPosition } from '@/lib/marsTime'
import { doseRateUsvPerHour, GCR_MSV_PER_DAY, GCR_SOURCE } from '@/lib/radiation'
import type { Waypoint } from '@/lib/rover'
import type { SpaceWeather } from '@/lib/spaceWeather'
import type { Site } from '@/lib/terrain'
import { classify, slopeClasses } from '@/lib/textures'

const rgb = (c: [number, number, number]) => `rgb(${c.join(',')})`

export function RouteDetails({ waypoints, missionSolNow, onGoToRover }: { waypoints: Waypoint[]; missionSolNow: number; onGoToRover: () => void }) {
  const last = waypoints[waypoints.length - 1]
  return (
    <>
      <dl className="kv">
        <dt>Data to</dt>
        <dd>Sol {last?.sol} (today is sol {missionSolNow})</dd>
        <dt>Driven</dt>
        <dd>{last?.distKm.toFixed(1)} km</dd>
        <dt>Waypoints</dt>
        <dd>{waypoints.length}</dd>
        <dt>Last position</dt>
        <dd>{last?.elev} m elevation</dd>
      </dl>
      <button type="button" className="link-btn" onClick={onGoToRover}>Go to latest position</button>
      <p className="src">Perseverance traverse and waypoints, NASA/JPL MMGIS (M20_traverse.json, M20_waypoints.json).</p>
    </>
  )
}

export function WalkDetails({ site }: { site: Site }) {
  const { suit } = site.meta
  const classes = useMemo(() => slopeClasses(suit.maxWalkSlopeDeg, suit.noGoSlopeDeg), [suit])
  const shares = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of site.core.slope) {
      const k = classify(classes, s).key
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return counts
  }, [site, classes])
  const total = site.core.slope.length
  return (
    <>
      <ul className="legend-list">
        {classes.map((c) => (
          <li key={c.key}>
            <span className="dot" style={{ background: rgb(c.color) }} />
            {c.label} <span className="muted">{c.range}</span>
            <span className="pct">{Math.round(((shares.get(c.key) ?? 0) / total) * 100)}%</span>
          </li>
        ))}
      </ul>
      <p className="src">
        Limits from the suit model in <code>pipeline/config.yaml</code>: walking limit {suit.maxWalkSlopeDeg}°, no-go {suit.noGoSlopeDeg}°.
        Shares are for the HiRISE area. Slopes come from the HiRISE 1 m DTM sampled at 20 m (CTX 20 m DTM at 50 m outside it), so
        boulders and short steps are smoothed out.
      </p>
    </>
  )
}

export function RadiationDetails({ weather, landingSkyView, evaHours }: { weather: SpaceWeather | null; landingSkyView: number; evaHours: number }) {
  const rate = doseRateUsvPerHour(landingSkyView)
  return (
    <>
      {weather ? (
        <>
          <span className={`risk risk--${weather.risk}`}>Space weather: {weather.risk}</span>
          <ul className="legend-list">
            {weather.reasons.map((r) => (
              <li key={r}>• {r}</li>
            ))}
          </ul>
          <p className="src">
            DONKI {weather.window[0]} → {weather.window[1]} ({weather.live ? 'live' : `snapshot ${weather.fetched.slice(0, 10)}`}); rule from{' '}
            <code>pipeline/sources/donki.py</code>.
          </p>
        </>
      ) : (
        <span className="muted">Loading space weather…</span>
      )}
      <dl className="kv">
        <dt>Cosmic-ray dose</dt>
        <dd>{GCR_MSV_PER_DAY} mSv/day on open ground</dd>
        <dt>At landing site</dt>
        <dd>{rate.toFixed(1)} µSv/h</dd>
        <dt>{evaHours} h walk</dt>
        <dd>{((rate * evaHours) / 1000).toFixed(2)} mSv</dd>
        <dt>Time outside</dt>
        <dd>
          {weather?.risk === 'NO-GO'
            ? 'Stay inside'
            : weather?.risk === 'CAUTION'
              ? `Up to ${evaHours} h, stay near shelter`
              : `Up to ${evaHours} h (suit limit)`}
        </dd>
      </dl>
      <div className="ramp">
        <span>Sheltered</span>
        <span className="ramp__bar" />
        <span>Exposed</span>
      </div>
      <p className="src">
        Baseline: {GCR_SOURCE}. Map shading shows how much sky the real terrain hides (cliffs, crater walls), a first-order shielding
        estimate. Solar storms are not modelled as dose; they set the go / no-go above.
      </p>
    </>
  )
}

export function SunDetails({ sol, missionSolNow, hour, onHour, nowHour, lat, lonE }: { sol: number; missionSolNow: number; hour: number; onHour: (h: number) => void; nowHour: number; lat: number; lonE: number }) {
  const sun = sunPosition(msdAt(sol, hour, lonE), lat, lonE)
  const { rise, set } = useMemo(() => daylight(sol, lat, lonE), [sol, lat, lonE])
  const track = useMemo(() => {
    const stops: string[] = []
    for (let i = 0; i <= 48; i++) {
      const el = sunPosition(msdAt(sol, i / 2, lonE), lat, lonE).el
      const c = el < -6 ? '#2b2f45' : el < 0 ? '#7a5a63' : el < 15 ? '#e0a97c' : '#f3d7b5'
      stops.push(`${c} ${(i / 48) * 100}%`)
    }
    return `linear-gradient(90deg, ${stops.join(',')})`
  }, [sol, lat, lonE])

  return (
    <>
      <div className="time-slider">
        <div className="kv" style={{ gridTemplateColumns: '1fr auto' }}>
          <b>{formatHour(hour)} LMST</b>
          <button type="button" className="link-btn" onClick={() => onHour(nowHour)}>Now</button>
        </div>
        <div className="time-slider__track" style={{ background: track }} />
        <input type="range" min={0} max={23.9} step={0.1} value={hour} onChange={(e) => onHour(+e.target.value)} aria-label="Local mean solar time" />
        <div className="time-slider__ticks">
          <span>00</span><span>06</span><span>12</span><span>18</span><span>24</span>
        </div>
      </div>
      <dl className="kv">
        <dt>Sun</dt>
        <dd>{sun.el >= 0 ? `${sun.el.toFixed(0)}° up, azimuth ${sun.az.toFixed(0)}°` : 'below the horizon'}</dd>
        <dt>Sunrise / sunset</dt>
        <dd>{rise !== null && set !== null ? `${formatHour(rise)} / ${formatHour(set)} LMST` : '—'}</dd>
        <dt>Sol</dt>
        <dd>{missionSolNow} · Ls {sun.ls.toFixed(0)}° ({season(sun.ls)})</dd>
      </dl>
      <p className="src">Sun position for Jezero on today’s sol, NASA GISS Mars24 algorithm (Allison &amp; McEwen 2000). Shadows are cast by the real terrain.</p>
    </>
  )
}
